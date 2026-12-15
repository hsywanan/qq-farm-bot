const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

const { PlantPhase } = require('../dist/config/config');
const { globalConfig, normalizeAccountConfig } = require('../dist/models/store/shared-state');
const { applyConfigSnapshot, getAccountConfigSnapshot } = require('../dist/models/store/account-config');
const { selectPetFood, selectDogFoodPurchase } = require('../dist/services/pet-auto-feed');
const DAY = 86400;

function load(filepath, overrides, DateOverride = Date) {
    const resolved = require.resolve(filepath);
    const localRequire = createRequire(resolved);
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(resolved, 'utf8'), {
        exports: module.exports, module, Date: DateOverride,
        require: name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name),
    });
    return module.exports;
}

function farm({ lead = 10, matureIn = 30, activeDog = 0, automaticHarvest = true, trackPlant = false } = {}) {
    const now = 1700000000000;
    let clock = now;
    let harvested = false;
    const maturity = now + matureIn * 1000;
    const calls = [];
    const timers = new Map();
    const events = new EventEmitter();
    const config = { farm: true, fertilizer: 'none', pet_maturity_guard: true, pet_guard_dog_id: 90031, pet_guard_lead_seconds: lead };
    const land = { id: 1, unlocked: true, plant: { id: 101, phases: [
        { phase: PlantPhase.GERMINATION, begin_time: now / 1000 - 100 },
        { phase: PlantPhase.MATURE, begin_time: maturity / 1000 },
    ] } };
    class TestDate extends Date { static now() { return clock; } }
    const service = load('../dist/services/farm/scheduler', {
        '../../models/store': { isAutomationOn: key => !!config[key], getAutomation: () => config },
        '../../utils/network': { getUserState: () => ({ gid: 1 }), networkEvents: events },
        '../../utils/utils': {
            toNum: Number, toTimeSec: Number, serverTimeToLocalMs: Number,
            log() {}, logWarn() {}, randomDelay: async () => {},
        },
        '../friend/visit-strategy': { inFarmQuietHours: () => false },
        '../automation-lock': { runExclusiveAutomationTask: (_name, task) => task() },
        '../../utils/request-context': { runWithRequestClass: (_name, task) => task() },
        '../stats': { recordOperation() {} },
        '../scheduler': { createScheduler: () => ({
            setTimeoutTask(name, ms, task) { timers.set(name, { at: clock + ms, task }); },
            clear(name) { timers.delete(name); },
            has(name) { return timers.has(name); },
            clearAll() { timers.clear(); },
        }) },
        './land-analysis': {
            getCurrentPhase: phases => clock >= maturity ? phases[1] || phases[0] : phases[0],
            isExplicitMaturePhase: p => p?.phase === PlantPhase.MATURE,
            getCleanableFarmSocialEventItemIds: () => [],
            analyzeLands: () => ({
                harvestable: !harvested && clock >= maturity && automaticHarvest ? [1] : [],
                growing: [], needWeed: [], needBug: [], needWater: [], needInteractionCleanup: [],
                dead: [], empty: [], unlockable: [], upgradable: [],
            }),
            resolveRemovableHarvestedLands: async () => ({ removable: trackPlant && harvested ? [1] : [], growing: [] }),
        },
        ...(trackPlant ? { './planting': {
            ...require('../dist/services/farm/planting'),
            autoPlantEmptyLands: async () => { calls.push(['plant', clock - now]); return { plantedLands: [1] }; },
        } } : {}),
        './api': {
            getAllLands: async () => {
                const lands = [harvested ? { id: 1, unlocked: true } : land];
                events.emit('ownFarmLandsUpdated', lands, true);
                return { lands };
            },
            harvest: async () => {
                calls.push(['harvest', clock - now]);
                harvested = true;
                const updated = { id: 1, unlocked: true };
                events.emit('ownFarmLandsUpdated', [updated], false);
                return { land: [updated] };
            },
        },
        '../pets': { applyPetMaturityGuard: async (dogId, protect, isCurrent, onDispatched) => {
            assert.equal(isCurrent(), true);
            if (protect ? activeDog !== 0 : activeDog !== dogId) return 'unchanged';
            activeDog = protect ? dogId : 0;
            if (protect) onDispatched();
            calls.push([protect ? 'deploy' : 'recall', clock - now]);
            return 'changed';
        } },
    }, TestDate);
    service.startFarmCheckLoop({ externalScheduler: true });
    return {
        service, calls, config,
        setClock(ms) { clock = now + ms; },
        get wakeIn() { return (timers.get('farm_push_check')?.at ?? Infinity) - now; },
        async advance(ms) {
            clock = now + ms;
            const timer = timers.get('farm_push_check');
            assert.ok(timer && timer.at <= clock, 'there must be a scheduled farm wake');
            timers.delete('farm_push_check');
            await timer.task();
        },
    };
}

