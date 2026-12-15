import fs from 'node:fs';
import type { Account, AccountsData } from '../../types/account';
import { ADMIN_OWNER_ID } from '../panel-users';
import type { Database } from 'node-sqlite3-wasm';
import type { AuditEntry } from '../panel-database';
import { insertAudit, inPanelTransaction, readRecords, syncRecords, withPanelDatabase } from '../panel-database';
import { openPanelSecret, sealPanelSecret } from '../panel-secrets';
export {};

const { readJsonFileStrict, storageError, writeJsonFileAtomic } = require('../../services/json-db');

const { ACCOUNTS_FILE } = require('./shared-state');
let accountsCache: AccountsData | null = null;

function cloneAccounts(data: AccountsData): AccountsData {
    return { accounts: data.accounts.map(account => ({ ...account })), nextId: data.nextId };
}

type StoredAccount = Omit<Account, 'code'> & { sealedCode: string };
function context(account: Pick<Account, 'id' | 'createdAt'>) {
    return JSON.stringify(['game-account-code', account.id, account.createdAt]);
}

function writeAccounts(db: Database, data: AccountsData): void {
    const previous = new Map(readRecords<StoredAccount>(db, 'game_accounts').map(account => [account.id, account]));
    const stored = data.accounts.map(({ code, ...account }) => {
        const old = previous.get(account.id);
        const sameAccount = old?.createdAt === account.createdAt;
        const sealedCode = old && sameAccount && openPanelSecret(old.sealedCode, context(old)) === code
            ? old.sealedCode : sealPanelSecret(code, context(account));
        return { ...account, sealedCode };
    });
    syncRecords(db, 'game_accounts', stored, account => account.ownerId || ADMIN_OWNER_ID, true);
    db.run(`INSERT INTO panel_meta VALUES ('accounts', 1, ?)
        ON CONFLICT(section) DO UPDATE SET revision = revision + 1, metadata = excluded.metadata`, [
        JSON.stringify({ nextId: data.nextId }),
    ]);
}

function loadAccounts(): AccountsData {
    accountsCache = null;
    try {
        const data = withPanelDatabase(ACCOUNTS_FILE, db => inPanelTransaction(db, () => {
            const meta = db.get("SELECT metadata FROM panel_meta WHERE section = 'accounts'");
            if (!meta) {
                const legacy = readJsonFileStrict(ACCOUNTS_FILE, () => ({ accounts: [], nextId: 1 }));
                if (!legacy || !Array.isArray(legacy.accounts)) throw new Error('Invalid accounts data');
                const imported = normalizeAccountsData(legacy);
                writeAccounts(db, imported);
            }
            const accounts = readRecords<StoredAccount>(db, 'game_accounts').map(({ sealedCode, ...account }) => ({
                ...account, code: openPanelSecret(sealedCode, context(account)),
            }));
            const metadata = meta ? JSON.parse(String(meta.metadata))
                : JSON.parse(String(db.get("SELECT metadata FROM panel_meta WHERE section = 'accounts'")?.metadata));
            return normalizeAccountsData({ ...metadata, accounts });
        }));
        // Keep legacy metadata for rollback, but only scrub after the encrypted
        // rows have committed and can be opened by this process.
        if (fs.existsSync(ACCOUNTS_FILE)) {
            const legacy = readJsonFileStrict(ACCOUNTS_FILE, () => null);
            if (Array.isArray(legacy?.accounts) && legacy.accounts.some((account: any) => account?.code)) {
                writeJsonFileAtomic(ACCOUNTS_FILE, {
                    ...legacy,
                    accounts: legacy.accounts.map((account: any) => account?.code ? { ...account, code: '' } : account),
                });
            }
        }
        accountsCache = data;
        return cloneAccounts(data);
    } catch (error: any) {
        throw storageError('读取', ACCOUNTS_FILE, error);
    }
}

function saveAccounts(data: AccountsData, audit?: AuditEntry): void {
    let normalized: AccountsData;
    try {
        normalized = normalizeAccountsData(data);
        withPanelDatabase(ACCOUNTS_FILE, db => inPanelTransaction(db, () => {
            writeAccounts(db, normalized);
            if (audit) insertAudit(db, audit);
        }));
    }
    catch (error: any) { throw storageError('保存', ACCOUNTS_FILE, error); }
    accountsCache = normalized;
}

