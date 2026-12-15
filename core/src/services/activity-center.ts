/** 活动中心公共 DTO、快照编排与分活动服务聚合。 */

import type Long from 'long';
import { recordAccountReceipt } from './account-ledger';
import type { MapleRewardKind } from './activity-center-state';
import shareRewardInstances from '../activity-data/share-reward-instances.json';
import pendingContent from '../activity-data/pending-content.json';

const LongModule = require('long');
const { sendMsgAsync, GatewayError, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById, getEffectiveSellInfo, getMutantEffectsByIds } = require('../config/gameConfig');
const { getServerTimeSec, getSystemDateKey, log } = require('../utils/utils');
const { getBag, getBagItems, isItemLocked } = require('./warehouse');
const { getActivityWindows, getSellConditionContext } = require('./activity-windows');
const { buildActivityGameplayBindings, resolveActivityGameplays, isPetTravelActivity } = require('./activity-gameplay-registry');
const { reportActivityShare } = require('./share');
const weatherActivityService = require('./weather-activity');
const { createStellarActivityService } = require('./activity-center/stellar');
const { createCharityActivityService } = require('./activity-center/charity');
const { createQixiActivityService } = require('./activity-center/qixi');
const { createQingMeiActivityService } = require('./activity-center/qingmei');
const { createPetDiaryService } = require('./activity-center/pet-diary');
const {
    createEmptyCharityRedFlowerState,
    loadCharityRedFlowerState,
    mergeCharityRedFlowerStates,
    mergeConstellationStates,
    persistCharityRedFlowerState,
    loadMapleReward,
    persistMapleReward,
    stateRecordKey,
    loadConstellationState,
    persistConstellationState,
    stateFromDynamicNodes,
    stateWithNoClaimableDay,
} = require('./activity-center-state');

const MAX_SIGNED_INT64 = 9223372036854775807n;

type Int64Like = Long | number | string | null | undefined;
type SettledEntry = PromiseSettledResult<any>;

class ActivityBusinessError extends Error {
    code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'ActivityBusinessError';
        this.code = code;
    }
}

function businessError(code: string, message: string): ActivityBusinessError {
    return new ActivityBusinessError(code, message);
}

function positiveDecimal(value: unknown, code: string, fieldName: string): string {
    let normalized = '';
    if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
        normalized = value;
    } else if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
        normalized = String(value);
    }
    if (!normalized || normalized.length > 19 || BigInt(normalized) > MAX_SIGNED_INT64) {
        throw businessError(code, `${fieldName} 必须是 int64 范围内的正十进制整数`);
    }
    return normalized;
}

let mutationTail: Promise<void> = Promise.resolve();
let pendingSnapshotRequest: Promise<any> | null = null;

function int64String(value: Int64Like): string {
    if (value == null) return '0';
    if (LongModule.isLong(value)) return (value as Long).toString();
    if (typeof value === 'string') return /^-?\d+$/.test(value) ? value : '0';
    return Number.isSafeInteger(value) ? String(value) : '0';
}

function int64Number(value: Int64Like): number {
    const parsed = Number(int64String(value));
    return Number.isSafeInteger(parsed) ? parsed : 0;
}

function compareInt64(left: Int64Like, right: Int64Like): number {
    const leftValue = BigInt(int64String(left));
    const rightValue = BigInt(int64String(right));
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function bytesToText(value: Uint8Array | Buffer | string | null | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') return value;
    const buffer = Buffer.from(value);
    const utf8 = buffer.toString('utf8');
    if (!utf8.includes('�')) return utf8;
    try {
        return new TextDecoder('gb18030').decode(buffer);
    } catch {
        return utf8;
    }
}

function plainText(value: unknown): string {
    return String(value || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .trim();
}

function findStrings(value: unknown, output: string[]): void {
    if (typeof value === 'string') {
        const text = plainText(value);
        if (text) output.push(text);
        return;
    }
    if (Array.isArray(value)) {
        value.forEach(entry => findStrings(entry, output));
        return;
    }
    if (value && typeof value === 'object') {
        Object.values(value as Record<string, unknown>).forEach(entry => findStrings(entry, output));
    }
}

function textContent(value: Uint8Array | Buffer | string | null | undefined): { title: string; paragraphs: string[] } {
    const text = bytesToText(value).trim();
    if (!text) return { title: '', paragraphs: [] };
    try {
        const parsed = JSON.parse(text);
        const tips = parsed && typeof parsed === 'object' ? parsed.tips : null;
        const rawParagraphs = tips && Array.isArray(tips.txt) ? tips.txt : [];
        const paragraphs = rawParagraphs
            .filter((entry: unknown): entry is string => typeof entry === 'string')
            .map(plainText)
            .filter(Boolean);
        if (paragraphs.length) {
            return { title: typeof tips?.title === 'string' ? plainText(tips.title) : '', paragraphs };
        }
        const allText: string[] = [];
        findStrings(parsed, allText);
        return { title: '', paragraphs: Array.from(new Set(allText)) };
    } catch {
        return { title: '', paragraphs: [plainText(text)].filter(Boolean) };
    }
}

function parseJsonText(value: Uint8Array | Buffer | string | null | undefined): unknown {
    const text = bytesToText(value).trim();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function parseNestedJsonValue(value: unknown, depth = 0): unknown {
    if (depth >= 6) return value;
    if (Array.isArray(value)) return value.map(entry => parseNestedJsonValue(entry, depth + 1));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>)
            .map(([key, entry]) => [key, parseNestedJsonValue(entry, depth + 1)]));
    }
    if (typeof value !== 'string') return value;

    const text = value.trim();
    if (!text) return value;
    try {
        return parseNestedJsonValue(JSON.parse(text), depth + 1);
    } catch {
        // 抓包中的 activity.extra 会在 JSON 属性内再次嵌套 Base64 JSON。
    }

    let encoded = text;
    for (let nesting = 0; nesting < 3; nesting += 1) {
        if (encoded.length < 4 || encoded.length % 4 === 1 || !/^[A-Z0-9+/]+={0,2}$/i.test(encoded)) break;
        const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=');
        const decoded = Buffer.from(padded, 'base64').toString('utf8').trim();
        if (!decoded || decoded.includes('�')) break;
        try {
            return parseNestedJsonValue(JSON.parse(decoded), depth + 1);
        } catch {
            encoded = decoded;
        }
    }
    return value;
}

