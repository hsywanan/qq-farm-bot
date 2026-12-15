import { withPanelDatabase } from './panel-database';
const { getDataFile } = require('../config/runtime-paths');

function database<T>(run: (db: any) => T): T {
    return withPanelDatabase(getDataFile('panel-users.json'), db => {
        db.exec('CREATE TABLE IF NOT EXISTS routine_snapshots (account TEXT PRIMARY KEY, payload TEXT NOT NULL, updated INTEGER NOT NULL)');
        return run(db);
    });
}

/** Status only: no RPC, claims, retry decisions, or credential fields belong here. */
export function saveRoutineSnapshot(account: string, source: any): void {
    if (!account || !/^\d{4}-\d{2}-\d{2}$/.test(source?.date || '')) return;
    const rows = (values: any[], space: string) => (values || []).slice(0, 30).map(row => ({
        key: String(row.key || '').slice(0, 80), label: String(row.label || '').slice(0, 80), space,
        enabled: row.enabled !== false, doneToday: row.doneToday === true,
        result: String(row.result || row.checkStatus || '').slice(0, 80),
        lastAt: Math.max(0, Number(row.lastAt) || 0), nextAt: Math.max(0, Number(row.nextAt) || 0),
    }));
    const payload = JSON.stringify({ date: source.date, rows: [...rows(source.gifts, 'farm'), ...rows(source.ranch?.gifts, 'ranch')] });
    database(db => db.run('INSERT INTO routine_snapshots(account,payload,updated) VALUES(?,?,?) ON CONFLICT(account) DO UPDATE SET payload=excluded.payload,updated=excluded.updated', [account, payload, Date.now()]));
}

export function readRoutineSnapshot(account: string) {
    return database(db => {
        const row = db.get('SELECT payload,updated FROM routine_snapshots WHERE account=?', [account]);
        return row ? { ...JSON.parse(row.payload), updatedAt: row.updated } : null;
    });
}