test('manual harvest never replants, and manual full harvest follows the farm switch and pause', async () => {
    for (const [operation, farmEnabled, paused, expectPlant] of [
        ['harvest', true, false, false],
        ['all', false, false, false],
        ['all', true, true, false],
        ['all', true, false, true],
    ]) {
        const h = farm({ trackPlant: true });
        h.config.farm = farmEnabled;
        h.config.pet_maturity_guard = false;
        if (paused) h.service.stopFarmCheckLoop({ preservePetGuard: true });
        h.setClock(30000);
        await h.service.runFarmOperation(operation);
        assert.deepEqual(h.calls.map(call => call[0]), expectPlant ? ['harvest', 'plant'] : ['harvest']);
    }
});

test('capital mode wakes before maturity and recalls its own dog five seconds after harvest', async () => {
    const h = farm();
    await h.service.checkFarm();
    assert.deepEqual(h.calls, []);
    assert.equal(h.wakeIn, 20000);
    await h.advance(20000);
    await h.advance(30000);
    assert.equal(h.wakeIn, 35000);
    await h.advance(35000);
    assert.deepEqual(h.calls, [['deploy', 20000], ['harvest', 30000], ['recall', 35000]]);
    assert.equal(h.wakeIn, Infinity);
});

test('an already deployed manual dog is neither replaced nor recalled', async () => {
    const h = farm({ activeDog: 90031 });
    await h.service.checkFarm();
    await h.advance(20000);
    await h.advance(30000);
    assert.deepEqual(h.calls, [['harvest', 30000]]);
    assert.equal(h.wakeIn, Infinity);
});

test('safety recall works without a harvest and rearms at actual maturity after a long lead', async () => {
    const h = farm({ lead: 300, matureIn: 260, automaticHarvest: false });
    await h.service.checkFarm();
    assert.equal(h.wakeIn, 120000);
    await h.advance(120000);
    await h.advance(250000);
    assert.deepEqual(h.calls, [['deploy', 0], ['recall', 120000], ['deploy', 250000]]);
});

test('custom recall delay and live maximum-duration edits reschedule an active guard', async () => {
    const afterHarvest = farm();
    afterHarvest.config.pet_guard_recall_seconds = 8;
    await afterHarvest.service.checkFarm();
    await afterHarvest.advance(20000);
    await afterHarvest.advance(30000);
    assert.equal(afterHarvest.wakeIn, 38000);
    await afterHarvest.advance(38000);
    assert.deepEqual(afterHarvest.calls.at(-1), ['recall', 38000]);

    const duration = farm();
    await duration.service.checkFarm();
    await duration.advance(20000);
    duration.config.pet_guard_max_seconds = 6;
    duration.service.refreshFarmCheckLoop();
    assert.equal(duration.wakeIn, 26000);
    await duration.advance(26000);
    assert.deepEqual(duration.calls.at(-1), ['recall', 26000]);
});

test('disabling capital mode recalls the dog it dispatched', async () => {
    const h = farm();
    await h.service.checkFarm();
    await h.advance(20000);
    h.config.pet_maturity_guard = false;
    h.service.refreshFarmCheckLoop();
    assert.equal(h.wakeIn, 20000);
    await h.advance(20000);
    assert.deepEqual(h.calls, [['deploy', 20000], ['recall', 20000]]);
});

test('pet automation defaults are off and valid numeric settings survive normalization', () => {
    const old = normalizeAccountConfig({ automation: { farm: true } }).automation;
    assert.equal(old.pet_maturity_guard, false);
    assert.equal(old.pet_auto_feed, false);
    const configured = normalizeAccountConfig({ automation: {
        pet_maturity_guard: true, pet_auto_feed: true, pet_guard_dog_id: 90031,
        pet_guard_lead_seconds: 42, pet_feed_keep_days: 12,
    } }).automation;
    assert.equal(configured.pet_guard_dog_id, 90031);
    assert.equal(configured.pet_guard_lead_seconds, 42);
    assert.equal(configured.pet_feed_keep_days, 12);
    assert.equal(configured.pet_auto_feed, true);
});

test('saving and reapplying partial settings preserve pet values per account', () => {
    const id = '__pet_automation_test__';
    try {
        const automation = {
            pet_maturity_guard: true, pet_auto_feed: true, pet_guard_dog_id: 90031,
            pet_guard_lead_seconds: 42, pet_feed_keep_days: 12,
        };
        applyConfigSnapshot({ automation }, { accountId: id, persist: false });
        applyConfigSnapshot({ automation: { farm: false } }, { accountId: id, persist: false });
        const saved = getAccountConfigSnapshot(id).automation;
        for (const [key, value] of Object.entries(automation)) assert.equal(saved[key], value);
        assert.equal(getAccountConfigSnapshot('__pet_unconfigured_test__').automation.pet_maturity_guard, false);
    } finally {
        delete globalConfig.accountConfigs[id];
    }
});

