const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');
const { Reader } = require('protobufjs');
const { getGrowthPlantingNeeds } = require('../dist/services/farm/growth-planting');

test('growth task planting uses verified tasks and the live remaining count', () => {
    assert.deepEqual([...getGrowthPlantingNeeds([
        { id: 100003, is_unlocked: true, total_progress: 6, progress: 4 },
        { id: 100008, is_unlocked: true, total_progress: 8, progress: 0 },
        { id: 100013, is_unlocked: false, total_progress: 6, progress: 0 },
        { id: 100019, is_unlocked: true, total_progress: 7, progress: 7 },
        { id: 999999, is_unlocked: true, total_progress: 1, desc: '种植胡萝卜' },
    ])], [[20003, 2]]);
});

test('automatic planting uses task seed stock, buys the missing quantity, then resumes the normal strategy', async () => {
    const filename = require.resolve('../dist/services/farm/planting');
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const calls = [];
    const stock = new Map([[20003, 1]]);
    const user = { level: 20, gold: 10000 };
    const goods = [
        { id: 41, item_id: 20003, unlocked: true, price: 1, conds: [{ type: 1, param: 2 }] },
        { id: 42, item_id: 20001, unlocked: true, price: 1, conds: [{ type: 1, param: 3 }] },
    ];
    const api = {
        getShopInfo: async () => ({ goods_list: goods }),
        buyGoods: async (id, count) => {
            calls.push(['buy', id, count]);
            const seed = goods.find(good => good.id === id).item_id;
            stock.set(seed, (stock.get(seed) ?? 0) + count);
            return { get_items: [{ id: seed, count }] };
        },
        decodeChangedLands: (_, land) => ({ land }),
    };
    const overrides = {
        './api': api,
        '../task': { getCurrentGrowthPlantingNeeds: async () => new Map([[20003, 2]]) },
        '../warehouse': { getBagSeeds: async () => [...stock].map(([seedId, count]) => ({ seedId, count, plantSize: 1 })) },
        '../../models/store': {
            getAutomation: () => ({ farm_growth_task_planting: true, fertilizer: 'none' }),
            getPlantingStrategy: () => 'level', getPreferredSeed: () => 0, getBagSeedPriority: () => [],
            getBagSeedMultiLandReservationEnabled: () => false, getBagSeedLandTypes: () => ({}),
        },
        '../../utils/network': {
            getUserState: () => user,
            sendMsgAsync: async (_service, _method, body) => {
                const reader = Reader.create(body);
                reader.uint32(); reader.uint32(); reader.uint32();
                const seedId = Number(reader.int64());
                reader.uint32(); reader.uint32();
                const id = Number(reader.int64());
                assert.ok(stock.get(seedId) > 0);
                stock.set(seedId, stock.get(seedId) - 1);
                calls.push(['plant', seedId, id]);
                return { body: [{ id, unlocked: true, plant: { id: seedId } }] };
            },
        },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, require: name => overrides[name] ?? localRequire(name),
    }, { filename });
    const result = await module.exports.autoPlantEmptyLands([], [1, 2, 3], {
        automatic: true, propagateErrors: true, pacing: { lastPlantAt: null, delaySeconds: 0 },
    });
    assert.deepEqual([...result.plantedLands], [1, 2, 3]);
    assert.deepEqual(calls, [
        ['plant', 20003, 1], ['buy', 41, 1], ['plant', 20003, 2], ['buy', 42, 1], ['plant', 20001, 3],
    ]);
});
