const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const { Database } = require('node-sqlite3-wasm');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-panel-hardening-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
delete process.env.FARM_ADMIN_INITIAL_PASSWORD;
delete process.env.FARM_ADMIN_TOTP_SECRET;
delete process.env.FARM_PANEL_KEY_FILE;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { hashPassword } = require('../dist/models/auth-security');
const { panelUsers } = require('../dist/models/panel-users');
const { getAccounts, loadAccounts, addOrUpdateAccount } = require('../dist/models/store/accounts');
const { verifyAdminTotp } = require('../dist/models/admin-totp');
const logger = require('../dist/services/logger');
const originalLogger = logger.createModuleLogger;
logger.createModuleLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });
const { mountAuthRoutes } = require('../dist/controllers/admin/auth-routes');
logger.createModuleLogger = originalLogger;

test('SQLite imports legacy identities exactly once and stores authenticated encryption for the game Code', () => {
    fs.mkdirSync(process.env.FARM_DATA_DIR, { recursive: true });
    const userPath = path.join(process.env.FARM_DATA_DIR, 'panel-users.json');
    const accountPath = path.join(process.env.FARM_DATA_DIR, 'accounts.json');
    const user = { id: 'legacy-member', username: 'legacy-user', passwordHash: hashPassword('fixture-password'),
        enabled: true, expiresAt: null, accountLimit: 2, createdAt: 100, sessionRevision: 'legacy-revision' };
    const legacy = JSON.stringify({ users: [user] });
    const code = 'test-legacy-unencrypted-game-code';
    const account = JSON.stringify({ accounts: [{ id: '1', name: '测试号', ownerId: user.id, code, createdAt: 200 }], nextId: 5 });
    fs.writeFileSync(userPath, legacy);
    fs.writeFileSync(accountPath, account);
    assert.equal(panelUsers.authenticate(user.username, 'fixture-password').user.id, user.id);
    assert.equal(getAccounts().accounts[0].ownerId, user.id);
    assert.equal(getAccounts().nextId, 5);
    assert.equal(getAccounts().accounts[0].code, code);
    const sqlite = path.join(process.env.FARM_DATA_DIR, 'panel.sqlite');
    assert.equal(fs.readFileSync(sqlite).includes(code), false);
    const db = new Database(sqlite, { readOnly: true });
    try { assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok'); }
    finally { db.close(); }
    addOrUpdateAccount({ id: '1', name: '更新备注' });
    assert.equal(loadAccounts().accounts[0].name, '更新备注');
    assert.equal(loadAccounts().accounts[0].ownerId, user.id);
    assert.equal(loadAccounts().accounts[0].code, code);
    assert.equal(JSON.parse(fs.readFileSync(accountPath, 'utf8')).accounts[0].code, '');
    assert.equal(fs.readFileSync(userPath, 'utf8'), legacy);
});

test('global push credentials migrate to encrypted storage and remain available after reload', () => {
    const { createConfigStorage } = require('../dist/models/store/config-storage');
    const configPath = path.join(process.env.FARM_DATA_DIR, 'push-fixture.json');
    const backupPath = configPath + '.1e15bdbd-4b9b-4410-97b1-e536aaebda22.bak';
    const offlineReminder = {
        endpoint: 'https://example.test/private-webhook',
        channels: [{ channel: 'dingtalk', token: 'private-fixture-token', secret: 'private-fixture-secret' }],
        title: '提醒',
    };
    const input = { offlineReminder };
    fs.writeFileSync(configPath, JSON.stringify(input));
    fs.writeFileSync(backupPath, JSON.stringify(input));
    const storage = createConfigStorage(configPath);
    assert.deepEqual(storage.load().offlineReminder, offlineReminder);
    for (const file of [configPath, backupPath]) {
        const stored = fs.readFileSync(file, 'utf8');
        for (const secret of ['private-webhook', 'private-fixture-token', 'private-fixture-secret']) {
            assert.equal(stored.includes(secret), false);
        }
    }
    assert.deepEqual(createConfigStorage(configPath).load({ migrate: false }).offlineReminder, offlineReminder);
    storage.saveGlobal({ offlineReminder, ui: { theme: 'dark' } });
    assert.deepEqual(createConfigStorage(configPath).load().offlineReminder, offlineReminder);
});

test('default credentials only open password setup and trusted proxy handling cannot be spoofed', async t => {
    const app = express();
    app.set('trust proxy', false);
    app.use(express.json());
    const ctx = { tokens: new Set(), io: null, provider: { getAccounts } };
    mountAuthRoutes(app, ctx);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    const base = 'http://127.0.0.1:' + server.address().port;
    const call = (route, body, headers = {}) => fetch(base + route, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
    });
    const defaults = { username: 'admin', password: 'admin' };
    assert.equal((await call('/api/login', defaults, { 'x-forwarded-for': '127.0.0.1' })).status, 403);
    const setup = await (await call('/api/login', defaults)).json();
    assert.equal(setup.data.mustChangePassword, true);
    const setupAuth = { 'x-admin-token': setup.data.token };
    assert.equal((await call('/api/admin/users', null, setupAuth)).status, 401);
    const changed = await call('/api/admin/credentials', { oldPassword: 'admin', newPassword: 'fixture-strong-admin' }, setupAuth);
    assert.equal((await changed.json()).ok, true);
    assert.equal((await call('/api/admin/users', null, setupAuth)).status, 401);
    const login = await (await call('/api/login', { username: 'admin', password: 'fixture-strong-admin' })).json();
    const auth = { 'x-admin-token': login.data.token };
    const issued = await call('/api/admin/vouchers', { type: 'registration', amount: 7, count: 1 }, auth);
    assert.equal(issued.status, 201);
    const [registration] = (await issued.json()).data;
    const user = await call('/api/register', { username: 'managed-person', password: 'fixture-managed-user', code: registration.code });
    assert.equal(user.status, 201);
    const { user: data } = (await user.json()).data;
    assert.equal((await call('/api/admin/users/disable-batch', { ids: [data.id] }, auth)).status, 200);
    assert.equal(panelUsers.get(data.id).enabled, false);
    const audit = (await (await call('/api/admin/audit?target=' + data.id, null, auth)).json()).data;
    assert.ok(audit.some(entry => entry.actor === 'admin' && entry.action === '批量停用用户'));
    assert.equal((await call('/api/admin/audit')).status, 401);
});

test('administrator TOTP uses the RFC test vector and rejects reuse of the same time step', () => {
    process.env.FARM_ADMIN_TOTP_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    try {
        assert.equal(verifyAdminTotp(undefined, 59_000), false);
        assert.equal(verifyAdminTotp('287082', 59_000), true);
        assert.equal(verifyAdminTotp('287082', 59_000), false);
    } finally {
        delete process.env.FARM_ADMIN_TOTP_SECRET;
    }
});
