const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { once } = require('node:events');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-admin-provisioning-'));
process.env.FARM_DATA_DIR = dataDir;
process.env.FARM_RUNTIME_DIR = path.join(dataDir, 'runtime');
test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
const { ADMIN_OWNER_ID, createPanelUserStore, panelUsers } = require('../dist/models/panel-users');
const { normalizeAccountsData } = require('../dist/models/store/accounts');

test('panel users persist quota and expiry with hashed credentials and revocable sessions', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-panel-users-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let now = 1000;
    const filename = path.join(dir, 'users.json');
    const store = createPanelUserStore(filename, () => now);
    assert.throws(() => store.create({ username: 'admin', password: 'pass123' }), { code: 'INVALID_PANEL_USER' });
    const user = store.create({ username: 'Alice', password: 'pass123', expiresAt: 2000, accountLimit: 2 });
    assert.equal(user.username, 'alice');
    assert.equal(user.accountLimit, 2);
    assert.equal(Object.hasOwn(user, 'passwordHash'), false);
    assert.equal(fs.readFileSync(path.join(dir, 'panel.sqlite')).includes('pass123'), false);
    assert.throws(() => store.create({ username: 'ALICE', password: 'pass456' }), { code: 'PANEL_USER_CONFLICT' });
    const first = store.authenticate('alice', 'pass123');
    assert.ok(first?.sessionRevision);
    assert.deepEqual(createPanelUserStore(filename).list(), [user]);
    store.change(user.id, { enabled: false });
    assert.equal(store.authenticate('alice', 'pass123'), null);
    store.change(user.id, { enabled: true });
    assert.notEqual(store.authenticate('alice', 'pass123')?.sessionRevision, first.sessionRevision);
    now = 2000;
    assert.throws(() => store.authenticate('alice', 'pass123'), { code: 'PANEL_USER_EXPIRED' });
});

test('legacy game accounts resolve to the administrator and assigned ownership survives normalization', () => {
    const normalized = normalizeAccountsData({ accounts: [
        { id: '1', name: '旧账号' },
        { id: '2', name: '已分配账号', ownerId: 'user-id' },
    ] });
    assert.deepEqual(normalized.accounts.map(account => account.ownerId), [ADMIN_OWNER_ID, 'user-id']);
    assert.equal(normalizeAccountsData({ accounts: [], nextId: 3 }).nextId, 3);
});

test('registration cards create one ordinary user and never consume a card on rejected registration', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-registration-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const now = 1000;
    const store = createPanelUserStore(path.join(dir, 'users.json'), () => now);
    const existing = store.create({ username: 'existing', password: 'pass123', expiresAt: now + 1000 });
    const [card] = store.createVouchers({ type: 'registration', amount: 7, count: 1 });
    const [renewal] = store.createVouchers({ type: 'time', amount: 7, count: 1 });
    assert.throws(() => store.redeemVoucher(existing.id, card.code), /用于注册新账号/);
    for (const username of ['existing', 'manager']) {
        assert.throws(() => store.register({ username, password: 'pass123', code: card.code }, 'manager'));
    }
    assert.throws(() => store.register({ username: 'newuser', password: '123456', code: card.code }), /密码/);
    assert.throws(() => store.register({ username: 'newuser', password: 'pass123', code: renewal.code }), /注册卡/);
    const { user, sessionRevision } = store.register({
        username: 'NewUser', password: 'pass123', code: card.code, accountLimit: 999, expiresAt: null,
    });
    assert.equal(user.username, 'newuser');
    assert.equal(user.accountLimit, 1);
    assert.equal(user.expiresAt, now + 7 * 86_400_000);
    assert.ok(store.validateSession(user.id, sessionRevision));
    assert.throws(() => store.register({ username: 'another', password: 'pass123', code: card.code }), { code: 'PANEL_VOUCHER_UNAVAILABLE' });
    assert.deepEqual(store.list().map(item => item.username), ['existing', 'newuser']);
    assert.equal(store.listVouchers().find(item => item.id === card.id).redeemedBy, user.id);
});