function parseActivityExtra(value: Uint8Array | Buffer | string | null | undefined): unknown {
    const parsed = parseJsonText(value);
    return parseNestedJsonValue(parsed);
}

function itemDto(item: any) {
    const rawId = item?.item_id ?? item?.itemId ?? item?.id;
    const id = int64String(rawId);
    const numericId = int64Number(rawId);
    const metadata = numericId > 0 ? getItemById(numericId) : undefined;
    return {
        id,
        count: int64String(item?.count),
        name: metadata?.name || bytesToText(item?.name),
        image: numericId > 0 ? getItemImageById(numericId) : '',
        rarity: Number(metadata?.rarity) || 0,
    };
}

function activityDto(activity: any) {
    return {
        id: int64String(activity?.activity_id),
        typeCode: int64String(activity?.type),
        name: bytesToText(activity?.name),
        startTime: int64String(activity?.begin_time),
        endTime: int64String(activity?.end_time),
        extra: parseActivityExtra(activity?.extra),
    };
}

function activityWindowIsActive(activity: any, serverTime = getServerTimeSec()): boolean {
    const beginTime = int64Number(activity?.begin_time ?? activity?.beginTime);
    const endTime = int64Number(activity?.end_time ?? activity?.endTime);
    return (beginTime <= 0 || serverTime >= beginTime) && (endTime <= 0 || serverTime <= endTime);
}

const {
    querySeason,
    querySolarTerms,
    normalizeSeason,
    normalizeSolarTerms,
    queryShopFromSeason,
    buildActions,
    constellationFromSeasonReply,
    getCurrentSeasonEvent,
    getCurrentStarSandShop,
    getCurrentSolarTerms,
    getCurrentStellarActivity,
    claimBattlePassRewards,
    exchangeStarSandGoods,
    lightConstellation,
    claimSolarTerm,
} = createStellarActivityService({
    types,
    sendMsgAsync,
    GatewayError,
    getBag,
    getServerTimeSec,
    mergeConstellationStates,
    stateRecordKey,
    loadConstellationState,
    persistConstellationState,
    stateFromDynamicNodes,
    stateWithNoClaimableDay,
    int64String,
    int64Number,
    compareInt64,
    bytesToText,
    textContent,
    parseJsonText,
    activityDto,
    itemDto,
    businessError,
    positiveDecimal,
    readBagBalances,
    settleRequest,
    settledValue,
    settledError,
    serializeMutation,
    getActivityCenterSnapshot,
});

const {
    getCurrentCharityRedFlowerActivity,
    claimCharityRedFlowerSeeds,
    donateCharityRedFlowerLove,
    claimCharityRedFlowerDailyGift,
    claimCharityRedFlowerProgressReward,
    charityRedFlowerDto,
    reconcileCharityProgressState,
} = createCharityActivityService({
    types,
    sendMsgAsync,
    GatewayError,
    getServerTimeSec,
    getSystemDateKey,
    createEmptyCharityRedFlowerState,
    loadCharityRedFlowerState,
    mergeCharityRedFlowerStates,
    persistCharityRedFlowerState,
    int64String,
    int64Number,
    compareInt64,
    bytesToText,
    itemDto,
    textContent,
    businessError,
    positiveDecimal,
    activityWindowIsActive,
    serializeMutation,
});

const {
    getCurrentQixiActivity,
    claimQixiBridgeRewards,
    giftQixiSachet,
} = createQixiActivityService({
    types,
    sendMsgAsync,
    getBag,
    getSellConditionContext,
    getItemById,
    getEffectiveSellInfo,
    getServerTimeSec,
    int64String,
    int64Number,
    bytesToText,
    itemDto,
    textContent,
    businessError,
    positiveDecimal,
    activityWindowIsActive,
    readBagBalances,
    serializeMutation,
    getActivityCenterSnapshot,
});

const {
    getCurrentQingMeiActivity,
    claimQingMeiDailySeed,
    startQingMeiBrew,
    continueQingMeiBrew,
    settleQingMeiBrew,
} = createQingMeiActivityService({
    types,
    sendMsgAsync,
    GatewayError,
    getBag,
    getBagItems,
    getMutantEffectsByIds,
    getActivityWindows,
    getSystemDateKey,
    reportActivityShare,
    int64String,
    int64Number,
    bytesToText,
    itemDto,
    textContent,
    businessError,
    positiveDecimal,
    activityWindowIsActive,
    serializeMutation,
    getActivityCenterSnapshot,
});

function readBagBalances(bagReply: any, currencyIds: string[]): Map<string, string> {
    const requestedIds = new Set(currencyIds);
    const balances = new Map<string, bigint>(currencyIds.map(id => [id, 0n]));
    for (const item of getBagItems(bagReply)) {
        const id = int64String(item?.id ?? item?.item_id);
        if (!requestedIds.has(id)) continue;
        const count = BigInt(int64String(item?.count));
        balances.set(id, (balances.get(id) || 0n) + (count > 0n ? count : 0n));
    }
    return new Map(Array.from(balances, ([id, count]) => [id, count.toString()]));
}