test('auto-feed honors food priority, duration caps, and the per-run limit', () => {
    const food = [{ id: 90004, count: 50 }, { id: 90005, count: 50 }, { id: 90006, count: 50 }];
    assert.deepEqual(selectPetFood(30, 0, 30 * DAY, food), { itemId: 90004, count: 10 });
    assert.equal(selectPetFood(10, 8 * DAY, 30 * DAY, food.slice(1)), null);
    assert.deepEqual(selectPetFood(10, 7 * DAY, 30 * DAY, food.slice(1)), { itemId: 90005, count: 1 });
    assert.deepEqual(selectPetFood(10, 5 * DAY, 30 * DAY, food.slice(2)), { itemId: 90006, count: 1 });
    assert.equal(selectPetFood(30, 28 * DAY, 30 * DAY, food.slice(1)), null);
    assert.equal(selectPetFood(10, 10 * DAY, 30 * DAY, food), null);
});

test('capital mode checks food before deploying and skips deployment when feeding cannot restore protection', async () => {
    let foodSeconds = 0;
    let activeDogId = 0;
    let canFeed = false;
    const calls = [];
    const messageType = { encode: () => ({ finish: () => Buffer.alloc(0) }), create: x => x, decode: () => ({}) };
    const { applyPetMaturityGuard } = load('../dist/services/pets', {
        './dog-skill-gifts': { getDogInfo: async () => ({
            protect_time: foodSeconds, current_dog_id: activeDogId, dogs: [{ id: 90031, owned: 1 }],
        }) },
        './pet-auto-feed': { runPetAutoFeed: async () => {
            calls.push('feed');
            if (canFeed) foodSeconds = DAY;
        } },
        '../utils/network': { sendMsgAsync: async (_service, method) => {
            calls.push(method);
            activeDogId = method === 'DeployDog' ? 90031 : 0;
            return { body: Buffer.alloc(0) };
        } },
        '../utils/proto': { types: {
            DeployDogRequest: messageType, DeployDogReply: messageType,
            WithdrawDogRequest: messageType, WithdrawDogReply: messageType,
        } },
        '../utils/utils': { toNum: Number, log() {}, logWarn() {} },
    });
    await assert.rejects(applyPetMaturityGuard(90031, true, () => true));
    assert.deepEqual(calls, ['feed']);
    canFeed = true;
    let dispatched = false;
    assert.equal(await applyPetMaturityGuard(90031, true, () => true, () => { dispatched = true; }), 'changed');
    assert.equal(dispatched, true);
    assert.equal(await applyPetMaturityGuard(90021, false, () => true), 'unchanged');
    assert.equal(await applyPetMaturityGuard(90031, false, () => true), 'changed');
    assert.deepEqual(calls, ['feed', 'feed', 'DeployDog', 'WithdrawDog']);
});

test('auto-feed does not consume food when disabled or disabled mid-request', async () => {
    const config = { pet_auto_feed: false, pet_feed_keep_days: 10 };
    let reads = 0;
    const { runPetAutoFeed } = load('../dist/services/pet-auto-feed', {
        '../models/store': { getAutomation: () => config },
        './pets': {
            DOG_FOOD_DURATIONS: new Map([[90004, DAY], [90005, 3 * DAY], [90006, 5 * DAY]]),
            getPetInfo: async () => {
                reads++;
                config.pet_auto_feed = false;
                return { protectDuration: 0, maxProtectDuration: 30 * DAY, foods: [{ id: 90004, count: 10 }] };
            },
            useDogFood: async () => assert.fail('disabled auto-feed must not consume food'),
        },
    });
    assert.equal((await runPetAutoFeed()).fed, false);
    assert.equal(reads, 0);
    config.pet_auto_feed = true;
    assert.equal((await runPetAutoFeed()).fed, false);
    assert.equal(reads, 1);
});

test('dog-food auto-buy accepts only the selected one-item offer and caps the order by balance and limit', () => {
    const product = (id, item, currency, price, balance, remaining) => ({
        id, purchasable: true, rewards: [{ id: item, count: 1 }],
        price: { id: currency, count: price, balance }, limit: { remaining },
    });
    const valid = product(1016, 90005, 1004, 11, 24, 5);
    const goods = [
        { ...valid, id: 2000, rewards: [{ id: 90005, count: 1 }, { id: 80001, count: 1 }] },
        product(1015, 90004, 1004, 4, 99, 4),
        product(3000, 90005, 1002, 1, 99, 1),
        valid,
    ];
    assert.deepEqual(selectDogFoodPurchase(goods, 90005, 10), { offer: valid, count: 2 });
    assert.equal(selectDogFoodPurchase(goods.slice(0, -1), 90005, 10), null);
    assert.equal(selectDogFoodPurchase([product(1016, 90005, 1004, 11, null, 5)], 90005, 2), null);
});
