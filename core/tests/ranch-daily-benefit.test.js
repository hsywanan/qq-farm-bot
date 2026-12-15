const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function load(name, dependencies, DateOverride = Date) {
    const filename = path.resolve(__dirname, '../dist/services/ranch', name + '.js');
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, Date: DateOverride,
        require: id => {
            if (!Object.hasOwn(dependencies, id)) throw new Error('Unexpected dependency: ' + id);
            return dependencies[id];
        },
    }, { filename });
    return module.exports;
}

const good = {
    goods_id: '2001', is_free: true, is_available: true, price: { count: '0' },
    purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '0' },
    reward_items: [{ id: 80021, count: '1' }],
};

function catalogHarness(goodsBySlot, purchase = {}) {
    const writes = [];
    const service = load('daily-benefit', {
        './transport': {
            inScene: work => work(),
            rpc: async (method, payload, writing) => {
                if (method === 'canShop') return { goods_list: goodsBySlot[payload.slot_type] || [] };
                assert.equal(method, 'buyCan');
                assert.equal(writing, true);
                writes.push(payload.goods_id);
                return { success: true, goods_id: payload.goods_id, reward_items: good.reward_items, ...purchase };
            },
        },
        './model': {
            quantity: value => String(value ?? 0), itemDto: item => item,
            signature: items => JSON.stringify(items),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': { forCurrentAccount: () => ({ withLock: fn => fn(), spend: (_plan, fn) => fn() }) },
        './daily-share': { getState: () => ({ dateKey: '2026-12-11' }) },
    });
    return { service, writes };
}

test('识别另一商城分栏中的每日福利，允许无次数字段的明确领取回执', async () => {
    const { service, writes } = catalogHarness({ 7: [good] });
    assert.equal((await service.claim()).claimed, true);
    assert.equal(service.getCachedState().claimed, true);
    assert.deepEqual(writes, ['2001']);
});

test('仅在明确标为每日福利和免费时接受新商品编号', async () => {
    const renamedId = { ...good, goods_id: '2030', name: '每日福利', price: undefined };
    const { service, writes } = catalogHarness({ 6: [{ ...renamedId, goods_id: '2029', name: '其他赠品' }, renamedId] });
    assert.equal((await service.claim()).claimed, true);
    assert.deepEqual(writes, ['2030']);
});

test('广告福利只报告领取条件，普通福利仍可从另一分栏自动领取', async () => {
    const ad = { ...good, goods_id: '2060', name: '看广告领福利', ad_only: true };
    const onlyAd = catalogHarness({ 6: [ad] });
    const skipped = await onlyAd.service.claim();
    assert.equal(skipped.adBenefit.available, true);
    assert.equal(skipped.claimed, false);
    assert.deepEqual(onlyAd.writes, []);
    const both = catalogHarness({ 6: [ad], 7: [good] });
    const bothResult = await both.service.claim();
    assert.equal(bothResult.claimed, true);
    assert.equal(bothResult.adBenefit.available, true);
    assert.deepEqual(both.writes, ['2001']);

    const claimedAd = catalogHarness({ 6: [{ ...ad, is_available: false,
        purchase_limit: { ...ad.purchase_limit, bought_count: '1' } }] });
    const refreshed = await claimedAd.service.read();
    assert.equal(refreshed.adBenefit.claimed, true);
    assert.equal(refreshed.adBenefit.available, false);
    assert.deepEqual(claimedAd.writes, []);
});

test('已有领取记录、售价大于零和领取开关关闭时，均不提交购买', async () => {
    const claimed = catalogHarness({ 6: [{ ...good, purchase_limit: { ...good.purchase_limit, bought_count: '1' } }] });
    assert.equal((await claimed.service.claim()).claimed, true);
    assert.deepEqual(claimed.writes, []);
    const paid = catalogHarness({ 6: [{ ...good, price: { count: '1' } }] });
    assert.equal((await paid.service.claim()).claimed, false);
    assert.deepEqual(paid.writes, []);
    const disabled = catalogHarness({ 6: [good] });
    assert.equal((await disabled.service.claim(() => false)).deferred, true);
    assert.deepEqual(disabled.writes, []);
});

test('暂不可领时保留当天复查，确认领取后记入流水，跨天重新检查', async () => {
    let now = Date.parse('2026-12-11T23:45:00+08:00');
    class TestDate extends Date { static now() { return now; } }
    const receipts = [];
    const logs = [];
    const messages = [];
    let outcome = { skipped: true, claimed: false };
    const routine = load('daily', {
        './transport': { isUnlocked: () => true },
        './actions': {},
        './daily-share': { getState: () => ({ dateKey: new Date(now + 28_800_000).toISOString().slice(0, 10) }) },
        './daily-benefit': { claim: async () => outcome, getCachedState: () => null },
        '../friend/gid-manager': { postToMaster: payload => messages.push(payload) },
        '../account-ledger': { recordAccountReceipt: (...args) => receipts.push(args) },
        '../../utils/utils': { getServerTimeSec: () => now / 1000, log: (...args) => logs.push(args) },
        '../../models/store': {},
        '../../config/ranch-automation': {},
    }, TestDate);
    assert.equal(routine.getNextDailyResetAt(now), Date.parse('2026-12-12T00:00:00+08:00'));
    await routine.claimBenefit();
    assert.equal(routine.getBenefitRoutineState().doneToday, false);
    assert.equal(routine.getBenefitRoutineState().nextCheckAt, now + 600_000);
    assert.equal(routine.getOverview(false).gifts[0].doneToday, false);
    assert.equal(logs.length, 1);
    now += 600_000;
    outcome = { skipped: false, claimed: true, rewards: good.reward_items };
    await routine.claimBenefit();
    assert.equal(routine.getBenefitRoutineState().doneToday, true);
    assert.equal(receipts[0][1], good.reward_items);
    now += 600_000;
    assert.equal(routine.getBenefitRoutineState().doneToday, false);
    outcome = { skipped: true, claimed: true, hasGift: true, adBenefit: { available: true, dateKey: '2026-12-12' } };
    await routine.claimBenefit();
    assert.equal(routine.getBenefitRoutineState().doneToday, false);
    assert.equal(messages[0].type, 'ranch_ad_benefit_notice');
    outcome.adBenefit = { available: false, claimed: true, dateKey: '2026-12-12' };
    await routine.claimBenefit();
    assert.equal(routine.getBenefitRoutineState().doneToday, true);
    assert.equal(messages.length, 1);
});
