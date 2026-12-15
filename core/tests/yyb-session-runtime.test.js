const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

function load(relative, overrides, extras = {}) {
    const filename = path.join(__dirname, '../dist', relative);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, __dirname: path.dirname(filename), __filename: filename,
        require(name) {
            if (Object.hasOwn(overrides, name)) return overrides[name];
            if (name.startsWith('node:')) return require(name);
            throw new Error(`Unexpected dependency: ${name}`);
        }, ...extras,
    }, { filename });
    return module.exports;
}

test('hosted account controls preserve renewal lifecycle, await stops and retain existing session IDs', async () => {
    const calls = [];
    let providerOptions, reconnectOptions, finishStop;
    const account = { id: '1', platform: 'wx' };
    const workers = {};
    const processRef = { env: {} };
    let hostedSessions = [];
    let hostedLookup;
    const reconnect = {
        resume: id => calls.push(['resume', id]), cancel: id => calls.push(['cancel', id]),
        close: () => calls.push(['close']), owns: () => true,
        startManually: id => calls.push(['freshStart', id]),
    };
    const engine = load('runtime/runtime-engine.js', {
        '../models/store': { getAccounts: () => ({ accounts: [account] }) },
        '../models/panel-users': { ADMIN_OWNER_ID: 'admin', panelUsers: {} },
        '../config/config': {}, '../services/push': {},
        './runtime-state': { createRuntimeState: () => ({ workers, runtimeEvents: new EventEmitter() }) },
        './relogin-reminder': { createReloginReminderService: () => ({}) },
        './data-provider': { createDataProvider: options => { providerOptions = options; return {}; } },
        './worker-manager': { createWorkerManager: () => ({
            startWorker: (acc, session) => { calls.push(['rawStart', acc.id, session]); return true; },
            stopWorker: id => calls.push(['rawStop', id]),
            restartWorker: () => Promise.resolve('restarted'),
            startAccountWorker: async acc => { calls.push(['hostStart', acc.id]); return true; },
            stopAccountWorker: acc => { calls.push(['hostStop', acc.id]); return new Promise(resolve => { finishStop = resolve; }); },
            detachAllWorkers: async () => calls.push(['detach']),
        }) },
        './yyb-scan-reconnect': { YybScanReconnect: class { constructor(options) { reconnectOptions = options; return reconnect; } } },
        '../session/ipc': {
            listHostedSessions: async () => hostedLookup ?? hostedSessions,
            findAccountSession: (sessions, acc) => sessions.find(session => session.accountId === acc.id),
        },
    }, { process: processRef }).createRuntimeEngine({ processRef });
    assert.equal(engine.startWorker(account, 'existing-session'), true);
    assert.deepEqual(calls.splice(0), [['resume', '1'], ['rawStart', '1', 'existing-session']]);
    assert.equal(await providerOptions.startWorker(account), true);
    assert.deepEqual(calls.splice(0), [['resume', '1'], ['hostStart', '1']]);
    assert.equal(await providerOptions.startWorker(account, true), true);
    assert.deepEqual(calls.splice(0), [['freshStart', '1']]);
    processRef.env.FARM_SESSION_SOCKET = 'test-only';
    hostedSessions = [{ accountId: '1', sessionId: 'active-hosted-session' }];
    assert.equal(await providerOptions.startWorker(account, true), true);
    assert.deepEqual(calls.splice(0), [['resume', '1'], ['rawStart', '1', 'active-hosted-session']]);
    let finishLookup;
    hostedLookup = new Promise(resolve => { finishLookup = resolve; });
    const pendingStart = providerOptions.startWorker(account, true);
    assert.equal(await providerOptions.startWorker(account, true), false);
    const stopping = providerOptions.stopWorker(account);
    assert.deepEqual(calls.splice(0), [['cancel', '1'], ['hostStop', '1']]);
    finishLookup(hostedSessions);
    assert.equal(await pendingStart, false);
    assert.deepEqual(calls.splice(0), []);
    finishStop(); await stopping;
    assert.equal(await providerOptions.restartWorker(account), 'restarted');
    assert.deepEqual(calls.splice(0), [['resume', '1']]);
    // Renewal uses the fresh code path rather than resetting its retry lifecycle.
    assert.equal(reconnectOptions.startWorker(account), true);
    assert.deepEqual(calls.splice(0), [['rawStart', '1', undefined]]);
    await engine.detachAllWorkers();
    assert.deepEqual(calls.splice(0), [['close'], ['detach']]);
});

