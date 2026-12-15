import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'node-sqlite3-wasm';

const { getDataFile } = require('../config/runtime-paths');

type Row = { id: string };
export interface AuditEntry {
    actor: string;
    action: string;
    target?: string;
    details?: string;
    at: number;
}

export function withPanelDatabase<T>(legacyFile: string, use: (db: Database) => T): T {
    const file = path.join(path.dirname(legacyFile), 'panel.sqlite');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const db = new Database(file);
    try {
        db.exec(`
            PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS panel_meta (section TEXT PRIMARY KEY, revision INTEGER NOT NULL, metadata TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_users (id TEXT PRIMARY KEY, lookup TEXT NOT NULL UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_vouchers (id TEXT PRIMARY KEY, lookup TEXT UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_free_pools (id TEXT PRIMARY KEY, lookup TEXT, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS game_accounts (id TEXT PRIMARY KEY, lookup TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS game_account_owner ON game_accounts(lookup);
            CREATE TABLE IF NOT EXISTS panel_audit (
                id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
                target TEXT, details TEXT, at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS panel_audit_target ON panel_audit(target, id);
        `);
        return use(db);
    } finally {
        db.close();
    }
}

export function inPanelTransaction<T>(db: Database, use: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = use();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        if (db.inTransaction) db.exec('ROLLBACK');
        throw error;
    }
}

type Table = 'panel_users' | 'panel_vouchers' | 'panel_free_pools' | 'game_accounts';

export function readRecords<T>(db: Database, table: Table): T[] {
    return db.all(`SELECT payload FROM ${table} ORDER BY rowid`).map(row => JSON.parse(String(row.payload)));
}

export function syncRecords<T extends Row>(db: Database, table: Table, records: T[], lookup: (row: T) => string | null, removeMissing = false): void {
    const ids = new Set(records.map(row => row.id));
    if (ids.size !== records.length) throw new Error('存储记录存在重复标识');
    if (removeMissing) {
        for (const { id } of db.all(`SELECT id FROM ${table}`)) {
            if (!ids.has(String(id))) db.run(`DELETE FROM ${table} WHERE id = ?`, [String(id)]);
        }
    }
    const write = db.prepare(`INSERT INTO ${table} (id, lookup, payload) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET lookup = excluded.lookup, payload = excluded.payload
        WHERE payload <> excluded.payload`);
    try {
        for (const row of records) write.run([row.id, lookup(row), JSON.stringify(row)]);
    } finally {
        write.finalize();
    }
}

export function insertAudit(db: Database, entry: AuditEntry): void {
    db.run('INSERT INTO panel_audit (actor, action, target, details, at) VALUES (?, ?, ?, ?, ?)', [
        entry.actor, entry.action, entry.target ?? null, entry.details ?? null, entry.at,
    ]);
}

export function listPanelAudit(query: { target: string, actor: string, from: number, until: number, before: number }) {
    return withPanelDatabase(getDataFile('panel-users.json'), db => (
        db.all(`SELECT id, actor, action, target, details, at FROM panel_audit
                WHERE id < ? AND at >= ? AND at < ? AND (? = '' OR target = ?)
                AND (? = '' OR actor = ?) ORDER BY id DESC LIMIT 50`, [
            query.before, query.from, query.until, query.target, query.target, query.actor, query.actor,
        ])
    ));
}
