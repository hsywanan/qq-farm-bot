const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { createTravelService } = require('../dist/services/activity-center/travel');
async function setup(diamonds = 360) {
    const root = await new protobuf.Root().load([path.join(__dirname, '../src/proto/activitypb.proto'), path.join(__dirname, '../src/proto/travelpb.proto')], { keepCase: true });
    const fundType = root.lookupType('gamepb.activitypb.ActivityBodyGrowthFund');
    const captured = fundType.decode(Buffer.from(fs.readFileSync(path.join(__dirname, 'fixtures/travel-fund.hex'), 'utf8').trim(), 'hex'));
    const types = Object.fromEntries(['ActivityListRequest', 'ActivityListReply', 'ActivityOperateReply'].map(name => [name, root.lookupType('gamepb.activitypb.' + name)]));
    types.TravelGrowthFundOperateRequest = root.lookupType('gamepb.travelpb.GrowthFundOperateRequest');
    let unlocked = false;
    const calls = [];
    const service = createTravelService({
        types,
        sendMsgAsync: async (name, method, body) => {
            calls.push({ name, method, body });
            if (method === 'Operate') {
                unlocked = true;
                return { body: types.ActivityOperateReply.encode({}).finish(), meta: {} };
            }
            return { body: types.ActivityListReply.encode({ activities: [{ activity: { activity_id: '2026122501', name: '川蜀纪行' }, growth_fund: { ...captured, unlocked } }] }).finish(), meta: {} };
        },
        getBag: async () => ({ items: [{ id: 1004, count: diamonds }] }), getBagItems: bag => bag.items,
        getServerTimeSec: () => 0, getActivityWindows: async () => [],
        int64String: value => String(value ?? 0), int64Number: value => Number(value || 0),
        itemDto: item => ({ id: String(item.id), count: String(item.count), name: String(item.id) }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: operation => operation(),
    });
    return { service, calls };
}
test('captured 40-tier pass decodes free and premium rewards independently', async () => {
    const { service } = await setup();
    const pass = await service.getTravelPass();
    assert.equal(pass.tiers.length, 40);
    assert.equal(pass.level, 1);
    assert.deepEqual(pass.costs.map(item => [item.id, item.count]), [['1004', '360']]);
    assert.equal(pass.tiers[0].freeClaimed, true);
    assert.equal(pass.tiers[0].freeRewards[0].id, '206012');
    assert.equal(pass.tiers[0].premiumRewards[0].id, '209002');
    assert.equal(pass.tiers[1].conditions[0].target, 1000);
    assert.deepEqual(pass.tiers[39].freeRewards.map(item => item.id), ['201013', '202012']);
    assert.deepEqual(pass.tiers[39].premiumRewards.map(item => item.id), ['610312', '1002']);
    assert.deepEqual(pass.claimable, [], 'already claimed free reward and locked premium are not claimable');
});
test('unlock rejects a changed confirmed price without issuing a purchase', async () => {
    const { service, calls } = await setup();
    await assert.rejects(service.unlockTravelPass(undefined, [{ id: '1004', count: '1' }]), { code: 'TRAVEL_PRICE_CHANGED' });
    assert.equal(calls.some(call => call.method === 'Operate'), false);
});
test('unlock uses selector 75 and verifies fresh server state before reporting success', async () => {
    const { service, calls } = await setup();
    assert.equal((await service.unlockTravelPass(undefined, [{ id: '1004', count: '360' }])).unlocked, true);
    const operate = calls.find(call => call.method === 'Operate');
    const root = await new protobuf.Root().load(path.join(__dirname, '../src/proto/travelpb.proto'), { keepCase: true });
    const input = root.lookupType('gamepb.travelpb.GrowthFundOperateRequest').decode(operate.body);
    assert.equal(Number(input.operate_type), 75);
    assert.equal(calls.at(-1).method, 'List');
});

test('insufficient balance disables advance unlock and never sends an operation', async () => {
    const { service, calls } = await setup(0);
    assert.equal((await service.getTravelPass()).canUnlock, false);
    await assert.rejects(service.unlockTravelPass(undefined, [{ id: '1004', count: '360' }]), { code: 'TRAVEL_INSUFFICIENT_FUNDS' });
    assert.equal(calls.some(call => call.method === 'Operate'), false);
});
