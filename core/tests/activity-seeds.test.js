const assert = require('node:assert/strict');
const test = require('node:test');
const { createActivitySeedGuard } = require('../dist/services/farm/activity-seeds');
const { getPlantBySeedId, getPlantGrowTime } = require('../dist/config/gameConfig');

test('retaining activity seeds does not block ordinary seeds', () => {
    const guard = createActivitySeedGuard({ farm_keep_activity_seeds: true }, [], () => 100, () => 1);
    assert.equal(guard(20307), '保留活动种子');
    assert.equal(guard(20001), null);
    assert.equal(createActivitySeedGuard({}, [], () => 100, () => 1)(20307), null);
});

test('Maple seeds use the confirmed activity deadline and natural maturity time', () => {
    let now = 100;
    const grow = seedId => getPlantGrowTime(getPlantBySeedId(seedId)?.id);
    assert.equal(grow(20307), 12 * 3600);
    const windows = [
        { id: '2026111707', beginTime: 1, endTime: now + grow(20307) + 1000 },
        { id: '2026111708', beginTime: 1, endTime: now + grow(20307) + 1 },
    ];
    const config = { farm_activity_seed_deadline: true };
    const guard = createActivitySeedGuard(config, windows, () => now, grow);
    assert.equal(guard(20307), null);
    now++;
    assert.equal(guard(20307), '预计活动结束前无法成熟');
    assert.equal(createActivitySeedGuard(config, windows, () => now, () => NaN)(20307), '作物成熟时间未确认');
    assert.equal(createActivitySeedGuard(config, [], () => now, grow)(20307), '活动未开放或截止时间未确认');
});
