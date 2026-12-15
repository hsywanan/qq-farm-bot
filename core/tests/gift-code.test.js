const assert = require('node:assert/strict');
const test = require('node:test');
const protobuf = require('protobufjs');
const network = require('../dist/utils/network');

test('gift-code redemption encodes one validated code and separates rejected and unknown outcomes', async t => {
    const requests = [];
    let failure;
    t.mock.method(network, 'sendMsgAsync', async (service, method, bytes) => {
        assert.equal(service, 'gamepb.giftcode.GiftCodeService');
        assert.equal(method, 'RedeemGiftCode');
        const reader = protobuf.Reader.create(bytes);
        assert.equal(reader.uint32(), 10);
        requests.push(reader.string());
        assert.equal(reader.pos, reader.len);
        if (failure) throw failure;
        return { body: Buffer.alloc(0) };
    });
    const { redeemGiftCode } = require('../dist/services/gift-code');
    await assert.rejects(redeemGiftCode('  '), /1 至 64/);
    assert.equal(requests.length, 0);
    assert.match((await redeemGiftCode('  GiftCode  ')).message, /已确认/);
    assert.deepEqual(requests, ['GiftCode']);
    failure = Object.assign(new Error('invalid'), { name: 'GatewayError', code: 1048002 });
    await assert.rejects(redeemGiftCode('bad'), /礼包码无效/);
    failure = new Error('timeout');
    await assert.rejects(redeemGiftCode('pending'), /未收到兑换结果/);
    assert.deepEqual(requests, ['GiftCode', 'bad', 'pending']);
});
