const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const { applyConfigSnapshot, getConfigSnapshot } = require('../dist/models/store/account-config');
const { normalizeAccountConfig, globalConfig } = require('../dist/models/store/shared-state');

test('automation pause is stored per account and can be cleared independently', () => {
    const first = '__automation_pause_first__';
    const second = '__automation_pause_second__';
    const until = Date.now() + 60_000;
    const apply = (accountId, payload) => applyConfigSnapshot(payload, { accountId, persist: false });
    try {
        assert.equal(normalizeAccountConfig({}).automationPausedUntil, 0);
        apply(first, { automationPausedUntil: until });
        apply(second, { automationPausedUntil: until + 60_000 });
        apply(first, { automation: { farm: false } });
        assert.equal(getConfigSnapshot(first).automationPausedUntil, until);
        assert.throws(() => apply(first, { automationPausedUntil: 'tomorrow' }), { code: 'INVALID_CONFIG' });
        assert.equal(getConfigSnapshot(first).automationPausedUntil, until);
        apply(first, { automationPausedUntil: 0 });
        assert.equal(getConfigSnapshot(first).automationPausedUntil, 0);
        assert.equal(getConfigSnapshot(second).automationPausedUntil, until + 60_000);
    } finally {
        delete globalConfig.accountConfigs[first];
        delete globalConfig.accountConfigs[second];
    }
});

test('worker defers automation at login, resumes on the deadline, and clears the timer on manual resume', () => {
    const filename = require.resolve('../dist/core/worker');
    let now = 1_000;
    const timers = new Map();
    const events = [];
    const noop = () => {};
    const setTimer = (name, delay, run) => timers.set(name, { delay, run });
    const modules = {
        '../models/task-journal': { recoverInterruptedTasks: () => {} },
        '../config/config': { CONFIG: {} },
        '../models/store': { getAutomation: () => ({}), applyConfigSnapshot: value => value },
        '../services/email': { configureEmailClaim: noop, checkAndClaimEmails: noop },
        '../services/farm': {
            startFarmCheckLoop: () => events.push('farm-start'),
            stopFarmCheckLoop: () => events.push('farm-stop'),
            refreshFarmCheckLoop: noop,
        },
        '../services/friend': {
            startFriendCheckLoop: () => events.push('friend-start'),
            stopFriendCheckLoop: () => events.push('friend-stop'),
            refreshFriendCheckLoop: noop,
        },
        '../services/ranch/automation': { getRoutineState: () => ({ nextCheckAt: Infinity }), resetSchedule: noop },
        '../services/scheduler': { createScheduler: () => ({
            clear: name => timers.delete(name),
            setIntervalTask: setTimer,
            setTimeoutTask: setTimer,
        }) },
        '../services/status': { setRecordGoldExpHook: noop },
        '../services/automation-lock': { runExclusiveAutomationTask: () => Promise.resolve() },
        '../services/mystery-shop-auto': { isMysteryShopWatchEnabled: () => false },
        '../utils/utils': { setLogHook: noop, getSystemDateKey: () => '2026-12-03' },
    };
    const worker = vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}\n;({
        configure: applyRuntimeConfig,
        start() { loginReady = true; startBusinessLoops(); },
    })`, {
        exports: {}, Date: { now: () => now },
        process: { env: { FARM_ACCOUNT_ID: 'worker' }, send: noop, on: noop, once: noop },
        require: name => modules[name] || {},
    }, { filename });

    worker.configure({ automationPausedUntil: 2_000 });
    worker.start();
    assert.deepEqual(events, []);
    assert.equal(timers.has('unified_next_tick'), false);
    assert.equal(timers.get('automation_resume').delay, 1_000);

    now = 2_000;
    const resume = timers.get('automation_resume').run;
    timers.delete('automation_resume');
    resume();
    assert.deepEqual(events, ['farm-start', 'friend-start']);
    assert.ok(timers.has('unified_next_tick'));

    worker.configure({ automationPausedUntil: 3_000 });
    assert.deepEqual(events.slice(-2), ['farm-stop', 'friend-stop']);
    assert.equal(timers.has('unified_next_tick'), false);
    assert.equal(timers.has('pet_auto_feed'), false);
    worker.configure({ automationPausedUntil: 0 });
    assert.deepEqual(events.slice(-2), ['farm-start', 'friend-start']);
    assert.equal(timers.has('automation_resume'), false);
});