function settledValue(entry: SettledEntry): any | null {
    return entry.status === 'fulfilled' ? entry.value : null;
}

function settledError(entry: SettledEntry): string | null {
    if (entry.status === 'fulfilled') return null;
    return String(entry.reason?.message || entry.reason || '未知错误');
}

async function settleRequest(operation: () => Promise<any>): Promise<SettledEntry> {
    try {
        return { status: 'fulfilled', value: await operation() };
    } catch (reason) {
        return { status: 'rejected', reason };
    }
}

function buildActivityDirectory(windows: any[], season: any, shop: any, solarTerms: any, constellation: any, qixi: any = null, weather: any = null, qingMei: any = null, charity: any = null) {
    const gameplayBindings = buildActivityGameplayBindings({ season, shop, solarTerms, constellation, qixi, weather, qingMei, charity });
    const groups: any[] = [];
    for (const window of windows) {
        const id = String(window?.id || '').trim();
        if (!id || isPetTravelActivity(window)) continue;
        const shareInstance = shareRewardInstances.find(entry => entry.activityId === id);
        const placeholder = pendingContent.activities.find(entry => entry.activityIds.includes(id));
        const name = shareInstance?.title || String(window?.name || '').trim() || placeholder?.name || `活动 ${id}`;
        const startTime = Number(window?.beginTime) || 0;
        const endTime = Number(window?.endTime) || 0;
        const group = groups.find((entry: any) => (
            (!shareInstance || entry.id === id)
            && (!shareRewardInstances.some(instance => entry.activityIds.includes(instance.activityId)) || entry.id === id)
            && entry.name === name
            && (entry.endTime <= 0 || startTime <= 0 || entry.endTime >= startTime)
            && (endTime <= 0 || entry.startTime <= 0 || endTime >= entry.startTime)
        ));
        if (group) {
            group.activityIds.push(id);
            group.startTime = group.startTime > 0 && startTime > 0 ? Math.min(group.startTime, startTime) : Math.max(group.startTime, startTime);
            group.endTime = Math.max(group.endTime, endTime);
            if (!group.id.endsWith('00') && id.endsWith('00')) group.id = id;
            continue;
        }
        groups.push({
            id,
            name,
            startTime,
            endTime,
            activityIds: [id],
        });
    }
    return groups.map(group => ({
        ...group,
        instanceId: shareRewardInstances.find(entry => group.activityIds.includes(entry.activityId))?.activityId || null,
        name: group.activityIds.some((id: string) => ['2026090100', '2026090101', '2026090102', '2026090103'].includes(id)) ? '萌宠成长日记' : group.name,
        ...resolveActivityGameplays(group.activityIds, gameplayBindings),
    }));
}

async function buildActivityCenterSnapshot(shopOverride: any = null) {
    // 星座 type=21 是写操作，读取快照只能使用赛季发现信息和最近一次写操作回包。
    // Gateway calls are intentionally serial. The game connection can stop
    // responding when activity metadata and bag reads are sent as one burst.
    const seasonResult = await settleRequest(querySeason);
    const solarResult = await settleRequest(querySolarTerms);
    const activityListResult = await settleRequest(getActivityWindows);
    const qixiResult = await settleRequest(getCurrentQixiActivity);
    const qingMeiResult = await settleRequest(getCurrentQingMeiActivity);
    const charityResult = await settleRequest(getCurrentCharityRedFlowerActivity);
    const weatherResult = await settleRequest(weatherActivityService.getCurrentWeatherActivity);
    const rawSeason = settledValue(seasonResult);
    const season = rawSeason ? normalizeSeason(rawSeason) : null;
    const solarTerms = solarResult.status === 'fulfilled' ? normalizeSolarTerms(solarResult.value) : null;
    const qixi = settledValue(qixiResult);
    const qingMei = settledValue(qingMeiResult);
    const charity = settledValue(charityResult);
    const weather = settledValue(weatherResult);

    let shopResult: SettledEntry;
    if (shopOverride) {
        shopResult = { status: 'fulfilled', value: shopOverride };
    } else if (rawSeason) {
        shopResult = await settleRequest(() => queryShopFromSeason(rawSeason));
    } else {
        shopResult = { status: 'rejected', reason: new Error('赛季查询失败，无法发现活动商店 ID') };
    }
    const shop = settledValue(shopResult);
    const constellation = rawSeason ? constellationFromSeasonReply(rawSeason) : null;
    const actions = {
        ...buildActions(season, solarTerms, constellation, shop),
        qixiBridge: qixi?.actions?.bridge || { enabled: false, available: false, availabilityKnown: false },
        qixiGift: qixi?.actions?.gift || { enabled: false, available: false, availabilityKnown: false },
        qixiDew: qixi?.actions?.dew || { enabled: false, available: false, availabilityKnown: false },
        charityClaimSeeds: charity?.actions?.claimSeeds || { enabled: false, available: false, availabilityKnown: false },
        charityDonateLove: charity?.actions?.donateLove || { enabled: false, available: false, availabilityKnown: false },
        charityClaimDailyGift: charity?.actions?.claimDailyGift || { enabled: false, available: false, availabilityKnown: false },
        weatherResearch: weather?.actions?.advanceResearch || weather?.actions?.research || { enabled: false, available: false, availabilityKnown: false },
    };
    const activityWindows = settledValue(activityListResult) || [];
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(activityWindows, season, shop, solarTerms, constellation, qixi, weather, qingMei, charity),
        season,
        constellation,
        shop,
        solarTerms,
        qixi,
        qingMei,
        charity,
        weather,
        capabilities: {
            claimPass: actions.claimPass.supported,
            lightConstellation: actions.lightConstellation.supported,
            claimSolar: actions.claimSolar.supported,
            exchange: actions.exchange.supported,
            qixiBridge: !!qixi,
            qixiGift: !!qixi,
            qixiDew: !!qixi,
            qingMei: !!qingMei,
            charity: !!charity,
            charityClaimSeeds: !!charity,
            charityDonateLove: !!charity,
            charityClaimDailyGift: !!charity,
            weatherResearch: !!weather,
        },
        actions,
        errors: {
            season: settledError(seasonResult),
            shop: settledError(shopResult),
            solarTerms: settledError(solarResult),
            qixi: settledError(qixiResult),
            qingMei: settledError(qingMeiResult),
            charity: settledError(charityResult),
            weather: settledError(weatherResult),
            activities: settledError(activityListResult),
        },
    };
}