function getAccounts(): AccountsData {
    return accountsCache ? cloneAccounts(accountsCache) : loadAccounts();
}

function normalizeAccountsData(raw: unknown): AccountsData {
    const data: any = raw && typeof raw === 'object' ? raw : {};
    const accounts: Account[] = (Array.isArray(data.accounts) ? data.accounts : []).map(normalizeAccount);
    const maxId = accounts.reduce((m: number, a: any) => Math.max(m, Number.parseInt(a && a.id, 10) || 0), 0);
    let nextId = Number.parseInt(data.nextId, 10);
    if (!Number.isFinite(nextId) || nextId <= 0) nextId = maxId + 1;
    if (nextId <= maxId) nextId = maxId + 1;
    return { accounts, nextId };
}

function normalizeAccount(raw: any): Account {
    const source = raw && typeof raw === 'object' ? raw : {};
    const account: Account = {
        id: String(source.id || ''),
        name: String(source.name || ''),
        code: String(source.code || ''),
        platform: String(source.platform || 'qq'),
        uin: String(source.uin || ''),
        qq: String(source.qq || source.uin || ''),
        avatar: String(source.avatar || source.avatarUrl || ''),
        ownerId: typeof source.ownerId === 'string' && source.ownerId.trim() ? source.ownerId.trim() : ADMIN_OWNER_ID,
        createdAt: Number(source.createdAt) || Date.now(),
        updatedAt: Number(source.updatedAt) || Date.now(),
    };
    if (Number.isSafeInteger(source.gameGid) && source.gameGid > 0) account.gameGid = source.gameGid;
    if (source.pendingWxIdentity === true) account.pendingWxIdentity = true;
    const nick = String(source.nick || '').trim();
    if (nick) account.nick = nick;
    return account;
}

function addOrUpdateAccount(acc: Partial<Account> & { avatarUrl?: string }, ownerOnCreate = ADMIN_OWNER_ID): AccountsData {
    const { ensureAccountConfig } = require('./account-config');
    const data = getAccounts();
    let touchedAccountId = '';
    const source: any = acc || {};
    const cleanAccount: any = {};
    for (const key of ['id', 'name', 'code', 'platform', 'uin', 'qq', 'avatar', 'avatarUrl', 'nick', 'gameGid', 'pendingWxIdentity']) {
        if (source[key] !== undefined) cleanAccount[key] = source[key];
    }
    acc = cleanAccount;
    if (acc.id) {
        const idx = data.accounts.findIndex(a => a.id === acc.id);
        if (idx >= 0) {
            data.accounts[idx] = { ...data.accounts[idx], ...acc, name: acc.name !== undefined ? acc.name : data.accounts[idx].name, updatedAt: Date.now() };
            touchedAccountId = String(data.accounts[idx].id || '');
        }
    } else {
        const id = data.nextId++;
        touchedAccountId = String(id);
        data.accounts.push({
            id: touchedAccountId,
            name: acc.name || `账号${id}`,
            code: acc.code || '',
            platform: acc.platform || 'qq',
            ownerId: ownerOnCreate,
            pendingWxIdentity: acc.pendingWxIdentity,
            uin: acc.uin ? String(acc.uin) : '',
            qq: acc.qq ? String(acc.qq) : (acc.uin ? String(acc.uin) : ''),
            avatar: acc.avatar || acc.avatarUrl || '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });
    }
    if (touchedAccountId) {
        ensureAccountConfig(touchedAccountId);
    }
    saveAccounts(data);
    return data;
}

function deleteAccount(id: unknown): AccountsData {
    const { scanStore } = require('../../services/yyb-scan-store');
    scanStore.remove(String(id));
    const { removeAccountConfig } = require('./account-config');
    const data = getAccounts();
    data.accounts = data.accounts.filter(a => a.id !== String(id));
    saveAccounts(data);
    removeAccountConfig(id);
    return data;
}

module.exports = {
    loadAccounts,
    saveAccounts,
    getAccounts,
    normalizeAccountsData,
    addOrUpdateAccount,
    deleteAccount,
};
