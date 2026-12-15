export {};

const protobuf = require('protobufjs');
const { sendMsgAsync } = require('../utils/network');

async function redeemGiftCode(rawCode: unknown): Promise<{ message: string }> {
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!code || code.length > 64) throw new Error('请输入 1 至 64 个字符的口令码');

    // RedeemGiftCode 的请求体只有第 1 个字符串字段。奖励字段尚无已核实样本。
    const request = protobuf.Writer.create().uint32(10).string(code).finish();
    try {
        await sendMsgAsync('gamepb.giftcode.GiftCodeService', 'RedeemGiftCode', request, 12000);
    } catch (error: any) {
        if (Number(error?.code) === 1048002) throw new Error('礼包码无效或不存在');
        if (error?.name === 'GatewayError') throw error;
        throw new Error('未收到兑换结果，请先到游戏内核对');
    }
    return { message: '游戏已确认兑换，请在游戏内查看奖励' };
}

module.exports = { redeemGiftCode };
