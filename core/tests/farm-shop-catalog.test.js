const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

function load({ brokenShop = 0 } = {}) {
    const filepath = require.resolve('../dist/services/commerce');
    const localRequire = createRequire(filepath);
    const listings = new Map([
        [2, [{ id: 15, item_id: 20002, item_count: 1, price: 2, unlocked: true }]],
        [3, [{ id: 13, item_id: 90002, item_count: 1, price: 500, limit_count: 1, unlocked: true }]],
        [4, [{ id: 2130, item_id: 2130, item_count: 1, price: 6, unlocked: true }]],
    ]);
    const currency = new Map([[2, 1001], [3, 1001], [4, 1005]]);
    const reads = [];
    const orders = [];
    let bagReads = 0;
    const overrides = {
        '../config/gameConfig': {
            getItemById: id => ({ name: String(id) }),
            getItemImageById: () => '',
            getShopGoodsById: id => {
                for (const [shopId, goods] of listings) {
                    const item = goods.find(entry => entry.id === id);
                    if (item) return { shop_id: shopId, item_id: item.item_id, price_id: currency.get(shopId), one_buy_count: 99 };
                }
            },
        },
        '../utils/utils': { toNum: value => Number(value) || 0, getServerTimeSec: () => 12345 },
        '../utils/network': { getUserState: () => ({ level: 55, gold: 23000 }) },
        './mall': {},
        './mystery-shop': {},
        './farm/api': {
            getShopInfo: async id => {
                reads.push(id);
                if (id === brokenShop) throw new Error('temporary shop error');
                return { goods_list: listings.get(id) };
            },
            buyGoods: async (id, count, price) => {
                orders.push({ id, count, price });
                return { get_items: [{ id: 90002, count }], cost_items: [{ id: 1001, count: count * price }] };
            },
        },
        './warehouse': {
            getBag: async () => {
                bagReads++;
                return [{ id: 1001, count: 23000 }, { id: 1005, count: 7 }];
            },
            getBagItems: items => items,
            isItemLocked: () => false,
        },
    };
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(filepath, 'utf8'), {
        exports: module.exports, module, process: { env: {} },
        require: name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name),
    });
    return { service: module.exports, reads, orders, get bagReads() { return bagReads; } };
}

test('combined shops retain source categories, load balances once and surface a partial outage', async () => {
    const h = load({ brokenShop: 4 });
    const catalog = await h.service.getFarmShops();
    assert.deepEqual(h.reads, [2, 3, 4]);
    assert.equal(h.bagReads, 1);
    assert.deepEqual(Array.from(catalog.goods, goods => [goods.type, goods.id]), [[2, 15], [3, 13]]);
    assert.deepEqual(Array.from(catalog.unavailableShops), ['道具']);
    assert.equal(catalog.goods[1].price.balance, 23000);
});

test('buying a pet revalidates against its own shop and confirms cost and reward', async () => {
    const h = load();
    const expected = { price: { id: 1001, count: 500 }, rewards: [{ id: 90002, count: 1 }] };
    await assert.rejects(h.service.purchaseFarmShopProduct(2, 13, 1, expected), { code: 'GOODS_UNAVAILABLE' });
    await assert.rejects(h.service.purchaseFarmShopProduct(3, 13, 2, expected), { code: 'PURCHASE_LIMIT_EXCEEDED' });
    const result = await h.service.purchaseFarmShopProduct(3, 13, 1, expected);
    assert.deepEqual(h.orders, [{ id: 13, count: 1, price: 500 }]);
    assert.equal(result.purchase.rewards[0].id, 90002);
    assert.deepEqual(Array.from(result.catalog.goods, goods => goods.type), [2, 3, 4]);
});