test('vouchers update entitlements once and expired users renew without reviving an old session', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-voucher-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const filename = path.join(dir, 'users.json');
    let now = 1000;
    const store = createPanelUserStore(filename, () => now);
    const user = store.create({ username: 'cardowner', password: 'pass123', expiresAt: 2000, accountLimit: 1 });
    const [quota, voided] = store.createVouchers({ type: 'quota', amount: 2, count: 2 });
    const [time] = store.createVouchers({ type: 'time', amount: 7, count: 1 });
    assert.equal(store.redeemVoucher(user.id, quota.code).user.accountLimit, 3);
    assert.throws(() => store.redeemVoucher(user.id, quota.code), { code: 'PANEL_VOUCHER_UNAVAILABLE' });
    store.voidVoucher(voided.id);
    assert.throws(() => store.redeemVoucher(user.id, voided.code), { code: 'PANEL_VOUCHER_UNAVAILABLE' });
    assert.ok(store.listVouchers().every(voucher => !Object.hasOwn(voucher, 'code') && !Object.hasOwn(voucher, 'hash')));
    const stored = fs.readFileSync(path.join(dir, 'panel.sqlite'));
    assert.ok([quota, voided, time].every(voucher => !stored.includes(voucher.code.replace(/-/g, ''))));
    const previous = store.authenticate(user.username, 'pass123');
    now = 3000;
    assert.throws(() => store.authenticate(user.username, 'pass123'), { code: 'PANEL_USER_EXPIRED' });
    const renewed = store.authenticate(user.username, 'pass123', time.code);
    assert.equal(renewed.user.expiresAt, now + 7 * 86_400_000);
    assert.equal(store.validateSession(user.id, previous.sessionRevision), null);
    assert.ok(store.validateSession(user.id, renewed.sessionRevision));
    assert.equal(createPanelUserStore(filename, () => now).get(user.id).accountLimit, 3);
});

