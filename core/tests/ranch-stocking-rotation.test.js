const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { RANCH_ANIMAL_OPTIONS, normalizeRanchSetting } = require('../dist/config/ranch-automation');
const { openStockingRotation, selectRotatingAnimal } = require('../dist/services/ranch/stocking-rotation');

test('rotation normalizes ordered animal selections by housing', () => {
    const coop = RANCH_ANIMAL_OPTIONS.filter(animal => animal.kind === '窝').map(animal => animal.value);
    const shed = RANCH_ANIMAL_OPTIONS.find(animal => animal.kind === '棚').value;
    assert.equal(normalizeRanchSetting('ranch_bag_fallback', 'rotation'), 'rotation');
    assert.deepEqual(normalizeRanchSetting('ranch_coop_rotation', [coop[1], coop[0], coop[1]]), [coop[1], coop[0]]);
    assert.throws(() => normalizeRanchSetting('ranch_coop_rotation', [shed]), { code: 'INVALID_CONFIG' });
});

test('rotation advances only on confirmation and persists independent cursors per housing and account identity', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ranch-rotation-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cursor = openStockingRotation('account-1:original', dir);
    const order = [10, 20, 30];
    const select = (state, housing, goods = [10, 20, 30]) => selectRotatingAnimal(order, state.last(housing), goods, id => id);
    assert.equal(select(cursor, 'coop'), 10);
    assert.equal(select(cursor, 'coop'), 10);
    cursor.confirm('coop', 10);
    assert.equal(select(cursor, 'coop', [10, 30]), 30);
    assert.equal(select(cursor, 'coop'), 20);
    cursor.confirm('coop', 30);
    cursor.confirm('shed', 20);
    const restored = openStockingRotation('account-1:original', dir);
    assert.equal(select(restored, 'coop'), 10);
    assert.equal(select(restored, 'shed'), 30);
    assert.equal(select(restored, 'shed', []), undefined);
    assert.equal(openStockingRotation('account-1:replacement', dir).last('shed'), undefined);
});

test('failed cursor writes keep the last saved position and allow a retry', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ranch-rotation-write-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cursor = openStockingRotation('fixture-account', dir);
    cursor.confirm('coop', 10);
    cursor.confirm('shed', 30);
    const folder = path.join(dir, 'ranch-rotation');
    const moved = path.join(dir, 'saved-rotation');
    fs.renameSync(folder, moved);
    fs.writeFileSync(folder, 'parent path unavailable');

    assert.throws(() => cursor.confirm('coop', 20));
    assert.equal(cursor.last('coop'), 10);
    assert.equal(cursor.last('shed'), 30);

    fs.unlinkSync(folder);
    fs.renameSync(moved, folder);
    cursor.confirm('coop', 20);
    const restored = openStockingRotation('fixture-account', dir);
    assert.equal(restored.last('coop'), 20);
    assert.equal(restored.last('shed'), 30);
});
