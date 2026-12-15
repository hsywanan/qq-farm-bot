import type { AutomationConfig } from '../types/config';

const { getAutomation } = require('../models/store');
const { getPetInfo, useDogFood, DOG_FOOD_DURATIONS } = require('./pets');
const { log, logWarn } = require('../utils/utils');

const DAY = 86400;
const FEED_BATCH_LIMIT = 10;
const BUY_CHECK_INTERVAL_MS = 15 * 60 * 1000;
let nextFoodPurchaseCheck = 0;
interface FoodStock { id: number; count: number }

export function selectPetFood(keepDays: number, remaining: number, maxDuration: number, foods: FoodStock[]) {
    const missing = keepDays * DAY - remaining;
    if (missing <= 0) return null;
    const available = new Map(foods.map(food => [food.id, food.count]));
    const daysLeft = Math.floor(remaining / DAY);
    const choices = [90004, ...(daysLeft <= 7 ? [90005] : []), ...(daysLeft <= 5 ? [90006] : [])];
    for (const itemId of choices) {
        const duration = DOG_FOOD_DURATIONS.get(itemId);
        const fits = Math.floor((maxDuration - remaining) / duration);
        const count = Math.min(available.get(itemId) || 0, fits, Math.ceil(missing / duration), FEED_BATCH_LIMIT);
        if (count > 0) return { itemId, count };
    }
    return null;
}

interface DogFoodOffer {
    id: number;
    rewards: Array<{ id: number; count: number }>;
    price: { id: number; count: number; balance: number | null };
    purchasable: boolean;
    limit: { remaining: number | null } | null;
}

export function selectDogFoodPurchase(goods: DogFoodOffer[], itemId: number, requested: number) {
    const offers = goods.filter(offer => offer.purchasable && offer.rewards.length === 1
        && offer.rewards[0].id === itemId && offer.rewards[0].count === 1
        && offer.price.id === 1004 && Number.isSafeInteger(offer.price.count) && offer.price.count > 0
        && offer.price.balance !== null && Number.isSafeInteger(offer.price.balance))
        .sort((a, b) => a.price.count - b.price.count);
    for (const offer of offers) {
        const count = Math.min(requested, offer.limit?.remaining ?? requested,
            Math.floor(offer.price.balance! / offer.price.count));
        if (count > 0) return { offer, count };
    }
    return null;
}

async function checkAndBuyDogFood(config: AutomationConfig, foods: FoodStock[], isCurrent: () => boolean) {
    const itemId = config.pet_buy_food_item_id;
    const countInBag = foods.find(food => food.id === itemId)?.count ?? 0;
    if (countInBag >= config.pet_buy_food_min_count) return { bought: false, message: '狗粮库存充足' };
    if (Date.now() < nextFoodPurchaseCheck) return { bought: false, message: '狗粮购买检查间隔未到' };
    const canPurchase = () => {
        const current = getAutomation() as AutomationConfig;
        return isCurrent() && current.pet_auto_buy_food && current.pet_buy_food_item_id === itemId
            && current.pet_buy_food_count === config.pet_buy_food_count
            && current.pet_buy_food_min_count === config.pet_buy_food_min_count;
    };
    if (!canPurchase()) return { bought: false, message: '购买设置或账号状态已变化' };
    nextFoodPurchaseCheck = Date.now() + BUY_CHECK_INTERVAL_MS;
    try {
        const { getMallCatalog, purchaseMallProduct } = require('./commerce');
        const catalog = await getMallCatalog(1, 0);
        const plan = selectDogFoodPurchase(catalog.goods, itemId, config.pet_buy_food_count);
        if (!plan) return { bought: false, message: '无符合条件的狗粮，或钻石余额不足' };
        if (!canPurchase()) return { bought: false, message: '购买设置或账号状态已变化' };
        const { offer, count } = plan;
        const result = await purchaseMallProduct(offer.id, count, 1, {
            id: offer.price.id, count: offer.price.count, rewards: offer.rewards,
        }, canPurchase);
        if (!result.purchase?.rewards?.some((item: FoodStock) => item.id === itemId && item.count === count)) {
            throw new Error('购买结果未确认，请查看背包');
        }
        const message = `自动购买 ${DOG_FOOD_DURATIONS.get(itemId) / DAY} 天狗粮 ×${count}，花费 ${offer.price.count * count} 钻石`;
        log('宠物', message, { module: 'dog', event: '购买狗粮', result: 'ok', itemId, count });
        return { bought: true, message };
    } catch (error: any) {
        const message = `自动购买狗粮未完成：${error.message}`;
        logWarn('宠物', message, { module: 'dog', event: '购买狗粮', result: 'error', itemId });
        return { bought: false, message };
    }
}

export async function runPetAutoFeed(isCurrent: () => boolean = () => true): Promise<{ fed: boolean; bought?: boolean; message: string }> {
    const config = getAutomation() as AutomationConfig;
    if (!config.pet_auto_feed && !config.pet_auto_buy_food) return { fed: false, message: '请先开启自动喂食或自动购买狗粮' };
    if (!isCurrent()) return { fed: false, message: '账号状态已变化' };
    let snapshot = await getPetInfo();
    const purchase = config.pet_auto_buy_food ? await checkAndBuyDogFood(config, snapshot.foods, isCurrent) : null;
    const report = (fed: boolean, message = '') => ({
        fed, bought: purchase?.bought ?? false,
        message: [purchase?.message, message].filter(Boolean).join('。'),
    });
    if (!config.pet_auto_feed || !isCurrent()) return report(false);
    if (purchase?.bought) {
        try { snapshot = await getPetInfo(); }
        catch { return report(false, '背包刷新失败，请稍后查看'); }
    }
    const { protectDuration, maxProtectDuration, foods } = snapshot;
    const plan = selectPetFood(config.pet_feed_keep_days, protectDuration, maxProtectDuration, foods);
    if (!plan) {
        const message = protectDuration >= config.pet_feed_keep_days * DAY ? '守护时长已达到目标'
            : foods.some((food: FoodStock) => food.count > 0) ? '当前没有符合补粮条件的狗粮' : '背包里没有狗粮';
        return report(false, message);
    }

    const canFeed = () => {
        const current = getAutomation() as AutomationConfig;
        return isCurrent() && current.pet_auto_feed && current.pet_feed_keep_days === config.pet_feed_keep_days;
    };
    const result = canFeed() && await useDogFood(plan.itemId, plan.count, 0, canFeed);
    if (!result) return report(false, '喂食设置或账号状态已变化');
    const message = `自动喂食：补充 ${DOG_FOOD_DURATIONS.get(plan.itemId) / DAY} 天狗粮 ×${plan.count}`;
    log('宠物', message, { module: 'dog', event: '自动喂食', result: 'ok', ...plan });
    return report(true, message);
}
