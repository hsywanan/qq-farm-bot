const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inspectCandidate } = require('../../tools/check-game-config.cjs');
const base = path.resolve(__dirname, '../src/gameConfig');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-config-review-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (name, data) => {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data));
    };
    return { dir, write };
}

test('all ten committed configuration tables pass without differences', () => {
    const reports = inspectCandidate(base);
    assert.equal(reports.length, 10);
    assert.ok(reports.every(report => !report.added.length && !report.removed.length && !report.changed.length && !report.orderChanged));
});

test('candidate overlay reports changed fields, added and removed IDs and reordered rows', t => {
    const { dir, write } = fixture(t);
    const goods = JSON.parse(fs.readFileSync(path.join(base, 'Goods.json'), 'utf8'));
    const removed = goods.pop();
    const changed = goods[0];
    changed.price_count++;
    const added = { ...goods[1], id: 999999 };
    goods.reverse();
    goods.push(added);
    write('allconfig/Goods.json', goods);
    const [report] = inspectCandidate(dir);
    assert.equal(report.source, 'allconfig/Goods.json');
    assert.deepEqual(report.added, [String(added.id)]);
    assert.deepEqual(report.removed, [String(removed.id)]);
    assert.deepEqual(report.changed, [{ id: String(changed.id), fields: ['price_count'] }]);
    assert.equal(report.orderChanged, true);
    assert.equal(inspectCandidate(base).find(row => row.table === 'Goods').changed.length, 0);
});

test('candidate conflicts, duplicate compound keys and broken item references fail validation', t => {
    const { dir, write } = fixture(t);
    const goods = JSON.parse(fs.readFileSync(path.join(base, 'Goods.json'), 'utf8'));
    write('Goods.json', [{ ...goods[0], item_id: 999999999 }, ...goods.slice(1)]);
    assert.throws(() => inspectCandidate(dir), /Goods.*引用了不存在的数据/);
    write('allconfig/Goods.json', goods);
    assert.throws(() => inspectCandidate(dir), /内容不同/);
    write('Goods.json', goods);
    const needs = JSON.parse(fs.readFileSync(path.join(base, 'LandLevelNeed.json'), 'utf8'));
    write('allconfig/LandLevelNeed.json', [...needs, needs[0]]);
    assert.throws(() => inspectCandidate(dir), /LandLevelNeed 主键重复/);
    write('allconfig/LandLevelNeed.json', [{ ...needs[0], items_need: '1001:0;' }, ...needs.slice(1)]);
    assert.throws(() => inspectCandidate(dir), /升级费用格式无效/);
});

test('goods validation rejects malformed prices, rewards, limits and paid entries without a currency', t => {
    const { dir, write } = fixture(t);
    const goods = JSON.parse(fs.readFileSync(path.join(base, 'Goods.json'), 'utf8'));
    const [first, ...rest] = goods;
    const candidate = changes => write('Goods.json', [{ ...first, ...changes }, ...rest]);
    for (const [field, value] of Object.entries({ item_count: 0, price_count: null, discount_price: -1, limit_count: 1.5, one_buy_count: -1, price_id: 0 })) {
        candidate({ [field]: value });
        assert.throws(() => inspectCandidate(dir), new RegExp('Goods.*' + field));
    }
    candidate({ price_id: 0, price_count: 0, discount_price: null });
    assert.equal(inspectCandidate(dir)[0].table, 'Goods');
});
