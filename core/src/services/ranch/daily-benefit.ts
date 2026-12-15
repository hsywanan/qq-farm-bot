export {};

const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
const GOODS_ID = '2001';
const BENEFIT_NAMES = new Set(['每日福利', '每日商城福利', '看广告领福利', '看广告领取福利', '观看广告领取福利']);
let cached: any = null;
const dateKey = () => require('./daily-share').getState().dateKey;

async function read(): Promise<any> {
    async function giftsInSlot(slotType: number) {
        const reply = await rpc('canShop', { slot_type: slotType, is_manual_open: true, global_scene_id: 2 });
        return reply.goods_list.filter((entry: any) => quantity(entry.goods_id) === GOODS_ID
            || (BENEFIT_NAMES.has(String(entry.name || '').trim())
                && /^[1-9]\d*$/.test(quantity(entry.goods_id)) && (entry.is_free === true || entry.ad_only === true)));
    }
    const today = dateKey();
    const first = await giftsInSlot(6);
    const other = await giftsInSlot(7);
    const candidates: any[] = [...first, ...other];
    const good = candidates.find(entry => !entry.ad_only && quantity(entry.goods_id) === GOODS_ID)
        || candidates.find(entry => !entry.ad_only);
    const ads = candidates.filter(entry => entry.ad_only === true);
    const purchased = (entry: any) => entry?.purchase_limit?.limit_type === 1
        && BigInt(quantity(entry.purchase_limit.limit_count)) > 0n
        && BigInt(quantity(entry.purchase_limit.bought_count)) >= BigInt(quantity(entry.purchase_limit.limit_count));
    const ad = ads.find(entry => entry.is_available === true && !entry.is_owned && !purchased(entry))
        || ads.find(purchased) || ads[0];
    const adBenefit = ad ? {
        dateKey: today, checkedAt: Date.now(), claimed: purchased(ad),
        available: ad.is_available === true && !ad.is_owned && !purchased(ad),
    } : null;
    const goodsId = quantity(good?.goods_id);
    const limit = good?.purchase_limit;
    const claimed = !!limit && limit.limit_type === 1 && quantity(limit.limit_count) === '1' && BigInt(quantity(limit.bought_count)) >= 1n;
    const available = !!good && good.is_free === true && BigInt(quantity(good.price?.count)) === 0n
        && limit?.limit_type === 1 && quantity(limit.limit_count) === '1'
        && good.is_available && !good.is_owned && !good.ad_only && !good.share?.share_only && good.reward_items.length > 0;
    cached = { dateKey: today, goodsId, claimed, adBenefit, available: available && !claimed, hasGift: !!good, rewards: (good?.reward_items || []).map(itemDto) };
    return cached;
}

async function claim(canSubmit: () => boolean = () => true): Promise<any> {
    return inScene(() => reservations.forCurrentAccount().withLock(async () => {
        const state = await read();
        if (!canSubmit() || state.dateKey !== dateKey()) return { deferred: true };
        if (state.claimed || !state.available) return { skipped: true, claimed: state.claimed, adBenefit: state.adBenefit, hasGift: state.hasGift, rewards: [] };
        return reservations.forCurrentAccount().spend({ target: `ranch:dailyBenefit:${state.dateKey}`, label: '领取牧场每日福利', costs: [], balances: [] }, async () => {
            const reply = await rpc('buyCan', { goods_id: state.goodsId, count: 1 }, true);
            if (!reply.success || quantity(reply.goods_id) !== state.goodsId || signature(reply.reward_items) !== signature(state.rewards)
                || (reply.purchase_limit && (reply.purchase_limit.limit_type !== 1 || quantity(reply.purchase_limit.bought_count) !== '1'))) {
                throw error('RANCH_RESULT_UNKNOWN', '每日福利领取回包未能确认，请刷新核对，勿重复提交');
            }
            cached = { ...state, claimed: true, available: false };
            return { skipped: false, claimed: true, adBenefit: state.adBenefit, hasGift: true, rewards: reply.reward_items.map(itemDto) };
        });
    }));
}

function getCachedState(): any {
    return cached?.dateKey === dateKey() ? cached : null;
}

module.exports = { read, claim, getCachedState };