function getActivityCenterSnapshot(shopOverride: any = null) {
    if (shopOverride) return buildActivityCenterSnapshot(shopOverride);
    if (pendingSnapshotRequest) return pendingSnapshotRequest;

    const request = buildActivityCenterSnapshot();
    pendingSnapshotRequest = request;
    request.then(() => {
        if (pendingSnapshotRequest === request) pendingSnapshotRequest = null;
    }, () => {
        if (pendingSnapshotRequest === request) pendingSnapshotRequest = null;
    });
    return request;
}

async function getRanchActivityDirectorySnapshot() {
    const body = types.ActivityListRequest.encode({ game_scene_id: 2 }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', body);
    const reply = types.ActivityListReply.decode(response.body);
    // all_activities 是两边共用的时间目录；牧场只展示场景 2 实际下发的活动组。
    const windows = reply.activities.flatMap((group: any) => [group, ...group.children]).map((entry: any) => ({
        id: String(entry.activity.activity_id), name: entry.activity.name,
        beginTime: int64Number(entry.activity.begin_time), endTime: int64Number(entry.activity.end_time),
    }));
    return { serverTime: getServerTimeSec(), activities: buildActivityDirectory(windows, null, null, null, null) };
}

async function getActivityDirectorySnapshot() {
    const activityWindows = await getActivityWindows();
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(activityWindows, null, null, null, null, null, null, null)
            .filter((entry: any) => !isPetTravelActivity(entry)),
    };
}

const petDiaryService = createPetDiaryService({
    types, sendMsgAsync, getBag, getBagItems, getServerTimeSec, itemDto,
    int64String, int64Number, textContent, businessError, positiveDecimal,
    serializeMutation, getCurrentSolarTerms,
});

const MAPLE_GROUP_ID = '2026111707';
const MAPLE_MARKET_ID = '2026111708';
const MAPLE_MARKET_CATALOG = 97;
const MAPLE_MUTATIONS = new Set([91, 93, 96, 98, 99]);
const mapleRewards: Partial<Record<MapleRewardKind, { day: string; count: number }>> = {};

function readMapleReward(kind: MapleRewardKind, day: string): number | null {
    const cached = mapleRewards[kind];
    return cached?.day === day ? cached.count : loadMapleReward(kind, day);
}

function recordMapleReward(kind: MapleRewardKind, day: string, reward: { itemId: number; count: number }) {
    if (reward.itemId !== 20307) return;
    mapleRewards[kind] = { day, count: reward.count };
    try {
        persistMapleReward(kind, day, reward.count);
    } catch {
        // The server grant is already confirmed. Keep the receipt for this worker.
    }
}

async function getMapleMarketCatalog() {
    const request = types.MapleMarketCatalogRequest.encode({
        activity_id: MAPLE_MARKET_ID,
        operate_type: MAPLE_MARKET_CATALOG,
        catalog: {},
    }).finish();
    const { body } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', request);
    const reply = types.MapleMarketCatalogReply.decode(body);
    if (int64String(reply.activity_id) !== MAPLE_MARKET_ID
        || int64Number(reply.operate_type) !== MAPLE_MARKET_CATALOG
        || !reply.catalog) {
        throw businessError('MAPLE_MARKET_CATALOG_UNAVAILABLE', '游戏未返回兑换目录');
    }

    const goods = reply.catalog.goods.flatMap((item: any) => {
        const index = int64Number(item.index);
        const price = int64Number(item.price);
        const limit = int64Number(item.limit);
        const redeemed = int64Number(item.redeemed);
        return index > 0 && price > 0 && limit > 0 && redeemed >= 0 && redeemed <= limit
            && [index, price, limit, redeemed].every(Number.isSafeInteger)
            ? [{ index, price, limit, redeemed, remaining: limit - redeemed }]
            : [];
    });
    return { goods, coinBalance: int64String(reply.catalog.coin_balance) };
}

async function getMapleMarketChild() {
    const request = types.GetGroupRequest.encode({ group_id: MAPLE_GROUP_ID }).finish();
    const { body } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', request);
    const { group } = types.GetGroupReply.decode(body);
    const child = int64String(group?.activity?.activity_id) === MAPLE_GROUP_ID
        ? group.children?.find((entry: any) => int64String(entry?.activity?.activity_id) === MAPLE_MARKET_ID)
        : null;
    if (!child) throw businessError('MAPLE_MARKET_UNAVAILABLE', '游戏未返回红薯小铺详情');
    return child;
}

