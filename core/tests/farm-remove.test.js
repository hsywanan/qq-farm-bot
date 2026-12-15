const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { getLivingPlantRemovalRemaining } = require('../dist/services/farm/api');

function fixture(remaining, { failOn, confirm = true } = {}) {
    const lands = [1, 2, 3].map(id => ({ id, unlocked: true, plant: { id: 500 } }));
    const calls = [];
    const limits = () => remaining === null ? [] : [{ id: 10019, day_times_lt: 10, day_times: 10 - remaining }];
    const dependencies = {
        './api': {
            getAllLands: async () => ({ lands, operation_limits: limits() }),
            getLivingPlantRemovalRemaining,
            async removePlant(ids) {
                const [id] = ids;
                calls.push(id);
                if (id === failOn) throw new Error('今日操作次数已用完');
                if (confirm) delete lands[id - 1].plant;
                if (id !== 3 && remaining !== null) remaining--;
                return { operation_limits: limits() };
            },
        },
        './land-analysis': { analyzeLands: () => ({ growing: [1, 2], harvestable: [], dead: [3] }) },
        '../../utils/network': { getUserState: () => ({ gid: 1 }) },
        '../../utils/utils': { toNum: n => Number(n) || 0, log() {} },
    };
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(require.resolve('../dist/services/farm/remove'), 'utf8'), {
        module, exports: module.exports, require: name => dependencies[name],
    });
    return { remove: module.exports.removeSelectedFarmPlants, calls };
}

test('known daily quota rejects an excessive selection before sending any removal', async () => {
    const h = fixture(1);
    await assert.rejects(h.remove([1, 2]), /剩余 1 次/);
    assert.deepEqual(h.calls, []);
    const result = await h.remove([3, 1, 1]);
    assert.deepEqual([...result.removed], [3, 1]);
    assert.deepEqual(h.calls, [3, 1]);
});

test('an unavailable quota defers to the game server and stops on rejection', async () => {
    const h = fixture(null, { failOn: 2 });
    const result = await h.remove([1, 2, 3]);
    assert.deepEqual([...result.removed], [1]);
    assert.deepEqual(h.calls, [1, 2]);
    assert.match(result.message, /次数已用完/);
});

test('unconfirmed removal stops before touching another plot', async () => {
    const h = fixture(null, { confirm: false });
    const result = await h.remove([1, 2]);
    assert.equal(result.hadWork, false);
    assert.match(result.message, /未确认土地 #1/);
    assert.deepEqual(h.calls, [1]);
});
