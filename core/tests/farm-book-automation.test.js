const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const protobuf = require('protobufjs');
const { applyConfigSnapshot, getConfigSnapshot } = require('../dist/models/store/account-config');
const { globalConfig } = require('../dist/models/store/shared-state');

test('farm book and collection reward switches are off by default and scoped to their own account', t => {
    const first = '__book-auto-enabled__';
    const second = '__book-auto-default__';
    t.after(() => {
        delete globalConfig.accountConfigs[first];
        delete globalConfig.accountConfigs[second];
    });
    applyConfigSnapshot({ automation: { farm_auto_illustrated: true } }, { accountId: first, persist: false });
    assert.equal(getConfigSnapshot(first).automation.farm_auto_illustrated, true);
    assert.equal(getConfigSnapshot(first).automation.farm_auto_collection_rewards, false);
    assert.equal(getConfigSnapshot(second).automation.farm_auto_illustrated, false);
});

test('automatic reward worker respects each switch, skips duplicate ticks and stops on pause', async () => {
    const filename = require.resolve('../dist/core/worker');
    let now = 50_000;
    let release;
    const paused = new Promise(resolve => { release = resolve; });
    const calls = [];
    const auto = { farm_auto_illustrated: true, farm_auto_collection_rewards: true };
    const noOp = () => {};
    const modules = {
        '../models/task-journal': { recoverInterruptedTasks: () => {} },
        '../config/config': { CONFIG: {} },
        '../models/store': { getAutomation: () => auto },
        '../services/status': { setRecordGoldExpHook: noOp },
        '../services/scheduler': { createScheduler: () => ({}) },
        '../services/automation-lock': { runExclusiveAutomationTask: async (_name, work) => work() },
        '../services/illustrated': {
            claimIllustratedRewards: async (type, allowed) => {
                calls.push(type);
                if (type === 1) await paused;
                return allowed() ? { rewards: [] } : null;
            },
        },
        '../services/collections': { claimCollectionRewards: async () => { calls.push('collections'); return { skipped: true }; } },
        '../utils/network': { getGatewayLoad: () => ({}) },
        '../utils/low-priority-gate': { isGatewayHealthyForBusiness: () => true },
        '../utils/request-context': { runWithRequestClass: (_class, work) => work() },
        '../utils/utils': { setLogHook: noOp, log: noOp, logWarn: noOp },
    };
    const worker = vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}\n;({
        ready() { loginReady = true; businessLoopsReady = true; },
        pause(until) { automationPausedUntil = until; },
        queue: queueFarmRewardClaims,
        pending() { return farmRewardTask; },
    })`, {
        exports: {}, Date: { now: () => now },
        process: { env: { FARM_ACCOUNT_ID: 'test' }, send: noOp, on: noOp, once: noOp },
        require: name => modules[name] || {},
    }, { filename });

    worker.ready();
    worker.queue();
    worker.queue();
    assert.deepEqual(calls, [1]);
    worker.pause(now + 60_000);
    release();
    await worker.pending();
    await new Promise(setImmediate);
    assert.deepEqual(calls, [1]);
    worker.pause(0);
    now += 5 * 60_000;
    auto.farm_auto_illustrated = false;
    worker.queue();
    await worker.pending();
    assert.deepEqual(calls, [1, 'collections']);
});

test('collection reward automation reads authoritative score and checks the guard before claiming', async t => {
    const root = new protobuf.Root().loadSync(path.resolve(__dirname, '../src/proto/collectionpb.proto'), { keepCase: true });
    const methods = ['GetCollections', 'ClaimCollectionReward'];
    const types = Object.fromEntries(methods.flatMap(method => ['Request', 'Reply'].map(suffix => {
        const name = method + suffix;
        return [name, root.lookupType('gamepb.collectionpb.' + name)];
    })));
    const network = require('../dist/utils/network');
    const proto = require('../dist/utils/proto');
    const restoreTypes = Object.fromEntries(Object.keys(types).map(name => [name, proto.types[name]]));
    Object.assign(proto.types, types);
    t.after(() => Object.assign(proto.types, restoreTypes));

    let claimedScore = 0;
    let writes = 0;
    let allow = true;
    let pauseOnRead = true;
    t.mock.method(network, 'sendMsgAsync', async (_, method, body) => {
        const request = types[method + 'Request'].decode(body);
        if (method === 'GetCollections') {
            assert.deepEqual(request.categories, [1]);
            if (pauseOnRead) allow = false;
            return { body: types.GetCollectionsReply.encode({ details: [{ category: 1, current_score: 400, claimed_reward_score: claimedScore }] }).finish() };
        }
        assert.equal(method, 'ClaimCollectionReward');
        assert.equal(request.category, 1);
        claimedScore = 400;
        writes++;
        return { body: types.ClaimCollectionRewardReply.encode({ current_score: 400, claimed_reward_score: 400, claimed_scores: [400] }).finish() };
    });

    const { claimCollectionRewards } = require('../dist/services/collections');
    assert.equal((await claimCollectionRewards(() => allow)).skipped, true);
    assert.equal(writes, 0);
    allow = true;
    pauseOnRead = false;
    assert.deepEqual((await claimCollectionRewards(() => allow)).claimedScores, [400]);
    assert.equal((await claimCollectionRewards(() => allow)).skipped, true);
    assert.equal(writes, 1);
});