async function getMapleMarketOverview() {
    const child = await getMapleMarketChild();
    const marketOpen = await getActivityWindows().then(mapleMarketWindowOpen).catch(() => null);
    let rules = null;
    try {
        const tips = JSON.parse(bytesToText(child.activity.extra))?.tips;
        const paragraphs = Array.isArray(tips?.txt)
            ? tips.txt.filter((line: unknown): line is string => typeof line === 'string').map(plainText).filter(Boolean)
            : [];
        if (paragraphs.length) {
            rules = { title: (typeof tips.title === 'string' && plainText(tips.title)) || '活动说明', paragraphs };
        }
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }

    const market = child.maple_market;
    const dailyStatus = market?.daily_status;
    const seedsClaimed = dailyStatus ? dailyStatus.seeds_claimed === true : null;
    const sharedToday = dailyStatus ? dailyStatus.shared === true : null;
    const base = int64Number(market?.initial_price);
    let initialPrice = base > 0 ? base : null;
    let shareBonus: number | null = sharedToday === false ? 0 : null;
    if (market && Object.hasOwn(market, 'share_bonus')) {
        const value = Number(int64String(market.share_bonus));
        shareBonus = Number.isSafeInteger(value) && value >= 0 ? value : null;
    }
    // The official currency tooltip matches the full GetGroup account state.
    const rawBalance = int64String(market?.activity_coin_balance);
    const balanceKnown = initialPrice !== null || (market && Object.hasOwn(market, 'activity_coin_balance'));
    const coinBalance = balanceKnown && /^\d+$/.test(rawBalance) ? rawBalance : null;
    const settledQuantity = int64String(market?.settled_quantity);
    const settlementCoins = int64String(market?.settlement_coins);
    const settlement = market && Object.hasOwn(market, 'settled_quantity')
        && Object.hasOwn(market, 'settlement_coins')
        && /^[1-9]\d*$/.test(settledQuantity) && /^\d+$/.test(settlementCoins)
        ? { quantity: settledQuantity, coins: settlementCoins }
        : null;
    const catalog = market ? await getMapleMarketCatalog().catch(() => null) : null;
    let remainingPurchaseQuota: string | null = null;
    const ownShop = int64String(getUserState().gid);
    if (market && /^[1-9]\d*$/.test(ownShop)) {
        const quote = await sendMapleMarketAction(92, { shop_quote: { shop_gid: ownShop } }).catch(() => null);
        const value = quote?.shop_quote?.quote;
        if (value && Object.hasOwn(value, 'remaining_quota')) {
            const quota = int64String(value.remaining_quota);
            if (/^\d+$/.test(quota)) remainingPurchaseQuota = quota;
        }
        const quotedBase = int64Number(value?.base_price);
        const quotedBonus = int64Number(value?.bonus_price);
        if (quotedBase > 0 && quotedBonus >= 0
            && (initialPrice === null || initialPrice === quotedBase)) {
            initialPrice ??= quotedBase;
            if (Object.hasOwn(value, 'bonus_price')) shareBonus ??= quotedBonus;
        }
    }
    const sum = initialPrice === null || shareBonus === null ? null : initialPrice + shareBonus;
    const currentPrice = sum !== null && Number.isSafeInteger(sum) ? sum : null;
    const sweetPotatoBalance = market && /^[1-9]\d*$/.test(ownShop)
        ? await getMaplePotatoBalance().catch(() => null) : null;
    const day = getSystemDateKey();
    const claimedSeedCount = seedsClaimed ? readMapleReward('claim', day) : null;
    const shareSeedCount = sharedToday ? readMapleReward('share', day) : null;
    return {
        rules, initialPrice, currentPrice, shareBonus, seedsClaimed, sharedToday, marketOpen,
        claimedSeedCount, shareSeedCount, coinBalance, settlement, catalog, remainingPurchaseQuota,
        pendingCommission: market ? int64String(market.pending_commission) : null, sweetPotatoBalance,
    };
}

async function sendMapleMarketAction(operateType: number, payload: object, timeoutMs?: number, canWrite?: () => boolean) {
    if (MAPLE_MUTATIONS.has(operateType)) {
        await assertMapleMarketOpen();
        if (canWrite && !canWrite()) throw businessError('MAPLE_MARKET_UNAVAILABLE', '运行条件已变更，请先刷新');
    }
    const request = types.MapleMarketActionRequest.encode({
        activity_id: MAPLE_MARKET_ID,
        operate_type: operateType,
        ...payload,
    }).finish();
    const { body } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', request, timeoutMs);
    const reply = types.MapleMarketActionReply.decode(body);
    if (int64String(reply.activity_id) !== MAPLE_MARKET_ID || int64Number(reply.operate_type) !== operateType) {
        throw businessError('MAPLE_MARKET_RECEIPT_UNAVAILABLE', '操作回执未确认，请先刷新');
    }
    return reply;
}

function mapleMarketReward(grant: any) {
    const itemId = int64Number(grant?.item_id);
    const count = int64Number(grant?.count);
    if (itemId <= 0 || count <= 0) {
        throw businessError('MAPLE_MARKET_RECEIPT_UNAVAILABLE', '奖励回执未确认，请先刷新');
    }
    return { itemId, count };
}

async function getMapleMarketPurchaseRecords() {
    const reply = await sendMapleMarketAction(95, { purchase_records: {} });
    if (!reply.purchase_records) {
        throw businessError('MAPLE_MARKET_RECORDS_UNAVAILABLE', '游戏未返回收购记录');
    }
    return reply.purchase_records.entries.map((record: any) => ({
        timestamp: int64Number(record.timestamp),
        name: plainText(record.name || ''),
        quantity: int64String(record.count),
        total: int64String(record.total),
        commission: int64String(record.commission),
    }));
}

function claimMapleMarketSeeds() {
    return serializeMutation(async () => {
        const child = await getMapleMarketChild();
        const daily = child.maple_market?.daily_status;
        if (!daily || daily.seeds_claimed) {
            throw businessError('MAPLE_MARKET_SEEDS_UNAVAILABLE', '今日种子已领或领取状态未获取');
        }
        return { reward: await sendMapleSeedClaim() };
    });
}

