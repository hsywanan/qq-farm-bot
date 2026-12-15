const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { ScanStore } = require('../dist/services/yyb-scan-store');
const credentials = { openid: 'scan-user', accessToken: 'private-access', refreshToken: 'private-refresh' };

async function harness(t, options = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yyb-scan-api-'));
    const vault = new ScanStore(directory);
    const notificationsFile = path.resolve(__dirname, '../dist/models/panel-notifications.js');
    const requireNotificationDependency = createRequire(notificationsFile);
    const notifications = { exports: {} };
    vm.runInNewContext(fs.readFileSync(notificationsFile, 'utf8'), {
        module: notifications, exports: notifications.exports,
        Date: { now: () => options.now?.() ?? Date.now() },
        require: name => name === '../config/runtime-paths'
            ? { getDataFile: file => path.join(directory, file) }
            : requireNotificationDependency(name),
    }, { filename: notificationsFile });
    const accounts = [{ id: 'original', name: '原有微信', platform: 'wx', code: 'native-code' }];
    const starts = []; const restarts = []; const channels = []; let confirms = 0; let destroyed = 0;
    const service = {
        createQrSession: async channel => {
            channels.push(channel);
            return { session: { cookies: new Map(), uuid: 'uuid' }, qr: Buffer.from('synthetic-qr') };
        },
        poll: async () => 'authorized',
        confirm: async session => { confirms++; await options.confirm?.(); session.credentials = { ...credentials, ...options.credentials }; session.nickname = '测试昵称'; },
        issueCode: async () => { await options.issueCode?.(); return 'scan-code'; },
        destroy: session => { destroyed++; session.credentials = undefined; },
    };
    const filename = path.resolve(__dirname, '../dist/controllers/admin/yyb-scan-routes.js');
    const realRequire = createRequire(filename); const module = { exports: {} };
    const nextId = () => accounts.length === 1 ? 'scan-added' : 'scan-added-' + accounts.length;
    const ownerSession = token => ['first-owner', 'second-owner'].includes(token) && options.revoked?.() !== true
        ? { id: token, accountLimit: options.accountLimit?.() ?? 1 } : null;
    const store = {
        getLoginSettings: () => ({ wechatQrLogin: options.loginEnabled?.() ?? true }),
        getAccounts: () => ({ accounts: accounts.map(account => ({ ...account })), nextId: nextId() }),
        addOrUpdateAccount: (value, ownerId) => {
            if (value.id) Object.assign(accounts.find(a => a.id === value.id), value);
            else { options.save?.(); accounts.push({ ...value, id: nextId(), ownerId }); }
            return { accounts };
        },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        require: name => {
            if (name === '../../models/store') return store;
            if (name === './panel-user-sessions') return { getPanelUserSession: ownerSession };
            if (name === '../../models/panel-notifications') return notifications.exports;
            return realRequire(name);
        },
        module, exports: module.exports, Buffer, Date, setInterval, clearInterval, console,
    }, { filename });
    const express = require('express'); const app = express(); app.use(express.json());
    app.use('/api', (req, res, next) => {
        const token = req.headers['x-admin-token'];
        if (token === 'test') return next();
        if (ownerSession(token)) {
            req.panelUser = ownerSession(token);
            return next();
        }
        return res.sendStatus(401);
    });
    const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const closeScan = module.exports.mountYybScanRoutes(app, { provider: {
        startAccount: async (id, refreshWechat) => {
            assert.equal(refreshWechat, undefined);
            starts.push(id);
            return options.start ? options.start() : true;
        },
        restartAccount: async id => { restarts.push(id); return options.restart ? options.restart() : true; },
        getYybScan: id => vault.matches(id, accounts.find(a => a.id === id)) ? { available: true, enabled: true, reconnectDelayMin: 3, reconnectMaxAttempts: 3, phase: 'stopped', attempts: 0 } : { available: false },
        waitForWxIdentity: options.waitForWxIdentity,
        configureYybScan() {}, retryYybScan() {},
    } }, service, vault);
    server.once('close', closeScan);
    t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(directory, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (url, method = 'GET', data, auth = true) => fetch(base + url, {
        method, headers: { 'Content-Type': 'application/json', ...(auth ? { 'x-admin-token': typeof auth === 'string' ? auth : 'test' } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}),
    });
    async function task() {
        const created = await (await call('/api/yyb-scan/tasks', 'POST')).json();
        const id = created.data.taskId;
        await call(`/api/yyb-scan/tasks/${id}/status`);
        return `/api/yyb-scan/tasks/${id}`;
    }
    return { call, task, accounts, starts, restarts, channels, vault, directory, inbox: notifications.exports.panelNotifications,
        confirms: () => confirms, destroyed: () => destroyed, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

test('renewal uses the saved channel and binds all QR operations to the selected owner and account', async t => {
    const h = await harness(t);
    h.accounts[0].ownerId = 'first-owner';
    h.vault.set('original', { enabled: false, reconnectDelayMin: 8 }, 'native-code', credentials);
    assert.equal((await h.call('/api/yyb-scan/tasks', 'POST', { renewalAccountId: 'original' }, 'second-owner')).status, 500);
    const create = async () => {
        const response = await h.call('/api/yyb-scan/tasks', 'POST', { renewalAccountId: 'original', channel: 'pcmgr' }, 'first-owner');
        return `/api/yyb-scan/tasks/${(await response.json()).data.taskId}`;
    };
    const first = await create();
    assert.deepEqual(h.channels, ['yyb']);
    assert.equal((await h.call(first + '/qr', 'GET', undefined, 'second-owner')).status, 500);
    assert.equal((await h.call(first + '/qr', 'GET', undefined, 'first-owner')).headers.get('cache-control'), 'no-store');
    await h.call(first + '/status', 'GET', undefined, 'first-owner');
    h.accounts[0].ownerId = 'second-owner';
    assert.equal((await h.call(first + '/complete', 'POST', {}, 'first-owner')).status, 500);
    h.accounts[0].ownerId = 'first-owner';
    const second = await create();
    await h.call(second + '/status', 'GET', undefined, 'first-owner');
    const completed = await (await h.call(second + '/complete', 'POST', { accountId: 'other-id', enabled: true, remark: '忽略' }, 'first-owner')).json();
    assert.equal(completed.data.accountId, 'original');
    assert.equal(h.accounts[0].name, '原有微信');
    assert.equal(h.vault.get('original').enabled, false);
    assert.equal(h.vault.get('original').reconnectDelayMin, 8);
    assert.deepEqual(h.restarts, ['original']);
});

test('notification renewal creates a QR only for the original owner and account before the link expires', async t => {
    let now = 1000;
    const h = await harness(t, { now: () => now });
    Object.assign(h.accounts[0], { ownerId: 'first-owner', createdAt: 42 });
    h.vault.set('original', {}, 'native-code', { ...credentials, provider: 'pcmgr' });
    const id = h.inbox.add('first-owner', { accountId: 'original', accountCreatedAt: 42, type: 'renewal', title: '重新授权', text: '授权已过期' });
    const create = (actor, accountId = 'original') => h.call('/api/yyb-scan/tasks', 'POST', {
        renewalAccountId: accountId, renewalNoticeId: id, channel: 'yyb',
    }, actor);

    assert.equal((await create(false)).status, 401);
    assert.equal((await create('second-owner')).status, 404);
    assert.equal((await create('first-owner', 'other-account')).status, 404);
    h.accounts[0].createdAt = 43;
    assert.equal((await create('first-owner')).status, 404);
    h.accounts[0].createdAt = 42;
    assert.deepEqual(h.channels, []);

    const response = await create('first-owner');
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.channel, 'pcmgr');
    assert.equal((await h.call(data.qrUrl, 'GET', undefined, 'first-owner')).headers.get('cache-control'), 'no-store');
    now += 15 * 60_000;
    assert.equal((await create('first-owner')).status, 404);
    assert.deepEqual(h.channels, ['pcmgr']);
});

test('renewal refuses a different WeChat identity', async t => {
    const h = await harness(t, { credentials: { openid: 'different' } });
    h.accounts[0].ownerId = 'first-owner';
    h.vault.set('original', {}, 'native-code', credentials);
    const response = await h.call('/api/yyb-scan/tasks', 'POST', { renewalAccountId: 'original' }, 'first-owner');
    const url = `/api/yyb-scan/tasks/${(await response.json()).data.taskId}`;
    await h.call(url + '/status', 'GET', undefined, 'first-owner');
    const refused = await (await h.call(url + '/complete', 'POST', {}, 'first-owner')).json();
    assert.match(refused.error, /原微信账号/);
    assert.equal(h.accounts[0].code, 'native-code');
    assert.deepEqual(h.restarts, []);
});
test('scan endpoints require auth; settings persist and only explicit scan completion saves authorization', async t => {
    const h = await harness(t);
    assert.equal((await h.call('/api/yyb-scan/tasks', 'POST', undefined, false)).status, 401);
    await h.call('/api/yyb-scan/config', 'POST', { enabled: false, reconnectDelayMin: 2, reconnectMaxAttempts: 4 });
    assert.deepEqual(new ScanStore(h.directory).defaults(), { enabled: false, reconnectDelayMin: 2, reconnectMaxAttempts: 4 });
    const url = await h.task();
    const image = await h.call(url + '/qr'); assert.equal(await image.text(), 'synthetic-qr');
    const result = await (await h.call(url + '/complete', 'POST', { enabled: true, reconnectDelayMin: 3, reconnectMaxAttempts: 3, remark: '   ' })).json();
    assert.equal(result.ok, true); assert.equal(result.data.accountId, 'scan-added');
    assert.equal(result.data.startup, 'connecting');
    assert.equal(h.accounts[1].name, '测试昵称');
    assert.deepEqual(h.starts, ['scan-added']); assert.equal(h.accounts[0].code, 'native-code');
    assert.equal(h.vault.get('original'), undefined); assert.equal(h.vault.get('scan-added').credentials.refreshToken, credentials.refreshToken);
    assert.ok(!JSON.stringify(h.accounts).includes('private')); assert.ok(!JSON.stringify(result).includes('private'));
    assert.ok(!fs.readFileSync(path.join(h.directory, 'yyb-scan-authorization.enc'), 'utf8').includes('private'));
});
test('concurrent scan completion is single-flight and idempotent', async t => {
    let finish; let entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const h = await harness(t, { confirm: () => { entered(); return new Promise(resolve => { finish = resolve; }); } });
    const url = await h.task();
    const first = h.call(url + '/complete', 'POST', {}); await ready;
    const second = h.call(url + '/complete', 'POST', {});
    finish();
    assert.equal((await (await first).json()).ok, true); assert.equal((await (await second).json()).ok, true);
    assert.equal(h.confirms(), 1); assert.equal(h.accounts.length, 2); assert.equal(h.starts.length, 1);
});
test('completion waits for startup, retains authorization on failure and returns the same outcome on retry', async t => {
    let finishStart;
    let enteredStart;
    const starting = new Promise(resolve => { enteredStart = resolve; });
    const h = await harness(t, { start: () => new Promise(resolve => { finishStart = resolve; enteredStart(); }) });
    const url = await h.task();
    let responded = false;
    const first = h.call(url + '/complete', 'POST', {}).then(response => { responded = true; return response.json(); });
    await starting;
    assert.equal(responded, false);
    assert.ok(h.vault.get('scan-added'));
    const duplicate = h.call(url + '/complete', 'POST', {}).then(response => response.json());
    finishStart(false);
    const saved = { ok: true, data: { accountId: 'scan-added', startup: 'failed' } };
    assert.deepEqual(await first, saved);
    assert.deepEqual(await duplicate, saved);
    assert.equal(h.confirms(), 1);
    assert.deepEqual(h.starts, ['scan-added']);
});

test('rejected restart leaves the updated account and saved authorization available', async t => {
    const h = await harness(t, { restart: () => { throw new Error('internal failure'); } });
    const url = await h.task();
    const response = await (await h.call(url + '/complete', 'POST', { accountId: 'original' })).json();
    assert.deepEqual(response, { ok: true, data: { accountId: 'original', startup: 'failed' } });
    assert.ok(h.vault.matches('original', h.accounts[0]));
    assert.equal(h.accounts.length, 1);
});

test('channel switches keep the account ID and restore prior authorization if a different game role scans', async t => {
    let result = 'rejected';
    const h = await harness(t, {
        credentials: { provider: 'yyb', openid: 'other-channel-openid' },
        waitForWxIdentity: async id => {
            assert.equal(id, 'original');
            assert.equal(h.vault.get(id).credentials.provider, 'yyb');
            return result;
        },
    });
    h.accounts[0].gameGid = 1234;
    h.vault.set('original', { enabled: true, reconnectDelayMin: 8 }, 'native-code', {
        ...credentials, provider: 'pcmgr',
    });
    const previous = h.vault.get('original');
    const refusedTask = await h.task();
    const refused = await (await h.call(refusedTask + '/complete', 'POST', { accountId: 'original', remark: '临时备注' })).json();
    assert.equal(refused.data.startup, 'identity_rejected');
    assert.equal(h.accounts[0].code, 'native-code');
    assert.equal(h.accounts[0].name, '原有微信');
    assert.equal(h.accounts[0].gameGid, 1234);
    assert.equal(h.vault.get('original').session, previous.session);
    assert.deepEqual(h.vault.get('original').credentials, previous.credentials);
    assert.equal(h.vault.get('original').reconnectDelayMin, 8);
    assert.ok(h.vault.matches('original', h.accounts[0]));

    result = 'accepted';
    const acceptedTask = await h.task();
    const accepted = await (await h.call(acceptedTask + '/complete', 'POST', { accountId: 'original', reconnectDelayMin: 8 })).json();
    assert.deepEqual(accepted.data, { accountId: 'original', startup: 'connecting' });
    assert.equal(h.accounts.length, 1);
    assert.equal(h.accounts[0].gameGid, 1234);
    assert.equal(h.vault.get('original').credentials.provider, 'yyb');
    assert.ok(h.vault.matches('original', h.accounts[0]));
});

test('closing the HTTP server disposes active WeChat scan tasks', async t => {
    const h = await harness(t);
    await h.task();
    assert.equal(h.destroyed(), 0);
    await h.close();
    assert.equal(h.destroyed(), 1);
});

test('closing scan while confirm is pending never adds or restarts an account', async t => {
    let finish; let entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const h = await harness(t, { confirm: () => { entered(); return new Promise(resolve => { finish = resolve; }); } });
    const url = await h.task(); const completing = h.call(url + '/complete', 'POST', {}); await ready;
    await h.call(url, 'DELETE'); finish();
    assert.equal((await (await completing).json()).ok, false);
    assert.equal(h.accounts.length, 1); assert.equal(h.starts.length, 0); assert.deepEqual(h.vault.list(), {});
});
test('scan relogin updates the explicitly edited account without duplicating it', async t => {
    const h = await harness(t); const url = await h.task();
    const result = await (await h.call(url + '/complete', 'POST', { accountId: 'original' })).json();
    assert.equal(result.ok, true); assert.equal(h.accounts.length, 1); assert.equal(h.accounts[0].name, '原有微信');
    assert.deepEqual(h.restarts, ['original']); assert.equal(h.vault.get('original').credentials.openid, credentials.openid);
});
test('WeChat remark overrides the nickname and updates the selected account when editing', async t => {
    const h = await harness(t);
    const added = await h.task();
    await h.call(added + '/complete', 'POST', { remark: '  农场小号  ' });
    assert.equal(h.accounts[1].name, '农场小号');
    const edited = await h.task();
    await h.call(edited + '/complete', 'POST', { accountId: 'scan-added', remark: '新备注' });
    assert.equal(h.accounts.length, 2);
    assert.equal(h.accounts[1].name, '新备注');
});

test('ordinary users can enroll a private WeChat account without overriding an existing account', async t => {
    const h = await harness(t);
    const actor = 'first-owner';
    const created = await (await h.call('/api/yyb-scan/tasks', 'POST', { channel: 'pcmgr' }, actor)).json();
    assert.equal(created.ok, true);
    const url = `/api/yyb-scan/tasks/${created.data.taskId}`;
    await h.call(url + '/status', 'GET', undefined, actor);
    const rejected = await (await h.call(url + '/complete', 'POST', { accountId: 'original' }, actor)).json();
    assert.match(rejected.error, /不能指定已有账号/);
    assert.equal(h.confirms(), 0);
    const success = await (await h.call(url + '/complete', 'POST', { remark: '自己的农场', ownerId: 'second-owner' }, actor)).json();
    assert.deepEqual(success.data, { accountId: 'scan-added', startup: 'connecting' });
    assert.equal(h.accounts[1].ownerId, actor);
    assert.equal(h.accounts[1].name, '自己的农场');
    assert.equal(h.accounts[0].code, 'native-code');
    assert.equal(h.vault.get('scan-added').credentials.openid, credentials.openid);
    assert.deepEqual(h.starts, ['scan-added']);
    assert.equal((await h.call('/api/yyb-scan/config', 'POST', { accountId: 'scan-added' }, 'second-owner')).status, 403);
    assert.equal((await h.call('/api/yyb-scan/config', 'POST', { enabled: false }, actor)).status, 403);
    assert.equal((await h.call('/api/yyb-scan/retry', 'POST', { accountId: 'scan-added' }, 'second-owner')).status, 403);
    const full = await (await h.call('/api/yyb-scan/tasks', 'POST', {}, actor)).json();
    assert.match(full.error, /账号配额/);
    const other = await (await h.call('/api/yyb-scan/tasks', 'POST', {}, 'second-owner')).json();
    const otherUrl = `/api/yyb-scan/tasks/${other.data.taskId}`;
    await h.call(otherUrl + '/status', 'GET', undefined, 'second-owner');
    const duplicate = await (await h.call(otherUrl + '/complete', 'POST', {}, 'second-owner')).json();
    assert.match(duplicate.error, /已绑定/);
    assert.equal(h.accounts.length, 2);
});

test('ordinary user entitlement is checked again immediately before persistence', async t => {
    let quota = 1;
    const h = await harness(t, { accountLimit: () => quota, issueCode: async () => { quota = 0; } });
    const auth = 'first-owner';
    const created = await (await h.call('/api/yyb-scan/tasks', 'POST', {}, auth)).json();
    const url = `/api/yyb-scan/tasks/${created.data.taskId}`;
    await h.call(url + '/status', 'GET', undefined, auth);
    const denied = await (await h.call(url + '/complete', 'POST', {}, auth)).json();
    assert.match(denied.error, /账号配额/);
    assert.equal(h.accounts.length, 1);
    assert.deepEqual(h.vault.list(), {});
    assert.deepEqual(h.starts, []);
});

test('when saving a private account fails, its staged authorization is removed', async t => {
    const h = await harness(t, { save: () => { throw new Error('disk write failed'); } });
    const auth = 'first-owner';
    const created = await (await h.call('/api/yyb-scan/tasks', 'POST', {}, auth)).json();
    const url = `/api/yyb-scan/tasks/${created.data.taskId}`;
    await h.call(url + '/status', 'GET', undefined, auth);
    const result = await (await h.call(url + '/complete', 'POST', {}, auth)).json();
    assert.match(result.error, /disk write failed/);
    assert.equal(h.accounts.length, 1);
    assert.deepEqual(h.vault.list(), {});
    assert.deepEqual(h.starts, []);
});