test('panel users and administrators can only access their own game accounts', async t => {
    const express = require('express');
    const { mountAuthRoutes } = require('../dist/controllers/admin/auth-routes');
    const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
    const { mountFarmRoutes } = require('../dist/controllers/admin/farm-routes');
    const { mountYybScanRoutes } = require('../dist/controllers/admin/yyb-scan-routes');
    const { mountCommerceRoutes } = require('../dist/controllers/admin/commerce-routes');
    const { setupSocketIO, emitRealtimeStatus } = require('../dist/controllers/admin/socket');
    const WebSocket = require('ws');
    const { saveAccounts, getAccounts } = require('../dist/models/store/accounts');
    const data = panelUsers.create({ username: 'owner', password: 'pass789', accountLimit: 1 });
    const renewUser = panelUsers.create({ username: 'renew-user', password: 'pass555', expiresAt: Date.now() - 1000 });
    saveAccounts({ accounts: [
        { id: '1', name: 'A', platform: 'wx', qq: '10101', code: 'test-private-code', ownerId: data.id },
        { id: '2', name: 'B' },
        { id: '3', name: 'C', ownerId: renewUser.id },
        { id: '4', name: 'D' },
    ], nextId: 5 });
    const app = express();
    app.use(express.json());
    const calls = [];
    const batchCalls = [];
    let beforeBatchReturn = () => {};
    const store = require('../dist/models/store');
    t.mock.method(store, 'getOfflineReminder', () => ({ token: 'test-private-push-token' }));
    const ctx = { tokens: new Set(['test-admin-session']), io: null, provider: {
        startAccount: async (id, refreshWechat) => { batchCalls.push(['start', id, refreshWechat]); beforeBatchReturn(id); return id === '1' || id === '3'; },
        stopAccount: async id => { batchCalls.push(['stop', id]); return true; },
        getAccounts, getLogs: id => [{ accountId: id, message: 'test log' }], getStatus: id => ({ accountId: id }),
        getAccountLogs: () => [{ accountId: '1' }, { accountId: '2' }, { message: 'system' }],
        saveSettings: async (id, config) => { calls.push(['settings', id, config.automationPausedUntil]); return { saved: true }; },
        doFarmOp: async (id, op, landId) => { calls.push(['farm', id, op, landId]); },
        operateRanch: async (id, op) => { calls.push(['ranch', id, op]); },
    } };
    mountAuthRoutes(app, ctx);
    mountAccountRoutes(app, ctx);
    mountFarmRoutes(app, ctx);
    mountCommerceRoutes(app, ctx);
    const stopScanRoutes = mountYybScanRoutes(app, ctx, { createQrSession() { assert.fail('unexpected external QR request'); } });
    const server = app.listen(0, '127.0.0.1');
    server.once('close', stopScanRoutes);
    ctx.server = server;
    setupSocketIO(ctx);
    await once(server, 'listening');
    t.after(() => new Promise(resolve => ctx.io.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/api/admin/users`)).status, 401);
    const request = (url, method = 'GET', payload) => fetch(`${base}${url}`, {
        method,
        headers: { 'x-admin-token': 'test-admin-session', 'content-type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
    });
    assert.equal((await request('/api/admin/users', 'POST', { username: 'fixture', password: 'pass789' })).status, 404);
    assert.equal((await request('/api/admin/accounts/1/owner', 'PUT', { ownerId: ADMIN_OWNER_ID })).status, 404);
    assert.equal((await request('/api/admin/account-owners')).status, 404);
    assert.equal((await request('/api/admin/users/' + data.id, 'PATCH', { accountLimit: 0 })).status, 409);
    assert.equal((await request('/api/admin/users/' + data.id, 'PATCH', { password: 'changed-password' })).status, 400);
    assert.equal(panelUsers.authenticate(data.username, 'changed-password'), null);
    const list = await (await request('/api/admin/users')).json();
    const member = list.data.find(user => user.id === data.id);
    assert.equal(member.accountCount, 1);
    for (const secret of ['password', 'passwordHash', 'sessionRevision']) assert.equal(Object.hasOwn(member, secret), false);

    const adminView = await (await fetch(base + '/api/accounts', {
        headers: { 'x-admin-token': 'test-admin-session', 'x-account-id': '1' },
    })).json();
    assert.deepEqual(adminView.data.accounts.map(account => account.id), ['2', '4']);
    assert.equal(JSON.stringify(adminView).includes('test-private-code'), false);
    assert.deepEqual(await (await request('/api/account-logs')).json(), [{ accountId: '2' }]);
    assert.deepEqual((await (await request('/api/logs?accountId=all')).json()).data.map(log => log.accountId), ['2', '4']);
    for (const ref of ['1', '10101']) {
        assert.equal((await fetch(base + '/api/status', { headers: { 'x-admin-token': 'test-admin-session', 'x-account-id': ref } })).status, 403);
        assert.equal((await request('/api/logs?accountId=' + ref)).status, 403);
        assert.equal((await request('/api/accounts/' + ref + '/start', 'POST')).status, 404);
        assert.equal((await request('/api/accounts/' + ref + '/stop', 'POST')).status, 404);
        assert.equal((await request('/api/accounts/' + ref, 'DELETE')).status, 404);
        assert.equal((await request('/api/accounts', 'POST', { id: ref, name: '接管', code: 'replacement-code' })).status, 404);
        assert.equal((await request('/api/account/remark', 'POST', { id: ref, name: '接管' })).status, 404);
    }
    assert.equal((await request('/api/yyb-scan/config?accountId=1')).status, 403);
    assert.equal((await request('/api/yyb-scan/config', 'POST', { accountId: '1' })).status, 403);
    assert.equal((await request('/api/yyb-scan/retry', 'POST', { accountId: '1' })).status, 403);
    assert.equal((await (await request('/api/yyb-scan/tasks', 'POST', { renewalAccountId: '1' })).json()).ok, false);
    assert.equal(getAccounts().accounts[0].ownerId, data.id);

    const registrationIssue = await request('/api/admin/vouchers', 'POST', { type: 'registration', amount: 7, count: 1 });
    assert.equal(registrationIssue.status, 201);
    const [registration] = (await registrationIssue.json()).data;
    const registrations = await Promise.all(['new-member-a', 'new-member-b'].map(username => fetch(`${base}/api/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'pass789', code: registration.code }),
    })));
    assert.deepEqual(registrations.map(res => res.status).sort(), [201, 409]);
    const session = (await registrations.find(res => res.status === 201).json()).data;
    assert.equal(session.role, 'user');
    assert.equal(ctx.tokens.has(session.token), false);
    assert.equal((await fetch(`${base}/api/user/me`, { headers: { 'x-admin-token': session.token } })).status, 200);

    const login = await request('/api/login', 'POST', { username: 'owner', password: 'pass789' });
    const result = (await login.json()).data;
    assert.equal(result.role, 'user');
    assert.equal(ctx.tokens.has(result.token), false);
    const ordinary = (url, options = {}) => fetch(`${base}${url}`, {
        ...options,
        headers: { 'x-admin-token': result.token, ...(options.headers || {}) },
    });
    const visible = (await (await ordinary('/api/accounts')).json()).data.accounts;
    assert.deepEqual(visible.map(account => account.id), ['1']);
    assert.equal(Object.hasOwn(visible[0], 'code'), false);
    assert.equal(visible[0].loginSource, 'code');
    assert.equal((await ordinary('/api/admin/credentials', { method: 'POST' })).status, 401);
    const loginOptions = await (await ordinary('/api/settings/login-config')).json();
    assert.deepEqual(Object.keys(loginOptions.data).sort(), ['qqQrLogin', 'wechatQrLogin']);
    const remarkRequest = (id, name) => ordinary('/api/account/remark', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-account-id': '1' },
        body: JSON.stringify({ id, name }),
    });
    assert.equal((await remarkRequest('2', 'cross-owner')).status, 404);
    const remark = await (await remarkRequest('1', '普通用户的备注')).json();
    assert.deepEqual(remark.data, { id: '1', name: '普通用户的备注' });
    assert.equal(getAccounts().accounts.find(account => account.id === '2').name, 'B');
    const { panelNotifications } = require('../dist/models/panel-notifications');
    panelNotifications.add('admin', { accountId: '2', type: 'offline', title: '管理账号', text: '管理员私有记录' });
    panelNotifications.add(data.id, { accountId: '1', type: 'offline', title: '普通账号', text: '普通用户私有记录' });
    const adminInbox = (await (await request('/api/user/notifications')).json()).data.notifications;
    const userInbox = (await (await ordinary('/api/user/notifications')).json()).data.notifications;
    assert.deepEqual(adminInbox.map(message => message.accountId), ['2']);
    assert.deepEqual(userInbox.map(message => message.accountId), ['1']);
    const markMessage = id => ordinary('/api/user/notifications/read', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }),
    });
    assert.equal((await (await markMessage(adminInbox[0].id)).json()).data.marked, 0);
    assert.equal((await (await markMessage(userInbox[0].id)).json()).data.marked, 1);
    const noticeAccounts = getAccounts();
    const noticeId = panelNotifications.add(data.id, { accountId: '1',
        accountCreatedAt: noticeAccounts.accounts.find(a => a.id === '1').createdAt,
        type: 'renewal', title: '重新授权', text: '授权失效' });
    const noticePath = `/api/user/notifications/${noticeId}/renewal`;
    assert.equal((await request(noticePath)).status, 404);
    const notice = await ordinary(noticePath);
    assert.equal(notice.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await notice.json()).data, { accountId: '1' });
    const replacement = getAccounts();
    replacement.accounts.find(a => a.id === '1').createdAt--;
    saveAccounts(replacement);
    assert.equal((await ordinary(noticePath)).status, 404);
    assert.equal((await ordinary('/api/yyb-scan/tasks', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ renewalAccountId: '1', renewalNoticeId: noticeId }),
    })).status, 404);
    saveAccounts(noticeAccounts);
    const userBatch = (action, accountIds) => ordinary('/api/accounts/batch', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, accountIds }),
    });
    assert.equal((await userBatch('start', ['1', '2'])).status, 403);
    assert.equal((await userBatch('delete', ['1'])).status, 400);
    assert.deepEqual(batchCalls, []);
    const ownBatch = await (await userBatch('stop', ['1', '1'])).json();
    assert.deepEqual(ownBatch.data, [{ accountId: '1', status: 'accepted' }]);
    assert.equal((await request('/api/accounts/batch', 'POST', { action: 'start', accountIds: ['1', '2'] })).status, 403);
    const adminBatch = await (await request('/api/accounts/batch', 'POST', { action: 'stop', accountIds: ['2'] })).json();
    assert.deepEqual(adminBatch.data, [{ accountId: '2', status: 'accepted' }]);
    assert.deepEqual(batchCalls, [['stop', '1'], ['stop', '2']]);

    const original = getAccounts();
    beforeBatchReturn = () => {
        const snapshot = getAccounts();
        snapshot.accounts.find(a => a.id === '4').createdAt++;
        saveAccounts(snapshot);
    };
    const staleBatch = await (await request('/api/accounts/batch', 'POST', { action: 'start', accountIds: ['2', '4'] })).json();
    assert.deepEqual(staleBatch.data[1], { accountId: '4', status: 'failed', error: '账号归属或会话已变更' });
    assert.deepEqual(batchCalls, [['stop', '1'], ['stop', '2'], ['start', '2', true]]);
    beforeBatchReturn = () => {};
    saveAccounts(original);

    assert.equal((await ordinary('/api/admin/users')).status, 403);
    assert.equal((await ordinary('/api/admin/account-owners')).status, 403);
    assert.equal((await ordinary('/api/settings/offline-reminder/test', { method: 'POST' })).status, 403);
    const ownerHeaders = { 'x-account-id': '1', 'content-type': 'application/json' };
    const { accountSessionKey } = require('../dist/session/ipc');
    const { configureAccountLedger, recordAccountReceipt } = require('../dist/services/account-ledger');
    for (const account of getAccounts().accounts) {
        configureAccountLedger(accountSessionKey(account));
        recordAccountReceipt('测试购买', [{ id: 1001, count: account.id }]);
    }
    configureAccountLedger('');
    const ledger = await ordinary('/api/account-ledger?accountId=2', { headers: ownerHeaders });
    assert.equal(ledger.status, 200);
    assert.equal(ledger.headers.get('cache-control'), 'no-store');
    assert.equal((await ledger.json()).data.entries[0].income[0].count, '1');
    assert.equal((await ordinary('/api/account-ledger', { headers: { 'x-account-id': '2' } })).status, 403);
    assert.equal((await ordinary('/api/account-ledger?day=2026-02-30', { headers: ownerHeaders })).status, 400);
    const ownerSettings = await ordinary('/api/settings', { headers: ownerHeaders });
    assert.equal(ownerSettings.status, 200);
    assert.equal(Object.hasOwn((await ownerSettings.json()).data, 'offlineReminder'), false);
    assert.equal((await (await request('/api/settings')).json()).data.offlineReminder.token, 'test-private-push-token');
    assert.equal((await ordinary('/api/settings?accountId=1')).status, 403);
    assert.equal((await ordinary('/api/settings', { headers: { 'x-account-id': '2' } })).status, 403);
    const accountAction = (url, payload, headers = ownerHeaders) => ordinary(url, {
        method: 'POST', headers, body: JSON.stringify(payload),
    });
    assert.equal((await accountAction('/api/settings/save', { accountId: '2', automationPausedUntil: 12000 })).status, 200);
    assert.equal((await accountAction('/api/farm/operate', { accountId: '2', opType: 'harvest', landId: 1 })).status, 200);
    assert.equal((await accountAction('/api/ranch/harvest', { accountId: '2' })).status, 200);
    assert.equal((await accountAction('/api/farm/operate', { opType: 'harvest' }, { ...ownerHeaders, 'x-account-id': '2' })).status, 403);
    assert.deepEqual(calls, [['settings', '1', 12000], ['farm', '1', 'harvest', 1], ['ranch', '1', 'harvest']]);
    const exported = await ordinary('/api/settings/strategy-template', { headers: ownerHeaders });
    assert.equal(exported.status, 200);
    const template = (await exported.json()).data;
    assert.equal(template.kind, 'qq-farm-strategy');
    assert.ok(Object.hasOwn(template.settings, 'automation'));
    for (const key of ['automationPausedUntil', 'knownFriendGids', 'ui', 'code', 'offlineReminder'])
        assert.equal(Object.hasOwn(template.settings, key), false);
    assert.equal(Object.hasOwn(template.settings.automation, 'pet_guard_dog_id'), false);
    const templateRequest = (accountIds, input) => accountAction('/api/settings/strategy-template/apply', { accountIds, template: input });
    assert.equal((await templateRequest(['1', '2'], template)).status, 403);
    assert.equal(calls.length, 3);
    assert.equal((await templateRequest(['1'], { ...template, version: 99 })).status, 400);
    const applied = await templateRequest(['1', '1'], {
        ...template, settings: { ...template.settings, automationPausedUntil: 999, password: 'synthetic' },
    });
    assert.deepEqual((await applied.json()).data, [{ accountId: '1', status: 'saved' }]);
    assert.deepEqual(calls.at(-1), ['settings', '1', undefined]);
    assert.equal(calls.length, 4);
    assert.equal((await accountAction('/api/farm/operate', { opType: 'remove', landId: [1] })).status, 200);
    assert.equal((await accountAction('/api/farm/operate', { opType: 'remove', landId: [1, 2], landIds: [1, 2] })).status, 200);
    assert.deepEqual(calls.slice(-2), [['farm', '1', 'remove', [1]], ['farm', '1', 'remove', [1, 2]]]);
    assert.equal((await ordinary('/api/accounts/2/start', { method: 'POST' })).status, 403);
    assert.equal((await ordinary('/api/logs?accountId=all', { headers: { 'x-account-id': '1' } })).status, 403);
    assert.equal((await ordinary('/api/logs?accountId=2', { headers: { 'x-account-id': '1' } })).status, 403);
    assert.equal((await (await ordinary('/api/logs', { headers: { 'x-account-id': '1' } })).json()).data[0].accountId, '1');
    assert.deepEqual(await (await ordinary('/api/account-logs')).json(), [{ accountId: '1' }]);

    const issue = await request('/api/admin/vouchers', 'POST', { type: 'quota', amount: 2, count: 1 });
    assert.equal(issue.status, 201);
    const [voucher] = (await issue.json()).data;
    assert.equal((await ordinary('/api/admin/vouchers')).status, 403);
    const redeem = () => ordinary('/api/user/vouchers/redeem', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: voucher.code }),
    });
    const redemptions = await Promise.all([redeem(), redeem()]);
    assert.deepEqual(redemptions.map(response => response.status).sort(), [200, 409]);
    assert.equal((await (await ordinary('/api/user/me')).json()).data.accountLimit, 3);
    const issuedList = (await (await request('/api/admin/vouchers')).json()).data;
    assert.equal(issuedList[0].redeemedByName, 'owner');
    assert.equal(Object.hasOwn(issuedList[0], 'code'), false);
    assert.equal((await (await ordinary('/api/user/vouchers')).json()).data[0].id, voucher.id);

    const previousStarts = batchCalls.length;
    const timeIssue = await request('/api/admin/vouchers', 'POST', { type: 'time', amount: 1, count: 1 });
    const [timeVoucher] = (await timeIssue.json()).data;
    const expiredLogin = await request('/api/login', 'POST', { username: 'renew-user', password: 'pass555' });
    assert.equal(expiredLogin.status, 403);
    assert.equal((await expiredLogin.json()).errorType, 'account_expired');
    const wrongPassword = await request('/api/login', 'POST', { username: 'renew-user', password: 'wrong' });
    assert.equal(wrongPassword.status, 401);
    assert.equal((await wrongPassword.json()).errorType, 'invalid_credentials');
    assert.equal((await request('/api/login', 'POST', { username: 'renew-user', password: 'pass555', renewalCode: 'invalid' })).status, 409);
    const renewal = await request('/api/login', 'POST', { username: 'renew-user', password: 'pass555', renewalCode: timeVoucher.code });
    assert.equal(renewal.status, 200);
    const receipt = (await renewal.json()).data;
    assert.equal(Object.hasOwn(receipt, 'token'), false);
    assert.equal(batchCalls.length, previousStarts);
    const renewedLogin = await request('/api/login', 'POST', { username: 'renew-user', password: 'pass555' });
    assert.equal(renewedLogin.status, 200);
    const renewedUser = (await renewedLogin.json()).data;
    assert.ok(renewedUser.user.expiresAt > Date.now());
    assert.deepEqual(receipt.renewal, { days: 1, expiresAt: renewedUser.user.expiresAt });
    assert.equal(batchCalls.length, previousStarts);
    const startRenewedAccount = accountId => fetch(`${base}/api/accounts/${accountId}/start`, {
        method: 'POST', headers: { 'x-admin-token': renewedUser.token },
    });
    assert.equal((await startRenewedAccount('2')).status, 403);
    assert.equal((await startRenewedAccount('3')).status, 200);
    assert.deepEqual(batchCalls.slice(previousStarts), [['start', '3', true]]);

    const createPool = await request('/api/admin/free-voucher-pools', 'POST', { type: 'quota', amount: 1, total: 2, perUser: 1 });
    assert.equal(createPool.status, 201);
    const pool = (await createPool.json()).data;
    assert.equal((await ordinary('/api/admin/free-voucher-pools')).status, 403);
    const url = `/api/user/vouchers/free/${pool.id}/claim`;
    const claim = () => ordinary(url, { method: 'POST' });
    const claims = await Promise.all([claim(), claim()]);
    assert.deepEqual(claims.map(response => response.status).sort(), [200, 409]);
    const [remainingPool] = (await (await ordinary('/api/user/vouchers/free')).json()).data;
    assert.equal(remainingPool.claimed, 1);
    assert.equal(remainingPool.remaining, 1);
    const secondClaim = await ordinary(url, { method: 'POST', headers: { 'x-admin-token': renewedUser.token } });
    assert.equal(secondClaim.status, 200);
    const [soldOutPool] = (await (await ordinary('/api/user/vouchers/free')).json()).data;
    assert.equal(soldOutPool.remaining, 0);
    assert.equal((await request(`/api/admin/free-voucher-pools/${pool.id}/close`, 'POST')).status, 200);
    assert.deepEqual((await (await ordinary('/api/user/vouchers/free')).json()).data, []);
    assert.equal((await claim()).status, 409);
    const personalHistory = (await (await ordinary('/api/user/vouchers')).json()).data;
    assert.equal(personalHistory.filter(entry => entry.poolId === pool.id).length, 1);
    assert.equal((await (await ordinary('/api/user/me')).json()).data.accountLimit, 4);

    function onceSocketEvent(connection, expected) {
        return new Promise((resolve, reject) => {
            const timeout = AbortSignal.timeout(3000);
            const onMessage = value => {
                if (!String(value).startsWith('42')) return;
                const [event, payload] = JSON.parse(String(value).slice(2));
                if (event !== expected) return;
                timeout.removeEventListener('abort', onTimeout);
                connection.off('message', onMessage);
                resolve(payload);
            };
            const onTimeout = () => { connection.off('message', onMessage); reject(timeout.reason); };
            timeout.addEventListener('abort', onTimeout, { once: true });
            connection.on('message', onMessage);
        });
    }

    const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=websocket`);
    const events = [];
    const frames = new (require('node:events').EventEmitter)();
    socket.on('message', value => {
        const frame = String(value);
        if (frame.startsWith('0')) {
            socket.send(`40${JSON.stringify({ token: result.token, accountId: '2' })}`);
        } else if (frame.startsWith('42')) {
            const [event, payload] = JSON.parse(frame.slice(2));
            events.push([event, payload]);
            frames.emit(event, payload);
        }
    });
    const waitFor = event => once(frames, event, { signal: AbortSignal.timeout(3000) }).then(([payload]) => payload);
    await waitFor('ready');
    assert.ok(events.some(([name, payload]) => name === 'subscribed' && payload.denied));
    assert.equal(events.some(([name]) => name === 'status:update'), false);
    const ownStatus = waitFor('status:update');
    socket.send('42["subscribe",{"accountId":"1"}]');
    assert.equal((await ownStatus).accountId, '1');
    const adminSocket = new WebSocket('ws://127.0.0.1:' + server.address().port + '/socket.io/?EIO=4&transport=websocket');
    t.after(() => adminSocket.terminate());
    const adminEvents = [];
    adminSocket.on('message', value => {
        const frame = String(value);
        if (frame.startsWith('0')) adminSocket.send('40{"token":"test-admin-session","accountId":"10101"}');
        if (frame.startsWith('42')) adminEvents.push(JSON.parse(frame.slice(2)));
    });
    await once(adminSocket, 'open', { signal: AbortSignal.timeout(3000) });
    await onceSocketEvent(adminSocket, 'ready');
    assert.ok(adminEvents.some(([event, payload]) => event === 'subscribed' && payload.denied));
    const updated = waitFor('status:update');
    emitRealtimeStatus(ctx, '1', { accountId: '1', revision: 'ordinary-update' });
    assert.equal((await updated).status.revision, 'ordinary-update');
    const ownAdminStatus = onceSocketEvent(adminSocket, 'status:update');
    adminSocket.send('42["subscribe",{"accountId":"2"}]');
    assert.equal((await ownAdminStatus).accountId, '2');
    assert.ok(adminEvents.every(([event, payload]) => event !== 'status:update' || payload.accountId === '2'));
    const disconnected = once(socket, 'close', { signal: AbortSignal.timeout(3000) });
    assert.equal((await request(`/api/admin/users/${data.id}/revoke-sessions`, 'POST')).status, 200);
    await disconnected;
    assert.equal((await ordinary('/api/accounts')).status, 401);

    const renewed = await request('/api/login', 'POST', { username: 'owner', password: 'pass789' });
    const newToken = (await renewed.json()).data.token;
    assert.equal((await request(`/api/admin/users/${data.id}`, 'PATCH', { enabled: false })).status, 200);
    assert.equal((await ordinary('/api/accounts', { headers: { 'x-admin-token': newToken } })).status, 401);

    const change = payload => request('/api/admin/credentials', 'POST', payload).then(response => response.json());
    assert.equal((await change({ oldPassword: 'admin', newUsername: 'owner', newPassword: 'newPass789' })).ok, false);
    assert.equal((await change({ oldPassword: 'wrong', newUsername: 'manager', newPassword: 'newPass789' })).ok, false);
    assert.equal((await change({ oldPassword: 'admin', newUsername: 'manager' })).ok, false);
    assert.equal((await change({ oldPassword: 'admin', newUsername: 'manager', newPassword: 'newPass789' })).ok, true);
    assert.equal((await request('/api/admin/users')).status, 401);
    const updatedLogin = await request('/api/login', 'POST', { username: 'manager', password: 'newPass789' });
    assert.equal((await updatedLogin.json()).data.role, 'admin');
});