async function sendMapleSeedClaim(canWrite?: () => boolean) {
    const day = getSystemDateKey();
    const reply = await sendMapleMarketAction(91, { claim_seeds: {} }, undefined, canWrite);
    const reward = mapleMarketReward(reply.seed_reward?.grant);
    recordMapleReward('claim', day, reward);
    recordAccountReceipt('以薯换福领种', [{ id: reward.itemId, count: reward.count }]);
    log('任务', '以薯换福领种回执', { module: 'task', event: '以薯换福领种回执', itemId: reward.itemId, count: reward.count });
    return reward;
}

async function sendMapleShare(canWrite?: () => boolean) {
    const day = getSystemDateKey();
    const reply = await sendMapleMarketAction(98, { share: {} }, undefined, canWrite);
    const grant = reply.share_reward?.grant;
    const itemId = int64Number(grant?.item_id);
    const count = int64Number(grant?.count);
    if (itemId !== 20307 || count <= 0) {
        const daily = (await getMapleMarketChild()).maple_market?.daily_status;
        if (day !== getSystemDateKey() || daily?.shared !== true) {
            throw businessError('MAPLE_MARKET_RECEIPT_UNAVAILABLE', '分享状态未确认，请先刷新');
        }
        log('任务', '以薯换福已确认分享，种子数量待确认', { module: 'task', event: '以薯换福分享待核对' });
        return { reward: null };
    }
    const reward = { itemId, count };
    recordMapleReward('share', day, reward);
    recordAccountReceipt('以薯换福分享', [{ id: reward.itemId, count: reward.count }]);
    log('任务', '以薯换福分享回执', { module: 'task', event: '以薯换福分享回执', itemId: reward.itemId, count: reward.count });
    return { reward };
}

function shareMapleMarketQuote() {
    return serializeMutation(async () => {
        const child = await getMapleMarketChild();
        const daily = child.maple_market?.daily_status;
        if (!daily || daily.shared) {
            throw businessError('MAPLE_MARKET_SHARE_UNAVAILABLE', '今日已分享，或分享状态未获取');
        }
        if (daily.seeds_claimed) return sendMapleShare();

        const day = getSystemDateKey();
        const claimedReward = await sendMapleSeedClaim();
        const latest = (await getMapleMarketChild()).maple_market?.daily_status;
        if (day !== getSystemDateKey() || !latest?.seeds_claimed || latest.shared) {
            throw businessError('MAPLE_MARKET_SHARE_UNAVAILABLE', '已领取种子，请刷新后确认分享状态');
        }
        return { ...(await sendMapleShare()), claimedReward };
    });
}

async function getMaplePotatoBalance(fresh = false): Promise<string> {
    const bag = await getBag({ fresh });
    if (!bag?.item_bag && !Array.isArray(bag?.items)) throw new Error('未获取蜜薯库存');
    return getBagItems(bag).reduce((total: bigint, item: any) => {
        if (int64Number(item.id) !== 1032 || isItemLocked(item)) return total;
        const count = int64String(item.count);
        return /^\d+$/.test(count) ? total + BigInt(count) : total;
    }, 0n).toString();
}

function mapleFriendShopRef(target: unknown) {
    const { gid, shareKey } = (target ?? {}) as { gid?: unknown; shareKey?: unknown };
    if (typeof gid !== 'string' || !/^[1-9]\d{0,18}$/.test(gid) || BigInt(gid) > 9223372036854775807n
        || typeof shareKey !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(shareKey)) {
        throw businessError('MAPLE_MARKET_INVALID_SHOP', '请提供好友 GID 和活动分享标识');
    }
    return { activity_id: MAPLE_MARKET_ID, gid, share_key: shareKey };
}

async function fetchMapleTradeQuote(gid: string, shop?: ReturnType<typeof mapleFriendShopRef>, timeoutMs?: number) {
    const reply = await sendMapleMarketAction(92, { shop_quote: { shop_gid: gid, ...(shop ? { shop } : {}) } }, timeoutMs);
    const response = reply.shop_quote;
    const quote = response?.quote;
    const price = int64Number(quote?.base_price) + int64Number(quote?.bonus_price);
    if (!quote || int64Number(quote.base_price) <= 0 || !Number.isSafeInteger(price)
        || (shop && int64String(quote.shop?.gid) !== gid)) {
        throw businessError('MAPLE_MARKET_OFFER_CHANGED', '游戏未确认该铺子的收购价');
    }
    const remaining = Object.hasOwn(quote, 'remaining_quota') ? int64String(quote.remaining_quota) : null;
    const canSell = response.can_sell !== false || !Object.hasOwn(response, 'can_sell');
    return { gid, name: plainText(quote.shop?.name || gid), price, remaining, canSell };
}

function getMapleFriendShopQuotes(input: unknown) {
    return serializeMutation(async () => {
        if (!Array.isArray(input) || input.length < 1 || input.length > 5) {
            throw businessError('MAPLE_MARKET_INVALID_SHOP', '每次可比较 1 至 5 家好友小铺');
        }
        await assertMapleMarketOpen();
        const shops = [...new Map(input.map(target => {
            const shop = mapleFriendShopRef(target);
            return [shop.gid, shop] as const;
        })).values()];
        const quotes = [];
        const unavailable = [];
        for (const shop of shops) {
            try {
                quotes.push(await fetchMapleTradeQuote(shop.gid, shop, 4000));
            } catch {
                unavailable.push(shop.gid);
            }
        }
        return { quotes: quotes.sort((a, b) => b.price - a.price), unavailable };
    });
}

function mapleMarketWindowOpen(windows: ReadonlyArray<{ id: string; beginTime: number; endTime: number }>): boolean | null {
    const window = windows.find(entry => entry.id === MAPLE_MARKET_ID) || windows.find(entry => entry.id === MAPLE_GROUP_ID);
    if (!window || window.beginTime <= 0 || window.endTime <= window.beginTime) return null;
    const now = getServerTimeSec();
    return window.beginTime <= now && now < window.endTime;
}