test('worker manager forwards renewal ownership to the hosted gateway without marking ordinary accounts', () => {
    const children = [];
    class Child extends EventEmitter {
        sent = [];
        constructor() { super(); children.push(this); }
        postMessage(message) { this.sent.push(message); }
    }
    const manager = load('runtime/worker-manager.js', {
        '../services/scheduler': { createScheduler: () => ({}) },
        '@qq-farm-bot/session-contract': {},
        '../session/ipc': { accountSessionKey: account => account.id },
        '../config/runtime-paths': {},
    }, { process: { env: {} } }).createWorkerManager({
        WorkerThread: Child, processRef: { env: { FARM_SESSION_SOCKET: 'test-only' } },
        workerScriptPath: 'worker.js', workers: {}, log() {},
        buildConfigSnapshotForAccount: () => ({}), isYybScan: id => id === 'renewable',
    });
    manager.startWorker({ id: 'renewable', platform: 'wx' });
    manager.startWorker({ id: 'ordinary', platform: 'wx' });
    assert.equal(children[0].sent[0].config.yybScan, true);
    assert.equal(children[1].sent[0].config.yybScan, false);
});

test('hosted gateway applies third-party timeout recovery only to opted-in accounts', async () => {
    const port = new EventEmitter();
    const connected = [];
    const process = { env: {} };
    port.postMessage = () => {};
    load('session/gateway-worker.js', {
        'node:worker_threads': { parentPort: port }, './ipc': {},
        '../utils/proto': { loadProto: async () => {} },
        '../config/config': { updateRuntimeConfig() {} },
        '../utils/network': {
            networkEvents: new EventEmitter(),
            connect: (_code, ready) => { connected.push(process.env.FARM_YYB_SCAN); ready(); },
            getSessionSnapshot: () => ({}),
        },
    }, { process, Buffer });
    for (const yybScan of [true, false]) {
        port.emit('message', { id: connected.length, op: 'open', params: { yybScan } });
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(connected, ['1', '']);
});

test('unhosted restart and stop wait for worker exit and report replacement startup failure', async () => {
    const children = [];
    let failStart = false;
    class Child extends EventEmitter {
        constructor() {
            super();
            if (failStart) throw new Error('worker failed to start');
            children.push(this);
        }
        postMessage(message) { this.lastMessage = message; }
    }
    const scheduler = { clear() {}, setTimeoutTask() {} };
    const manager = load('runtime/worker-manager.js', {
        '../services/scheduler': { createScheduler: () => scheduler },
        '@qq-farm-bot/session-contract': {},
        '../session/ipc': { accountSessionKey: account => account.id },
        '../config/runtime-paths': {},
    }, { process: { env: {} }, setTimeout, clearTimeout }).createWorkerManager({
        WorkerThread: Child, processRef: { env: {} }, workerScriptPath: 'worker.js', workers: {},
        globalLogs: [], log() {}, addAccountLog() {}, buildConfigSnapshotForAccount: () => ({}),
    });
    const account = { id: '1', platform: 'wx' };
    assert.equal(manager.startWorker(account), true);
    let finished = false;
    const restarting = manager.restartWorker(account).then(result => { finished = true; return result; });
    assert.equal(await manager.restartWorker(account), false);
    assert.equal(finished, false);
    assert.equal(children.length, 1);
    failStart = true;
    children[0].emit('exit', 0, null);
    assert.equal(await restarting, false);

    failStart = false;
    assert.equal(manager.startWorker(account), true);
    finished = false;
    const stopping = manager.stopAccountWorker(account).then(() => { finished = true; });
    await Promise.resolve();
    assert.equal(finished, false);
    assert.equal(children[1].lastMessage.type, 'stop');
    children[1].emit('exit', 0, null);
    await stopping;
    assert.equal(finished, true);
});

test('expired users stop active and retained sessions, then can restart manually after renewal', async () => {
    let now = 100;
    let tick;
    const owner = { id: 'member', enabled: true, expiresAt: 200 };
    const accounts = [
        { id: '1', createdAt: 10, ownerId: 'member' },
        { id: '2', createdAt: 20, ownerId: 'admin' },
        { id: '3', createdAt: 30, ownerId: 'disabled' },
        { id: '4', createdAt: 40, ownerId: 'member' },
    ];
    const users = [owner, { id: 'disabled', enabled: false, expiresAt: null }];
    const workers = {};
    const starts = [];
    const stops = [];
    const key = acc => JSON.stringify([acc.id, acc.createdAt]);
    const hosted = accounts.map(acc => ({ accountKey: key(acc), sessionId: acc.id }));
    let provider, reconnect;
    let rejectFirstOwnerStop = true;
    const engine = load('runtime/runtime-engine.js', {
        '../models/store': { getAccounts: () => ({ accounts }), getSystemConfig: () => null },
        '../models/panel-users': { ADMIN_OWNER_ID: 'admin', panelUsers: { get: id => users.find(x => x.id === id), list: () => users } },
        '../config/config': {}, '../services/push': {},
        './runtime-state': { createRuntimeState: () => ({ workers, runtimeEvents: new EventEmitter(), log() {}, addAccountLog() {} }) },
        './relogin-reminder': { createReloginReminderService: () => ({}) },
        './data-provider': { createDataProvider: options => { provider = options; return {}; } },
        './worker-manager': { createWorkerManager: options => {
            const start = (acc, session) => {
                if (!options.canStartAccount(acc)) return false;
                starts.push([acc.id, session]);
                workers[acc.id] = {};
                return true;
            };
            return {
                startWorker: start, startAccountWorker: start, restartWorker: start,
                stopAccountWorker: async acc => {
                    stops.push(acc.id);
                    if (acc.id === '1' && rejectFirstOwnerStop) {
                        rejectFirstOwnerStop = false;
                        throw new Error('temporary stop failure');
                    }
                    delete workers[acc.id];
                    const hostedIndex = hosted.findIndex(session => session.accountKey === key(acc));
                    if (hostedIndex >= 0) hosted.splice(hostedIndex, 1);
                },
                detachAllWorkers: async () => {},
            };
        } },
        './yyb-scan-reconnect': { YybScanReconnect: class {
            constructor(options) { reconnect = options; }
            resume() {}
            cancel() {}
            close() {}
        } },
        '../session/ipc': {
            accountSessionKey: key, listHostedSessions: async () => hosted,
            findAccountSession: (sessions, acc) => sessions.find(session => session.accountKey === key(acc)),
        },
    }, {
        process: { env: { FARM_SESSION_SOCKET: 'fixture' } },
        Date: { now: () => now },
        setInterval(fn, delay) { assert.equal(delay, 5000); tick = fn; return {}; },
        clearInterval() { tick = undefined; },
    }).createRuntimeEngine();

    await engine.start({ autoStartAccounts: false });
    assert.deepEqual(starts, [['1', '1'], ['2', '2'], ['4', '4']]);
    assert.deepEqual(stops, ['3']);
    delete workers['4'];
    assert.ok(hosted.some(session => session.sessionId === '4'));
    assert.equal(reconnect.canReconnect('1'), true);
    now = 200;
    assert.equal(reconnect.canReconnect('1'), false);
    tick();
    tick();
    await assert.rejects(provider.startWorker(accounts[0]), /归属用户不可用/);
    await assert.rejects(provider.restartWorker(accounts[0]), /归属用户不可用/);
    assert.deepEqual(stops, ['3', '1', '4']);
    assert.ok(!hosted.some(session => session.sessionId === '4'));
    assert.ok(workers['2']);
    await new Promise(setImmediate);
    assert.ok(workers['1']);
    owner.expiresAt = 400;
    await assert.rejects(provider.startWorker(accounts[0]), /归属用户不可用/);
    tick();
    await new Promise(setImmediate);
    assert.deepEqual(stops, ['3', '1', '4', '1']);
    assert.equal(workers['1'], undefined);
    assert.equal(starts.length, 3);
    assert.equal(await provider.startWorker(accounts[0]), true);
    await engine.detachAllWorkers();
    assert.equal(tick, undefined);
});

test('verified game identity rejects a new cross-channel duplicate and preserves the original account', () => {
    const accounts = [
        { id: '1', platform: 'wx', ownerId: 'admin' },
        { id: '2', platform: 'wx', ownerId: 'admin', pendingWxIdentity: true },
        { id: '3', platform: 'wx', ownerId: 'admin', pendingWxIdentity: true },
        { id: '4', platform: 'wx', ownerId: 'admin' },
    ];
    let verifyWxIdentity;
    const deleted = [];
    const logs = [];
    load('runtime/runtime-engine.js', {
        '../models/store': {
            getAccounts: () => ({ accounts }),
            addOrUpdateAccount: update => Object.assign(accounts.find(account => account.id === update.id), update),
            deleteAccount: id => { deleted.push(id); accounts.splice(accounts.findIndex(account => account.id === id), 1); },
        },
        '../models/panel-users': { ADMIN_OWNER_ID: 'admin', panelUsers: {} },
        '../config/config': {}, '../services/push': {},
        './runtime-state': { createRuntimeState: () => ({
            workers: {}, runtimeEvents: new EventEmitter(),
            addAccountLog: (type, message, id) => logs.push({ type, message, id }),
        }) },
        './relogin-reminder': { createReloginReminderService: () => ({}) },
        './data-provider': { createDataProvider: () => ({}) },
        './worker-manager': { createWorkerManager: options => { verifyWxIdentity = options.verifyWxIdentity; return {}; } },
        './yyb-scan-reconnect': { YybScanReconnect: class {} },
        '../session/ipc': {},
    }, { process: { env: {} } }).createRuntimeEngine();
    assert.equal(verifyWxIdentity('1', 1234), true);
    assert.equal(verifyWxIdentity('2', 1234), false);
    assert.deepEqual(deleted, ['2']);
    assert.equal(accounts[0].gameGid, 1234);
    assert.equal(logs[0].id, '1');
    assert.equal(verifyWxIdentity('4', 1234), false);
    assert.ok(accounts.some(account => account.id === '4'), 'historical accounts are retained');
    assert.equal(verifyWxIdentity('3', 5678), true);
    assert.equal(accounts.find(account => account.id === '3').pendingWxIdentity, false);
    assert.equal(verifyWxIdentity('1', 5678), false, 'editing cannot attach a different game role');
});