async function assertMapleMarketOpen() {
    if (mapleMarketWindowOpen(await getActivityWindows()) !== true) {
        throw businessError('MAPLE_MARKET_UNAVAILABLE', '以薯换福当前未开放');
    }
}

function sellMapleMarketPotatoes(count: unknown, expectedPrice: unknown, target?: unknown) {
    return serializeMutation(async () => {
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1
            || typeof expectedPrice !== 'number' || !Number.isSafeInteger(expectedPrice) || expectedPrice < 1) {
            throw businessError('MAPLE_MARKET_INVALID_SALE', '请输入有效的出售数量并确认收购价');
        }
        const gid = int64String(getUserState().gid);
        if (!/^[1-9]\d*$/.test(gid)) throw businessError('MAPLE_MARKET_INVALID_SALE', '无法确认自己的红薯小铺');
        const shop = target == null ? undefined : mapleFriendShopRef(target);
        const shopGid = shop?.gid ?? gid;
        await assertMapleMarketOpen();

        const balance = await getMaplePotatoBalance(true);
        if (BigInt(count) > BigInt(balance)) {
            throw businessError('MAPLE_MARKET_INSUFFICIENT_POTATOES', '蜜薯库存不足，请刷新');
        }
        const quote = await fetchMapleTradeQuote(shopGid, shop);
        if (quote.price !== expectedPrice || !quote.canSell
            || (shop && (quote.remaining == null || BigInt(quote.remaining) < BigInt(count)))) {
            throw businessError('MAPLE_MARKET_OFFER_CHANGED', '收购价已变动，请刷新后确认');
        }
        const { sale } = await sendMapleMarketAction(93, { sale: { shop_gid: shopGid, count, ...(shop ? { shop } : {}) } });
        const sold = int64String(sale?.count);
        const total = int64String(sale?.total);
        if (sold !== String(count) || !/^[1-9]\d*$/.test(total)
            || BigInt(total) !== BigInt(count) * BigInt(expectedPrice) || int64Number(sale?.price) !== expectedPrice) {
            throw businessError('MAPLE_MARKET_RECEIPT_UNAVAILABLE', '成交回执与报价不符，请先核对库存与余额');
        }
        const coinBalance = Object.hasOwn(sale, 'balance') ? int64String(sale.balance) : null;
        recordAccountReceipt('以薯换福出售', [{ id: 1033, count: total }], [{ id: 1032, count: sold }]);
        log('仓库', '以薯换福出售回执', { module: 'warehouse', event: '以薯换福出售回执', count, total, coinBalance });
        return { sold, total, coinBalance };
    });
}

async function sendMapleCommissionClaim(canWrite?: () => boolean) {
    const reply = await sendMapleMarketAction(99, { claim_commission: {} }, undefined, canWrite);
    const amount = int64String(reply.commission?.amount);
    if (!/^[1-9]\d*$/.test(amount)) {
        throw businessError('MAPLE_MARKET_RECEIPT_UNAVAILABLE', '未确认提成领取结果，请刷新活动');
    }
    const coinBalance = Object.hasOwn(reply.commission, 'balance') ? int64String(reply.commission.balance) : null;
    recordAccountReceipt('以薯换福领取提成', [{ id: 1033, count: amount }]);
    log('任务', '以薯换福提成回执', { module: 'task', event: '以薯换福提成回执', amount, coinBalance });
    return { amount, coinBalance };
}

function claimMapleMarketCommission() {
    return serializeMutation(async () => {
        const market = (await getMapleMarketChild()).maple_market;
        if (!/^[1-9]\d*$/.test(int64String(market?.pending_commission))) {
            throw businessError('MAPLE_MARKET_COMMISSION_UNAVAILABLE', '当前没有可领取的收购提成');
        }
        return sendMapleCommissionClaim();
    });
}

function runMapleMarketAutoShare(
    canRun: () => boolean,
    options: { share: boolean; claimSeeds: boolean; claimCommission: boolean } = { share: true, claimSeeds: false, claimCommission: false },
    report: (reason: string, confirmed?: boolean) => void = () => {},
): Promise<boolean> {
    return serializeMutation(async () => {
        const defer = (reason: string) => {
            report(reason);
            return false;
        };
        if (!canRun()) return defer('账号状态或自动设置已变更');
        const windows = await getActivityWindows();
        const isOpen = () => mapleMarketWindowOpen(windows) === true;
        if (!isOpen()) return defer('活动未开放');
        if (!canRun()) return defer('账号状态或自动设置已变更');
        const day = getSystemDateKey();
        let market = (await getMapleMarketChild()).maple_market;
        const canContinue = () => canRun() && isOpen() && day === getSystemDateKey();
        if (!canContinue()) return defer('运行条件已变更，等待下一轮核对');
        if (!market) return defer('游戏未返回小铺状态');
        if ((options.share || options.claimSeeds) && market.daily_status && !market.daily_status.seeds_claimed) {
            await sendMapleSeedClaim(canContinue);
            if (!canContinue()) return defer('领种后运行条件已变更，等待下一轮核对');
            market = (await getMapleMarketChild()).maple_market;
        }
        if (!canContinue()) return defer('运行条件已变更，等待下一轮核对');
        if (!market) return defer('游戏未返回小铺状态');
        const daily = market.daily_status;
        let shared = daily?.shared === true;
        if (options.share && daily?.seeds_claimed && !shared) {
            await sendMapleShare(canContinue);
            shared = true;
        }
        if (options.claimCommission && canContinue()) {
            if (/^[1-9]\d*$/.test(int64String(market.pending_commission))) {
                await sendMapleCommissionClaim(canContinue);
                report('收购分红已领取', true);
            } else {
                report('暂无待领分红');
            }
        }
        if (options.share && !shared) return defer('等待游戏确认今日领种状态');
        if (!options.share && options.claimSeeds && daily?.seeds_claimed !== true) {
            return defer('等待游戏确认今日领种状态');
        }
        if (options.share || options.claimSeeds) {
            report(options.share ? '今日分享已确认' : '今日种子已领取', true);
            return true;
        }
        return false;
    });
}

function exchangeMapleMarketGoods(index: unknown, expectedPrice: unknown, expectedRemaining: unknown, count: unknown = 1) {
    return serializeMutation(async () => {
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
            throw businessError('INVALID_EXCHANGE_COUNT', '兑换数量必须为正整数');
        }
        const catalog = await getMapleMarketCatalog();
        const item = catalog.goods.find((goods: { index: number }) => goods.index === index);
        if (!item || item.remaining <= 0 || item.price !== expectedPrice || item.remaining !== expectedRemaining) {
            throw businessError('MAPLE_MARKET_OFFER_CHANGED', '商品价格或余量已变动，请刷新后确认');
        }
        if (count > item.remaining) {
            throw businessError('MAPLE_MARKET_EXCHANGE_LIMIT', '兑换数量超过剩余可兑次数');
        }
        if (BigInt(catalog.coinBalance) < BigInt(item.price) * BigInt(count)) {
            throw businessError('MAPLE_MARKET_BALANCE_LOW', '福气币余额不足');
        }
        const reply = await sendMapleMarketAction(96, { exchange: { index: item.index, count } });
        const exchange = reply.exchange;
        const reward = mapleMarketReward(exchange?.grant);
        const rawBalance = Object.hasOwn(exchange, 'coin_balance') ? int64String(exchange.coin_balance) : null;
        const coinBalance = rawBalance != null && /^\d+$/.test(rawBalance) ? rawBalance : null;
        const cost = BigInt(item.price) * BigInt(count);
        const confirmedCost = coinBalance !== null && BigInt(catalog.coinBalance) - BigInt(coinBalance) === cost;
        recordAccountReceipt('以薯换福兑换', [{ id: reward.itemId, count: reward.count }], confirmedCost ? [{ id: 1033, count: cost }] : []);
        log('仓库', '以薯换福兑换回执', {
            module: 'warehouse', event: '以薯换福兑换回执', goodsIndex: item.index, itemId: reward.itemId, count: reward.count, coinBalance,
        });
        return { reward, rewardName: getItemById(reward.itemId)?.name || '', coinBalance };
    });
}

function serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = mutationTail.then(operation, operation);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
}


const travelService = require('./activity-center/travel').createTravelService({
    types, sendMsgAsync, getBag, getBagItems, getServerTimeSec, getActivityWindows,
    int64String, int64Number, itemDto, businessError, serializeMutation,
});

module.exports = {
    ...travelService,
    getPetDiary: petDiaryService.getPetDiary,
    operatePetDiary: petDiaryService.operatePetDiary,
    getPetDiaryRecords: petDiaryService.getPetDiaryRecords,
    getPetDiaryFriend: petDiaryService.getPetDiaryFriend,
    charityRedFlowerDto,
    reconcileCharityProgressState,
    buildActivityDirectory,
    getActivityDirectorySnapshot,
    getMapleMarketOverview,
    getMapleMarketPurchaseRecords,
    claimMapleMarketSeeds,
    claimMapleMarketCommission,
    sellMapleMarketPotatoes,
    getMapleFriendShopQuotes,
    shareMapleMarketQuote,
    runMapleMarketAutoShare,
    exchangeMapleMarketGoods,
    getRanchActivityDirectorySnapshot,
    getActivityCenterSnapshot,
    getCurrentSeasonEvent,
    getCurrentStellarActivity,
    getCurrentStarSandShop,
    getCurrentSolarTerms,
    getCurrentQixiActivity,
    getCurrentCharityRedFlowerActivity,
    getCurrentWeatherActivity: weatherActivityService.getCurrentWeatherActivity,
    getWeatherFriends: weatherActivityService.getWeatherFriends,
    buyWeatherBottle: weatherActivityService.exchangeWeatherCollectorBottle,
    collectWeatherBottle: weatherActivityService.useWeatherCollectorBottle,
    lightWeatherResearch: weatherActivityService.advanceWeatherResearch,
    summonWeatherRain: weatherActivityService.useWeatherSummonBottle,
    exchangeWeatherCollectorBottle: weatherActivityService.exchangeWeatherCollectorBottle,
    scanWeatherFriends: weatherActivityService.scanWeatherFriends,
    useWeatherCollectorBottle: weatherActivityService.useWeatherCollectorBottle,
    useWeatherSummonBottle: weatherActivityService.useWeatherSummonBottle,
    useWeatherFrogBottle: weatherActivityService.useWeatherFrogBottle,
    useWeatherCloudBottle: weatherActivityService.useWeatherCloudBottle,
    advanceWeatherResearch: weatherActivityService.advanceWeatherResearch,
    claimBattlePassRewards,
    exchangeStarSandGoods,
    lightConstellation,
    claimSolarTerm,
    getCurrentQingMeiActivity,
    claimQingMeiDailySeed,
    startQingMeiBrew,
    continueQingMeiBrew,
    settleQingMeiBrew,
    claimQixiBridgeRewards,
    giftQixiSachet,
    claimCharityRedFlowerSeeds,
    donateCharityRedFlowerLove,
    claimCharityRedFlowerDailyGift,
    claimCharityRedFlowerProgressReward,
};
