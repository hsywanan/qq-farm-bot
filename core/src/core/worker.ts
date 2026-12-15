export {};
/**
 * 子进程 Worker - 负责运行单个账号的挂机逻辑
 */
const { parentPort, workerData } = require('node:worker_threads');

const { CONFIG, updateRuntimeConfig } = require('../config/config');
const { getLevelExpProgress, loadConfigs } = require('../config/gameConfig');
const { getAutomation, getPreferredSeed, getConfigSnapshot, applyConfigSnapshot } = require('../models/store');
const { checkAndClaimEmails, configureEmailClaim, getEmailDailyState } = require('../services/email');
const { checkFarm, startFarmCheckLoop, stopFarmCheckLoop, refreshFarmCheckLoop, releasePetGuard, getLandsDetail, getAvailableSeeds, purchaseSeed, runFarmOperation, runFertilizerByConfig, fertilizeOwnLand } = require('../services/farm');
const { checkFriends, startFriendCheckLoop, stopFriendCheckLoop, refreshFriendCheckLoop, getFriendsList, getFriendsListCacheOnly, isFriendsListPartial, getFriendLandsDetail, doFriendOperation, deleteFriend } = require('../services/friend');
const { getInteractRecords } = require('../services/interact');
const { processInviteCodes } = require('../services/invite');
const { autoBuyFertilizer, checkAndBuyFertilizerBoth, buyFreeGifts, getFreeGiftDailyState } = require('../services/mall');
const { performDailyMonthCardGift, getMonthCardDailyState } = require('../services/monthcard');
const { performDailyVipGift, getVipDailyState } = require('../services/qqvip');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranchAutomation = require('../services/ranch/automation');
const { isRanchMarketEnabled, RANCH_MARKET_SWITCH_BY_CURRENCY } = require('../config/ranch-automation');
const { createScheduler, getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { checkDailyShareStatus, getShareDailyState } = require('../services/share');
const { refreshActivityWindows } = require('../services/activity-windows');
const { resetSessionGains, recordOperation, initStatsWithPersistence, saveStats } = require('../services/stats');
const { initStatusBar, setStatusPlatform, statusData } = require('../services/status');
const { setRecordGoldExpHook } = require('../services/status');
const { cleanupTaskSystem, checkAndClaimTasks, getTaskClaimDailyState, getTaskDailyStateLikeApp, getGrowthTaskStateLikeApp } = require('../services/task');
const {
    sellAllFruits,
    getBag,
    getBagItems,
    openFertilizerGiftPacksSilently,
    openCharitySettlementGiftPacksSilently,
} = require('../services/warehouse');
const { checkAndClaimDogSkillGifts } = require('../services/dog-skill-gifts');
const { isGatewayHealthyForBusiness, isGatewayIdleForLowPriority, isGatewayYieldError, nextBusinessBackoffMs } = require('../utils/low-priority-gate');
const { connect, cleanup, configureHostedSession, activateHostedSession, detachHostedSession, getWs, getUserState, networkEvents, getGatewayLoad } = require('../utils/network');
const { loadProto } = require('../utils/proto');
const { runWithRequestClass } = require('../utils/request-context');
const { configureAccountLedger } = require('../services/account-ledger');
const { setLogHook, log, logWarn, toNum, getSystemDateKey, formatSystemDateTime24 } = require('../utils/utils');

// Extend CONFIG with the unified friend-task interval used by this worker.
interface WorkerRuntimeConfig {
    friendCheckIntervalMin: number;
    friendCheckIntervalMax: number;
    protectDogHelpIntervalMin: number;
    protectDogHelpIntervalMax: number;
    [key: string]: any;
}

const workerConfig = CONFIG as WorkerRuntimeConfig;

if (parentPort && workerData && workerData.accountId && !process.env.FARM_ACCOUNT_ID) {
    process.env.FARM_ACCOUNT_ID = String(workerData.accountId);
}

function sendToMaster(payload: Record<string, any>): void {
    if (process.send) {
        if (process.connected) process.send(payload);
        return;
    }
    if (parentPort) {
        parentPort.postMessage(payload);
    }
}

function onMasterMessage(handler: (msg: any) => void): void {
    if (process.send) {
        process.on('message', handler);
    }
    if (parentPort) {
        parentPort.on('message', handler);
    }
}

function exitWorker(code: number = 0): void {
    if (parentPort) {
        try {
            parentPort.close();
        } catch {}
        return;
    }
    process.exit(code);
}

// 捕获日志发送给主进程
setLogHook((tag: string, msg: string, isWarn: boolean, meta: any) => {
    sendToMaster({
        type: 'log',
        data: {
            time: formatSystemDateTime24(),
            tag,
            msg,
            isWarn,
            meta: meta || {},
        }
    });
});

// 捕获金币经验变化
setRecordGoldExpHook((gold: number, exp: number) => {
    // 更新内部统计
    const { recordGoldExp } = require('../services/stats');
    recordGoldExp(gold, exp);

    // 发送给主进程
    sendToMaster({ type: 'stat_update', data: { gold, exp } });
});

let isRunning: boolean = false;
let loginReady: boolean = false;
let appliedConfigRevision: number = 0;
let unifiedSchedulerRunning: boolean = false;
let unifiedTickGeneration: number | null = null;
let farmTaskRunning: boolean = false;
let nextFarmRunAt: number = 0;
let friendTaskRunning: boolean = false;
let nextFriendRunAt: number = 0;
let nextProtectDogRunAt = Number.POSITIVE_INFINITY;
// 网关卡住时各定时任务的退避时长（毫秒），0 表示按正常间隔跑
const businessBackoffMs: Record<string, number> = { farm: 0, friend: 0, ranch: 0 };
let lastStatusHash: string = '';
let lastStatusSentAt: number = 0;
let onSellGain: ((deltaGold: any) => void) | null = null;
let onFarmHarvested: (() => Promise<void>) | null = null;
let onDogSkillGiftPending: ((count: any) => void) | null = null;
let harvestSellRunning: boolean = false;
let onWsError: ((payload: any) => void) | null = null;
let onDisconnected: ((payload: any) => void) | null = null;
let wsErrorHandledAt: number = 0;
let shutdownStarted: boolean = false;
let runtimeGeneration: number = 0;
let lastDailyRunDate: string = '';
let lastMapleShareDate = '';
let mapleDiagnosticDate = '';
const mapleReportedReasons = new Set<string>();
let nextMapleShareCheckAt = 0;
let mapleShareQueued = false;
let farmRewardTask: Promise<void> | null = null;
let nextFarmRewardCheckAt = 0;
let farmRewardCheckedAt = 0;
const mapleTaskStatus = {
    lastStartedAt: 0,
    lastFinishedAt: 0,
    lastSuccessAt: 0,
    lastResult: 'pending' as 'pending' | 'confirmed' | 'deferred' | 'failed',
    reasons: [] as string[],
};
let automationPausedUntil = 0;
let ranchAccountKey = '';
let businessLoopsReady = false;
let ranchRoutineQueued = false;
let initialFarmCheckDone = false;
let initialFriendCheckDone = false;
let ranchDeferredUntil = 0;

function ranchNextRunAt(): number {
    // 首轮农场和好友巡查先完成；长好友轮次的访问间隔也不插入场景切换。
    if (!unifiedSchedulerRunning || ranchRoutineQueued || farmTaskRunning || friendTaskRunning
        || !initialFarmCheckDone || (!initialFriendCheckDone && Number.isFinite(nextFriendDeadline()))) return Infinity;
    const state = ranchAutomation.getRoutineState();
    return Math.max(state.nextCheckAt, ranchDeferredUntil);
}

function wakeRanchMarketExchange({ id }: { id: 7002 | 1008 }): void {
    if (!loginReady) return;
    const auto = getAutomation();
    if ((auto[RANCH_MARKET_SWITCH_BY_CURRENCY[id]] ?? auto.ranch_market_organic) !== true) return;
    ranchAutomation.requestMarketCheck();
    scheduleUnifiedNextTick();
}

function onRanchMarketVisitChanged(rotation: any): void {
    if (!loginReady || !isRanchMarketEnabled(getAutomation())) return;
    if (ranchAutomation.noteMarketVisit(rotation)) scheduleUnifiedNextTick();
}

function onRanchBookReward(kind: 'normal' | 'giant', available: boolean): void {
    if (ranchAutomation.noteBookReward(kind, available) && loginReady && getAutomation().ranch_illustrated) scheduleUnifiedNextTick();
}

function onRanchFacilitiesChanged(facilities: any[]): void {
    if (!loginReady || !getAutomation().ranch_activate_shed) return;
    if (ranchAutomation.noteRanchFacilities(facilities)) scheduleUnifiedNextTick();
}

function runRanchRoutine(detached = false): Promise<void> {
    if (!loginReady || Date.now() < ranchNextRunAt()) return Promise.resolve();
    const generation = runtimeGeneration;
    ranchRoutineQueued = true;
    return runExclusiveAutomationTask('ranch_routine', async () => {
        if (!loginReady || automationIsPaused() || generation !== runtimeGeneration) return;
        // 排队期间农场可能已到期，拿到锁后重新判断，避免空切一次牧场。
        if (farmTaskRunning || friendTaskRunning || Date.now() >= Math.min(nextFarmRunAt, nextFriendDeadline())) return;
        const deferMs = nextBusinessTickDeferMs('ranch');
        if (deferMs > 0) {
            ranchDeferredUntil = Date.now() + deferMs;
            return;
        }
        if (!isGatewayIdleForLowPriority(getGatewayLoad())) {
            ranchDeferredUntil = Date.now() + 1000;
            return;
        }
        const state = ranchAutomation.getRoutineState();
        if (state.doneToday || Date.now() < state.nextCheckAt) return;
        await runWithRequestClass('friend', () => ranchAutomation.run({
            accountKey: ranchAccountKey,
            farmDeadline: () => Math.min(nextFarmRunAt, friendTaskRunning ? Date.now() : nextFriendDeadline()),
            canContinue: () => loginReady && !automationIsPaused() && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad()),
        }));
    }, { detached }).finally(() => {
        ranchRoutineQueued = false;
        scheduleUnifiedNextTick();
    });
}
const workerScheduler = createScheduler('worker');

async function runDailyRoutines(force: boolean = false): Promise<void> {
    if (!loginReady || automationIsPaused()) return;
    try {
        await checkAndClaimEmails();
        if (automationIsPaused()) return;
        await openCharitySettlementGiftPacksSilently();
        if (automationIsPaused()) return;
        await checkDailyShareStatus(force);
        if (automationIsPaused()) return;
        await performDailyMonthCardGift(force);
        if (automationIsPaused()) return;
        await buyFreeGifts(force);
        if (automationIsPaused()) return;
        await performDailyVipGift(force);
    } catch (e: any) {
        log('系统', `每日任务调度失败: ${e.message}`, { module: 'system', event: '每日任务', result: 'error' });
    }
}

function queueMapleDailyShare() {
    const day = getSystemDateKey();
    const auto = getAutomation();
    const share = auto.maple_auto_share === true;
    const claimSeeds = auto.maple_auto_claim_seeds === true;
    const claimCommission = auto.maple_auto_claim_commission === true;
    if (!loginReady || automationIsPaused() || (!share && !claimSeeds && !claimCommission)
        || mapleShareQueued || (lastMapleShareDate === day && !claimCommission) || Date.now() < nextMapleShareCheckAt
        || !isGatewayHealthyForBusiness(getGatewayLoad())) return;
    mapleShareQueued = true;
    nextMapleShareCheckAt = Date.now() + 5 * 60 * 1000;
    if (mapleDiagnosticDate !== day) {
        mapleDiagnosticDate = day;
        mapleReportedReasons.clear();
    }
    const generation = runtimeGeneration;
    const canRun = () => loginReady && !automationIsPaused() && generation === runtimeGeneration
        && (getAutomation().maple_auto_share === true) === share
        && (getAutomation().maple_auto_claim_seeds === true) === claimSeeds
        && (getAutomation().maple_auto_claim_commission === true) === claimCommission
        && isGatewayHealthyForBusiness(getGatewayLoad()) && getSystemDateKey() === day;
    runExclusiveAutomationTask('maple_daily_share', async () => {
        if (generation !== runtimeGeneration) return;
        mapleTaskStatus.lastStartedAt = Date.now();
        const reasons: string[] = [];
        let success = false;
        const done = await runWithRequestClass('farm',
            () => require('../services/activity-center').runMapleMarketAutoShare(
                canRun, { share, claimSeeds, claimCommission }, (reason: string, confirmed: boolean) => {
                    reasons.push(reason);
                    success ||= confirmed === true;
                },
            ));
        if (done && canRun()) lastMapleShareDate = day;
        else if (!canRun() && generation === runtimeGeneration) nextMapleShareCheckAt = Date.now() + 30_000;
        if (generation !== runtimeGeneration) return;
        mapleTaskStatus.lastFinishedAt = Date.now();
        if (success) mapleTaskStatus.lastSuccessAt = mapleTaskStatus.lastFinishedAt;
        mapleTaskStatus.lastResult = success ? 'confirmed' : 'deferred';
        mapleTaskStatus.reasons = reasons;
        const nextCheckAt = done && !claimCommission ? null : nextMapleShareCheckAt;
        for (const reason of reasons) {
            if (mapleReportedReasons.has(reason)) continue;
            mapleReportedReasons.add(reason);
            log('任务', `以薯换福自动任务：${reason}`, { module: 'task', event: '以薯换福自动任务', nextCheckAt });
        }
    }, { detached: true }).catch((error: Error) => {
        if (generation !== runtimeGeneration) return;
        const gatewayDeferred = isGatewayYieldError(error) || /会话宿主连接已关闭/.test(error.message);
        if (gatewayDeferred) {
            // 下一轮仍先查询服务端的当日分享状态。回执丢失时也不会直接重发操作。
            nextMapleShareCheckAt = Date.now() + 30_000;
        }
        mapleTaskStatus.lastFinishedAt = Date.now();
        mapleTaskStatus.lastResult = gatewayDeferred ? 'deferred' : 'failed';
        mapleTaskStatus.reasons = [gatewayDeferred ? '等待游戏连接恢复' : '请求失败，请查看活动日志'];
        logWarn('任务', `以薯换福自动任务未完成：${error.message}`, { module: 'task', event: '以薯换福自动任务', nextCheckAt: nextMapleShareCheckAt });
    }).finally(() => {
        mapleShareQueued = false;
    });
}

function queueFarmRewardClaims(): void {
    const generation = runtimeGeneration;
    const canRun = () => loginReady && businessLoopsReady && !automationIsPaused()
        && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad());
    const automation = getAutomation();
    const now = Date.now();
    if (farmRewardTask || now < nextFarmRewardCheckAt
        || (!automation.farm_auto_illustrated && !automation.farm_auto_collection_rewards) || !canRun()) return;

    farmRewardCheckedAt = now;
    nextFarmRewardCheckAt = now + 5 * 60_000;
    const request = runExclusiveAutomationTask('farm_book_rewards', () => runWithRequestClass('farm', async () => {
        const illustrated = require('../services/illustrated');
        const collections = require('../services/collections');
        const steps = [
            { label: '作物图鉴', key: 'farm_auto_illustrated', claim: (allowed: () => boolean) => illustrated.claimIllustratedRewards(1, allowed) },
            { label: '变异图鉴', key: 'farm_auto_illustrated', claim: (allowed: () => boolean) => illustrated.claimIllustratedRewards(2, allowed) },
            { label: '藏品', key: 'farm_auto_collection_rewards', claim: collections.claimCollectionRewards },
        ] as const;
        for (const step of steps) {
            const allowed = () => canRun() && getAutomation()[step.key] === true;
            if (!allowed()) continue;
            try {
                const result = await step.claim(allowed);
                if (!result || result.skipped || generation !== runtimeGeneration) continue;
                const items = result.rewards.map((item: any) => `${item.name} ×${item.count}`).join('、');
                log('任务', `已领取${step.label}奖励${items ? `：${items}` : ''}`, { module: 'task', event: '自动领取图鉴和藏品奖励', result: 'ok' });
            } catch (error) {
                if (!canRun()) break;
                if (isGatewayYieldError(error)) {
                    nextFarmRewardCheckAt = Date.now() + 30_000;
                    break;
                }
                logWarn('任务', `${step.label}奖励暂未确认，请查看图鉴状态`, { module: 'task', event: '自动领取图鉴和藏品奖励', result: 'error' });
            }
        }
    }), { detached: true });
    farmRewardTask = request;
    void request.catch(() => {}).finally(() => {
        if (farmRewardTask === request) farmRewardTask = null;
    });
}

function onFarmRewardRedDot(notify: any): void {
    if (!loginReady || automationIsPaused() || !getAutomation().farm_auto_illustrated
        || (!notify?.normal_reward_available && !notify?.premium_reward_available)) return;
    const dueAt = Math.max(Date.now() + 1000, farmRewardCheckedAt + 15_000);
    nextFarmRewardCheckAt = Math.min(nextFarmRewardCheckAt, dueAt);
    workerScheduler.setTimeoutTask('farm_reward_notify', dueAt - Date.now(), queueFarmRewardClaims);
}

function stopDailyRoutineTimer(): void {
    workerScheduler.clear('daily_routine_interval');
    workerScheduler.clear('farm_reward_notify');
}

let noticeQueued=false;
let nextNoticeAt=0;
let nextSolarCheckAt = 0;
let solarQueued = false;
function queueSolarAutomation(): void {
 const generation = runtimeGeneration;
 const canRun = () => loginReady && businessLoopsReady && !automationIsPaused() && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad());
 if (solarQueued || Date.now() < nextSolarCheckAt || !(getAutomation().solar_auto_claim || getAutomation().solar_auto_answer) || !canRun()) return;
 solarQueued = true; nextSolarCheckAt = Date.now() + 5 * 60_000;
 void runExclusiveAutomationTask('solar_calendar', () => require('../services/solar-calendar-auto').runSolarAutomation(getAutomation,canRun), {detached:true})
 .catch(() => logWarn('任务','节令自动任务未确认，请在任务中心和日历核对',{module:'task',event:'节令自动任务'})).finally(()=>{solarQueued=false;});
}
function startDailyRoutineTimer(runImmediately: boolean = true): void {
    stopDailyRoutineTimer();
    lastDailyRunDate = getSystemDateKey();
    nextMapleShareCheckAt = 0;
    // 登录时检查日常任务，邮箱仍遵守配置的领取时间。
    if (runImmediately) runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true)).catch(() => null);
    workerScheduler.setIntervalTask('daily_routine_interval', 30 * 1000, () => {
        if (!loginReady) return;
        queueMapleDailyShare();
        queueFarmRewardClaims();
        queueSolarAutomation();
        const today = getSystemDateKey();
        if (today === lastDailyRunDate) {
            const email = getEmailDailyState();
            if (!email.doneToday && email.result !== 'running' && Date.now() >= email.nextCheckAt) {
                runExclusiveAutomationTask('email_claim', async () => {
                    if (loginReady && !automationIsPaused()) await checkAndClaimEmails();
                }).catch(() => null);
            }
            return;
        }
        lastDailyRunDate = today;
        runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true)).catch(() => null);
    });
}

function normalizeIntervalRangeSec(minSec: any, maxSec: any, fallbackSec: any): { min: number; max: number } {
    const fallback = Math.max(1, Number.parseInt(fallbackSec, 10) || 1);
    let min = Math.max(1, Number.parseInt(minSec, 10) || fallback);
    let max = Math.max(1, Number.parseInt(maxSec, 10) || fallback);
    if (min > max) [min, max] = [max, min];
    return { min, max };
}

function applyIntervalsToRuntime(intervals: any): void {
    const data = (intervals && typeof intervals === 'object') ? intervals : {};

    const farmLegacy = Math.max(1, Number.parseInt(data.farm, 10) || 2);
    const farmRange = normalizeIntervalRangeSec(data.farmMin, data.farmMax, farmLegacy);
    CONFIG.farmCheckIntervalMin = farmRange.min * 1000;
    CONFIG.farmCheckIntervalMax = farmRange.max * 1000;
    CONFIG.farmCheckInterval = CONFIG.farmCheckIntervalMin;

    // 好友帮助、偷菜、放虫放草共用一个好友任务间隔。
    const helpMin = Number.parseInt(data.helpMin, 10) || 12;
    const helpMax = Number.parseInt(data.helpMax, 10) || 15;
    const stealMin = Number.parseInt(data.stealMin, 10) || 12;
    const stealMax = Number.parseInt(data.stealMax, 10) || 15;
    const friendMin = data.friendMin ?? Math.min(helpMin, stealMin);
    const friendMax = data.friendMax ?? Math.min(helpMax, stealMax);
    const friendRange = normalizeIntervalRangeSec(friendMin, friendMax, 12);
    workerConfig.friendCheckIntervalMin = friendRange.min * 1000;
    workerConfig.friendCheckIntervalMax = friendRange.max * 1000;
    const protectDogRange = normalizeIntervalRangeSec(data.protectDogHelpMin, data.protectDogHelpMax, data.protectDogHelpSeconds || 30);
    workerConfig.protectDogHelpIntervalMin = protectDogRange.min * 1000;
    workerConfig.protectDogHelpIntervalMax = protectDogRange.max * 1000;
}

function randomIntervalMs(minMs: number, maxMs: number): number {
    const minSec = Math.max(1, Math.floor(Math.max(1000, Number(minMs) || 1000) / 1000));
    const maxSec = Math.max(minSec, Math.floor(Math.max(1000, Number(maxMs) || minSec * 1000) / 1000));
    if (maxSec === minSec) return minSec * 1000;
    const sec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
    return sec * 1000;
}

function randomProtectDogHelpIntervalMs(): number {
    return randomIntervalMs(
        workerConfig.protectDogHelpIntervalMin || 30000,
        workerConfig.protectDogHelpIntervalMax || 30000,
    );
}

function nextFriendDeadline(): number {
    return Math.min(nextFriendRunAt, nextProtectDogRunAt);
}

function protectDogHelpEnabled(auto: any): boolean {
    return !!(auto.friend_help && auto.friend_help_protect_dog_only);
}

function resetUnifiedSchedule(): void {
    const farmMs = randomIntervalMs(
        CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000,
        CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000
    );
    const friendMs = randomIntervalMs(
        workerConfig.friendCheckIntervalMin || 12000,
        workerConfig.friendCheckIntervalMax || 15000
    );
    const now = Date.now();
    nextFarmRunAt = now + farmMs;
    const auto = getAutomation();
    const protectDogEnabled = protectDogHelpEnabled(auto);
    nextFriendRunAt = !auto.friend_steal && !auto.friend_bad && (!auto.friend_help || protectDogEnabled)
        ? Number.POSITIVE_INFINITY
        : now + friendMs;
    nextProtectDogRunAt = protectDogEnabled
        ? now + randomProtectDogHelpIntervalMs()
        : Number.POSITIVE_INFINITY;
    businessBackoffMs.farm = 0;
    businessBackoffMs.friend = 0;
}

const BUSINESS_TICK_LABEL: Record<string, string> = { farm: '农场定时任务', friend: '好友定时任务', ranch: '牧场定时任务' };

function describeGatewayStall(load: any): string {
    const parts: string[] = [];
    const misses = Number(load && load.heartbeatMisses) || 0;
    const oldest = Number(load && load.oldestPendingAgeMs) || 0;
    if (misses > 0) parts.push(`心跳漏 ${misses} 次`);
    if (oldest > 0) parts.push(`最老在途 ${(oldest / 1000).toFixed(1)}s`);
    parts.push(`pending=${Number(load && load.pending) || 0}`);
    parts.push(`queued=${Number(load && load.queued) || 0}`);
    return parts.join(', ');
}

/**
 * 网关卡住（心跳漏拍或有在途请求超过 5 秒没回包）时定时任务整轮让路，把连接留给心跳和 ACE 上报。
 * 返回本轮需要推迟的毫秒数，0 表示可以正常跑。日志只在进入/退出退避时各打一次，避免刷屏。
 */
function nextBusinessTickDeferMs(kind: string): number {
    const load = getGatewayLoad();
    if (isGatewayHealthyForBusiness(load)) {
        if (businessBackoffMs[kind] > 0) {
            businessBackoffMs[kind] = 0;
            log('系统', `网关已恢复，${BUSINESS_TICK_LABEL[kind]}回到正常间隔`, {
                module: 'system',
                event: '网关退避',
                result: 'resume',
                requestClass: kind,
            });
        }
        return 0;
    }

    const firstDefer = businessBackoffMs[kind] === 0;
    const backoffMs = nextBusinessBackoffMs(businessBackoffMs[kind]);
    businessBackoffMs[kind] = backoffMs;
    if (firstDefer) {
        logWarn('系统', `网关无回包，${BUSINESS_TICK_LABEL[kind]}退避 ${Math.round(backoffMs / 1000)}s (${describeGatewayStall(load)})`, {
            module: 'system',
            event: '网关退避',
            result: 'defer',
            requestClass: kind,
            backoffMs,
        });
    }
    return backoffMs;
}

async function runFarmTick(auto: any): Promise<void> {
    if (farmTaskRunning) return;
    const farmDeferMs = nextBusinessTickDeferMs('farm');
    if (farmDeferMs > 0) {
        nextFarmRunAt = Date.now() + farmDeferMs;
        return;
    }
    farmTaskRunning = true;
    const farmMs = randomIntervalMs(
        CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000,
        CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000
    );
    try {
        // 自己农场的定时任务统一挂在 farm 班次：优先级高于好友任务，低于用户前台操作。
        await runWithRequestClass('farm', async () => {
            if (auto.farm) await checkFarm();
            if (auto.task) await checkAndClaimTasks();
            if (auto.email !== false) await openCharitySettlementGiftPacksSilently();
            if (auto.fertilizer_gift) await openFertilizerGiftPacksSilently();
        });
    } catch {
        // ignore
    } finally {
        nextFarmRunAt = Date.now() + farmMs;
        farmTaskRunning = false;
        initialFarmCheckDone = true;
    }
}

// ============ 好友统一任务：偷菜、帮助、放虫放草 ============
async function runFriendTick(): Promise<void> {
    const now = Date.now();
    const runRegular = now >= nextFriendRunAt;
    const runProtectDogHelp = now >= nextProtectDogRunAt;
    if (friendTaskRunning) return;
    const generation = runtimeGeneration;
    const friendMs = randomIntervalMs(
        workerConfig.friendCheckIntervalMin || 12000,
        workerConfig.friendCheckIntervalMax || 15000
    );
    const friendDeferMs = nextBusinessTickDeferMs('friend');
    if (friendDeferMs > 0) {
        if (runRegular) nextFriendRunAt = Date.now() + friendDeferMs;
        if (runProtectDogHelp) nextProtectDogRunAt = Date.now() + friendDeferMs;
        return;
    }

    friendTaskRunning = true;
    try {
        // checkFriends 内部保留各自开关、经验上限、黑名单和每日捣乱次数判断。
        // 好友农场任务排在自己农场之后，前台操作永远优先于它。
        await runWithRequestClass('friend', () => checkFriends({ runRegular, runProtectDogHelp }));
    } catch (e: any) {
        log('系统', `好友统一任务执行失败: ${e.message}`, { module: 'system', event: '好友统一任务', result: 'error' });
    } finally {
        if (generation === runtimeGeneration) {
            const latest = getAutomation();
            if (runRegular && Number.isFinite(nextFriendRunAt)) nextFriendRunAt = Date.now() + friendMs;
            if (runProtectDogHelp && protectDogHelpEnabled(latest)) {
                nextProtectDogRunAt = Date.now() + randomProtectDogHelpIntervalMs();
            }
            friendTaskRunning = false;
            initialFriendCheckDone = true;
            scheduleUnifiedNextTick();
        }
    }
}

async function runUnifiedTick(): Promise<void> {
    if (!unifiedSchedulerRunning || !loginReady) return;
    const generation = runtimeGeneration;
    const now = Date.now();
    const dueFarm = now >= nextFarmRunAt;
    const dueFriend = now >= nextFriendDeadline();
    if (!dueFarm && !dueFriend && now < ranchNextRunAt()) return;

    const auto = getAutomation();
    // 好友按单次访问持锁，等待间隔不阻塞后续农场巡查。
    if (dueFarm) await runExclusiveAutomationTask('farm_tick', async () => {
        if (!automationIsPaused()) await runFarmTick(auto);
    });
    if (!unifiedSchedulerRunning || !loginReady || generation !== runtimeGeneration) return;
    if (dueFriend && !friendTaskRunning) void runFriendTick();
    void runRanchRoutine(true).catch((error: any) => logWarn('牧场', `牧场例程失败：${error.message}`));
}

function scheduleUnifiedNextTick(): void {
    if (!unifiedSchedulerRunning) return;
    // 牧场离场可提前唤醒，但正在等待连接的农场巡查不能再排一轮。
    if (unifiedTickGeneration === runtimeGeneration) return;
    workerScheduler.clear('unified_next_tick');
    if (!loginReady) return;

    const now = Date.now();
    const nextAt = Math.min(
        farmTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFarmRunAt) || (now + 1000)),
        friendTaskRunning ? Number.POSITIVE_INFINITY : (nextFriendDeadline() || (now + 1000)),
        ranchNextRunAt(),
    );
    if (!Number.isFinite(nextAt)) return;
    const delayMs = Math.max(1000, nextAt - now); // 最低 1 秒

    const generation = runtimeGeneration;
    workerScheduler.setTimeoutTask('unified_next_tick', delayMs, async () => {
        if (generation !== runtimeGeneration || !unifiedSchedulerRunning || unifiedTickGeneration === generation) return;
        unifiedTickGeneration = generation;
        try {
            await runUnifiedTick();
        } finally {
            if (unifiedTickGeneration === generation) unifiedTickGeneration = null;
            if (generation === runtimeGeneration) scheduleUnifiedNextTick();
        }
    });
}

function startUnifiedScheduler(): void {
    if (unifiedSchedulerRunning) return;
    initialFarmCheckDone = false;
    initialFriendCheckDone = false;
    ranchDeferredUntil = 0;
    businessBackoffMs.ranch = 0;
    unifiedSchedulerRunning = true;
    resetUnifiedSchedule();
    scheduleUnifiedNextTick();
}

function stopUnifiedScheduler(): void {
    unifiedSchedulerRunning = false;
    farmTaskRunning = false;
    friendTaskRunning = false;
    workerScheduler.clear('unified_next_tick');
}

function stopMysteryShopTimer(): void {
    workerScheduler.clear('mystery_shop_initial');
    workerScheduler.clear('mystery_shop_interval');
    workerScheduler.clear('mystery_shop_after_save');
}


/**
 * 登录完成后的启动序列。
 *
 * 以前这里是四个错峰定时器（2s / 8s / 45s / 60s），结果每日礼包和任务要等到登录一分钟后
 * 才领，而且那时农场和好友循环已经在跑，几件事叠在一起反而把连接打满。
 * 现在改成登录动作一结束就**串行**跑完：串行意味着同一时刻只有一个业务请求在飞，
 * 既领得及时，也不会和心跳抢连接。
 */
async function runStartupSequence(canContinue: () => boolean = () => loginReady): Promise<void> {
    if (!loginReady || !canContinue()) return;

    // 这个序列跑在登录初始化的 await 链上（心跳和 ACE 此时已经启动），
    // 抛出去会被 network.ts 当成「登录初始化失败」直接掐掉连接，所以整段自己兜住异常。
    try {
        // 登录期要领的东西按 farm 班次串行跑完：邮件 / 每日分享 / 月卡 / 免费礼包 / VIP → 任务。
        await runWithRequestClass('farm', async () => {
            if (!loginReady || !canContinue() || automationIsPaused()) return;
            await runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true));

            if (!loginReady || !canContinue() || automationIsPaused()) return;
            try {
                await checkAndClaimTasks();
            } catch (e: any) {
                log('系统', `登录后领取任务失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
            }
        });

        if (!loginReady || !canContinue()) return;
        // 登录串行部分跑完，才挂上主循环和后续周期性定时器，避免启动期任务叠跑。
        startBusinessLoops();
        queueMapleDailyShare();
    } catch (e: any) {
        log('系统', `登录启动序列执行失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
    }
}

function automationIsPaused(): boolean {
    return automationPausedUntil > Date.now();
}

function scheduleAutomationResume(): void {
    workerScheduler.clear('automation_resume');
    if (!businessLoopsReady || !loginReady || !automationIsPaused()) return;
    const delay = Math.min(automationPausedUntil - Date.now(), 2_147_483_647);
    workerScheduler.setTimeoutTask('automation_resume', delay, () => {
        if (automationIsPaused()) {
            scheduleAutomationResume();
            return;
        }
        if (loginReady && businessLoopsReady) resumeBusinessLoops();
    });
}

function suspendBusinessLoops(): void {
    stopUnifiedScheduler();
    stopFarmCheckLoop({ preservePetGuard: true });
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    stopMysteryShopTimer();
    workerScheduler.clear('pet_auto_feed');
    workerScheduler.clear('fertilizer_immediate_after_save');
    scheduleAutomationResume();
}

function resumeBusinessLoops(): void {
    startBusinessLoops();
    runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true)).catch(() => null);
    queueMapleDailyShare();
}

function startBusinessLoops(): void {
    businessLoopsReady = true;
    if (automationIsPaused()) {
        scheduleAutomationResume();
        return;
    }
    startFarmCheckLoop({ externalScheduler: true });
    startFriendCheckLoop({ externalScheduler: true });
    startUnifiedScheduler();
    startDailyRoutineTimer(false);
    nextFarmRewardCheckAt = 0;
    queueFarmRewardClaims();
    startMysteryShopTimer();
    const generation = runtimeGeneration;
    const feedPet = () => {
        const isCurrent = () => loginReady && !automationIsPaused() && generation === runtimeGeneration;
        const config = getAutomation();
        if (!isCurrent() || (!config.pet_auto_feed && !config.pet_auto_buy_food)) return;
        const { runPetAutoFeed } = require('../services/pet-auto-feed');
        return runExclusiveAutomationTask('pet_auto_feed',
            () => runWithRequestClass('farm', () => runPetAutoFeed(isCurrent)), { detached: true }).catch((error: any) => {
            logWarn('宠物', `自动喂食失败: ${error.message}`, { module: 'dog', event: '自动喂食', result: 'error' });
        });
    };
    workerScheduler.setIntervalTask('pet_auto_feed', 15 * 60 * 1000, feedPet, { runImmediately: true });
}

function runMysteryShopTick(): Promise<void> {
    if (!loginReady || automationIsPaused()) return Promise.resolve();
    const {
        isMysteryShopWatchEnabled,
        checkMysteryShopTick,
    } = require('../services/mystery-shop-auto');
    if (!isMysteryShopWatchEnabled(getAutomation())) return Promise.resolve();
    return checkMysteryShopTick().then((result: any) => {
        if (result.notifications?.length) {
            sendToMaster({ type: 'push_notify', candidates: result.notifications });
        }
    });
}

function startMysteryShopTimer(): void {
    const {
        isMysteryShopWatchEnabled,
        AUTO_BUY_CHECK_INTERVAL_MS,
    } = require('../services/mystery-shop-auto');
    stopMysteryShopTimer();
    if (!loginReady || !isMysteryShopWatchEnabled(getAutomation())) return;
    workerScheduler.setIntervalTask('mystery_shop_interval', AUTO_BUY_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('mystery_shop', runMysteryShopTick).catch(() => null);
    });
}

function applyRuntimeConfig(snapshot: any, syncNow: boolean = false): number {
    const rev = Number((snapshot || {}).__revision || 0);
    if (rev > 0 && rev < appliedConfigRevision) {
        if (syncNow) syncStatus();
        return appliedConfigRevision;
    }

    const prevAuto = getAutomation();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    if (snapshot && snapshot.systemTimeZone !== undefined) {
        updateRuntimeConfig({ timeZone: snapshot.systemTimeZone });
    }
    if (!loginReady && snapshot && snapshot.systemServerUrl !== undefined) {
        updateRuntimeConfig({ serverUrl: String(snapshot.systemServerUrl || '') });
    }
    if (!loginReady && snapshot?.systemDeviceInfo) {
        updateRuntimeConfig({ deviceInfo: snapshot.systemDeviceInfo });
    }
    if (!loginReady && snapshot?.systemWxClientVersion !== undefined) {
        updateRuntimeConfig({ wxClientVersion: String(snapshot.systemWxClientVersion || '') });
    }
    if (!loginReady && snapshot && snapshot.systemClientVersion !== undefined) {
        updateRuntimeConfig({ clientVersion: String(snapshot.systemClientVersion || '') });
    }
    const wasPaused = automationPausedUntil !== 0 && !unifiedSchedulerRunning;
    const appliedSnapshot = applyConfigSnapshot(snapshot || {}, { persist: false, accountId });
    automationPausedUntil = appliedSnapshot.automationPausedUntil ?? 0;
    if (loginReady && businessLoopsReady) {
        if (automationIsPaused()) {
            if (unifiedSchedulerRunning) suspendBusinessLoops();
            else scheduleAutomationResume();
        }
        else if (wasPaused) {
            workerScheduler.clear('automation_resume');
            resumeBusinessLoops();
        }
    }
    configureEmailClaim({ hour: appliedSnapshot.emailClaimHour, accountId });
    const nextRanchAuto = getAutomation();
    const ranchChanged = Object.keys(nextRanchAuto).some(key => key.startsWith('ranch_')
        && JSON.stringify(nextRanchAuto[key]) !== JSON.stringify(prevAuto[key]));
    if (ranchChanged) ranchAutomation.resetSchedule();
    if (rev > appliedConfigRevision) appliedConfigRevision = rev;

    // 优先使用本次下发的间隔，避免 worker 内部 store 漂移导致回退默认值
    const incomingIntervals = (snapshot && snapshot.intervals && typeof snapshot.intervals === 'object')
        ? snapshot.intervals
        : null;
    if (incomingIntervals) {
        applyIntervalsToRuntime(incomingIntervals);
    }

    if (loginReady && !automationIsPaused()) {
        refreshFarmCheckLoop(200);
        refreshFriendCheckLoop(200);
        resetUnifiedSchedule();
        scheduleUnifiedNextTick();

        const hasAutomationPayload = !!(snapshot && snapshot.automation && typeof snapshot.automation === 'object');
        if (hasAutomationPayload) {
            const nextAuto = getAutomation();
            if (['farm_auto_illustrated', 'farm_auto_collection_rewards'].some(key => prevAuto[key] !== true && nextAuto[key] === true)) {
                nextFarmRewardCheckAt = 0;
                queueFarmRewardClaims();
            }
            if (['maple_auto_share', 'maple_auto_claim_seeds', 'maple_auto_claim_commission']
                .some(key => prevAuto[key] !== true && nextAuto[key] === true)) {
                lastMapleShareDate = '';
                mapleReportedReasons.clear();
                nextMapleShareCheckAt = 0;
                queueMapleDailyShare();
            }

            const prevFertilizerMode = String(prevAuto && prevAuto.fertilizer ? prevAuto.fertilizer : '').toLowerCase();
            const nextFertilizerMode = String(nextAuto && nextAuto.fertilizer ? nextAuto.fertilizer : '').toLowerCase();
            const fertilizerChanged = prevFertilizerMode !== nextFertilizerMode;
            if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic' || nextFertilizerMode === 'smart')) {
                workerScheduler.setTimeoutTask('fertilizer_immediate_after_save', 600, async () => {
                    if (!loginReady || automationIsPaused()) return;
                    try {
                        await runExclusiveAutomationTask('fertilizer_immediate', async () => {
                            if (!automationIsPaused()) await runFertilizerByConfig([], { skipNormal: true });
                        });
                    } catch (e: any) {
                        log('施肥', `保存配置后立即施肥失败: ${e.message}`, {
                            module: 'farm',
                            event: '施肥',
                            result: 'error',
                        });
                    }
                });
            }

            startMysteryShopTimer();
        }
    }

    if (syncNow) syncStatus();
    return appliedConfigRevision;
}

let wxIdentityReply: ((accepted: boolean) => void) | undefined;

function verifyWxIdentity(): Promise<boolean> {
    if (!process.send && !parentPort) return Promise.resolve(true);
    return new Promise(resolve => {
        const timer = setTimeout(() => wxIdentityReply?.(false), 8000);
        wxIdentityReply = accepted => {
            clearTimeout(timer);
            wxIdentityReply = undefined;
            resolve(accepted);
        };
        sendToMaster({ type: 'wx_identity', gid: getUserState().gid });
    });
}

// 接收主进程指令
onMasterMessage(async (msg: any) => {
    try {
        if (msg.type === 'start') {
            await startBot(msg.config);
        } else if (msg.type === 'stop' || msg.type === 'detach') {
            await stopBot(msg.type === 'detach');
        } else if (msg.type === 'wx_identity_result') {
            wxIdentityReply?.(msg.accepted === true);
        } else if (msg.type === 'api_call') {
            handleApiCall(msg);
        } else if (msg.type === 'config_sync') {
            applyRuntimeConfig(msg.config || {}, true);
        } else if (msg.type === 'reload_config') {
            if (typeof loadConfigs === 'function') loadConfigs();
        }
    } catch (e: any) {
        sendToMaster({
            type: 'error',
            error: {
                message: String(e?.message || e || 'Worker error'),
                code: e?.code,
                errorMessage: e?.errorMessage ?? e?.error_message,
                name: String(e?.name || 'Error'),
            },
        });
    }
});

async function startBot(config: any): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    shutdownStarted = false;
    runtimeGeneration += 1;

    const { code, platform, systemTimeZone, systemServerUrl, systemClientVersion, systemWxClientVersion, systemDeviceInfo } = config;
    ranchAccountKey = String(config.accountKey || config.accountId || '');
    configureAccountLedger(String(config.accountKey || ''));

    if (systemTimeZone !== undefined) updateRuntimeConfig({ timeZone: systemTimeZone });
    if (systemServerUrl !== undefined) updateRuntimeConfig({ serverUrl: String(systemServerUrl || '') });
    if (systemDeviceInfo) updateRuntimeConfig({ deviceInfo: systemDeviceInfo });
    if (systemWxClientVersion !== undefined) updateRuntimeConfig({ wxClientVersion: String(systemWxClientVersion || '') });
    if (systemClientVersion !== undefined) updateRuntimeConfig({ clientVersion: String(systemClientVersion || '') });
    CONFIG.platform = platform || 'qq';
    // 注意：间隔配置由 applyIntervalsToRuntime 统一处理，不要在这里覆盖

    await loadProto();

    log('系统', '正在连接服务器...');

    // 加载保存的配置
    applyRuntimeConfig(getConfigSnapshot(), false);

    initStatusBar();
    setStatusPlatform(CONFIG.platform);

    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    onWsError = (payload: any) => {
        if ((Number(payload?.code) || 0) !== 400) return;
        const now = Date.now();
        if (now - wsErrorHandledAt < 4000) return;
        wsErrorHandledAt = now;
        log('系统', '连接被拒绝，可能需要更新 Code');
        sendToMaster({
            type: 'ws_error',
            code: 400,
            message: payload?.message || '',
        });
        if (isRunning) {
            handleTerminalDisconnect({
                source: 'ws_error',
                code: 400,
                reason: payload?.message || '连接被拒绝',
                phase: 'connecting',
            });
        }
    };
    networkEvents.on('ws_error', onWsError);

    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
    }
    onDisconnected = (payload: any) => {
        handleTerminalDisconnect(payload);
    };
    networkEvents.on('disconnected', onDisconnected);
    networkEvents.on('kickout', onKickout);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.on('ranchBookReward', onRanchBookReward);
    networkEvents.on('illustratedRewardRedDot', onFarmRewardRedDot);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    networkEvents.on('ranchFacilitiesChanged', onRanchFacilitiesChanged);

    const generation = runtimeGeneration;
    const canContinueLogin = (): boolean => isRunning && !shutdownStarted && generation === runtimeGeneration;
    let verifyingIdentity = false;
    const onLoginSuccess = async (): Promise<void> => {
        if (!canContinueLogin() || loginReady || verifyingIdentity) return;
        if (config.platform === 'wx') {
            verifyingIdentity = true;
            const verified = await verifyWxIdentity();
            verifyingIdentity = false;
            if (!canContinueLogin()) return;
            if (!verified) { await stopBot(); return; }
        }
        loginReady = true;
        ranchAutomation.resetSchedule();
        if (onSellGain) {
            networkEvents.off('sell', onSellGain);
        }
        onSellGain = (deltaGold: any) => {
            const delta = Number(deltaGold || 0);
            if (!Number.isFinite(delta) || delta <= 0) return;
            recordOperation('sell', 1);
        };
        networkEvents.on('sell', onSellGain);

        if (onFarmHarvested) {
            networkEvents.off('farmHarvested', onFarmHarvested);
        }
        onFarmHarvested = async () => {
            if (harvestSellRunning || automationIsPaused()) return;
            if (!getAutomation().sell) return;
            harvestSellRunning = true;
            try {
                await runExclusiveAutomationTask('harvest_sell', async () => {
                    if (!automationIsPaused()) await sellAllFruits();
                });
            } catch (e: any) {
                log('仓库', `收获后自动出售失败: ${e.message}`, { module: 'warehouse', event: '收获后出售', result: 'error' });
            } finally {
                harvestSellRunning = false;
            }
        };
        networkEvents.on('farmHarvested', onFarmHarvested);

        networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.on('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
        networkEvents.on('ranchMarketVisitChanged', onRanchMarketVisitChanged);

        if (onDogSkillGiftPending) {
            networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        }
        onDogSkillGiftPending = (count: any) => {
            const pendingCount = Math.max(0, toNum(count));
            if (pendingCount <= 0 || !loginReady || automationIsPaused()) return;
            runExclusiveAutomationTask('dog_skill_gifts', async () => {
                if (!automationIsPaused()) await checkAndClaimDogSkillGifts(pendingCount);
            }).catch(() => null);
        };
        networkEvents.on('dogSkillGiftPending', onDogSkillGiftPending);

        try {
            await runExclusiveAutomationTask('activity_windows_refresh', refreshActivityWindows);
        } catch (e: any) {
            logWarn('仓库', `活动时间初始化失败: ${e?.message || e}`);
        }
        if (!canContinueLogin()) return;

        // 登录后用同一次背包读取初始化货币与牧场经验基线。
        let ranchExp: number | undefined;
        try {
            const bagReply = await runExclusiveAutomationTask('login_bag_init', getBag);
            const items = getBagItems(bagReply);
            let coupon = 0;
            let goldBean = 0;
            for (const it of (items || [])) {
                const id = toNum(it && it.id);
                if (id === 1002) {
                    coupon = toNum(it.count);
                } else if (id === 1005) {
                    goldBean = toNum(it.count);
                } else if (id === 1102) {
                    ranchExp = toNum(it.count);
                }
            }
            const state = getUserState();
            state.coupon = Math.max(0, coupon);
            state.goldBean = Math.max(0, goldBean);
        } catch {
            // ignore
        }
        // 登录成功后，以当前金币/经验/点券作为统计基线，并清空会话增量
        const latest = getUserState();
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        initStatsWithPersistence(accountId, Number(latest.gold || 0), Number(latest.exp || 0), Number(latest.coupon || 0));
        if (!canContinueLogin()) return;
        require('../services/ranch/experience').beginRanchExperience(ranchExp);
        if (config.sessionId) {
            startBusinessLoops();
            syncStatus();
            await activateHostedSession();
            if (canContinueLogin()) queueMapleDailyShare();
            return;
        }
        resetSessionGains();
        await activateHostedSession();

        // 登录成功后启动各模块
        await runExclusiveAutomationTask('invite_codes', async () => {
            if (!automationIsPaused()) await processInviteCodes();
        });
        if (!canContinueLogin()) return;
        if (!automationIsPaused() && getAutomation().fertilizer_gift) {
            await runExclusiveAutomationTask('fertilizer_gifts_login', async () => {
                if (!automationIsPaused()) await openFertilizerGiftPacksSilently();
            }).catch(() => null);
            if (!canContinueLogin()) return;
        }

        if (!canContinueLogin()) return;
        // 立即发送一次状态，再串行跑启动序列（不阻塞状态上报）
        syncStatus();
        await runExclusiveAutomationTask('startup_sequence', () => runStartupSequence(canContinueLogin));
    };

    configureHostedSession(config);
    connect(code, onLoginSuccess);

    // 启动定时状态同步
    workerScheduler.setIntervalTask('status_sync', 3000, syncStatus, { preventOverlap: true });
}

function detachRuntimeListeners(): void {
    networkEvents.off('illustratedRewardRedDot', onFarmRewardRedDot);
    networkEvents.off('kickout', onKickout);
    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
        onDisconnected = null;
    }
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    if (onSellGain) {
        networkEvents.off('sell', onSellGain);
        onSellGain = null;
    }
    if (onFarmHarvested) {
        networkEvents.off('farmHarvested', onFarmHarvested);
        onFarmHarvested = null;
    }
    networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
    networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    if (onDogSkillGiftPending) {
        networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        onDogSkillGiftPending = null;
    }
}

function quiesceBot(reason: string, detach = false): void | Promise<void> {
    shutdownStarted = true;
    farmRewardTask = null;
    runtimeGeneration += 1;
    isRunning = false;
    loginReady = false;
    businessLoopsReady = false;
    stopUnifiedScheduler();
    stopFarmCheckLoop();
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    cleanupTaskSystem();
    workerScheduler.clearAll();
    detachRuntimeListeners();
    const done = detach ? detachHostedSession() : cleanup(reason);
    syncStatus(true);
    return done;
}

if (process.send) process.once('disconnect', () => { void stopBot(true); });

async function stopBot(detach = false): Promise<void> {
    if (!shutdownStarted) {
        saveStats();
        try { await quiesceBot(detach ? '后端更新' : '主动停止', detach); }
        finally { exitWorker(0); }
        return;
    }
    exitWorker(0);
}

function handleTerminalDisconnect(payload: any): void {
    if (shutdownStarted) return;
    const source = String(payload?.source || 'ws_close');
    const code = Number(payload?.code) || 0;
    const reason = String(payload?.reason || '连接已断开');
    const phase = String(payload?.phase || 'unknown');
    log('系统', `连接已断开，不再使用旧 Code 重连 (source=${source}, code=${code}, phase=${phase})`, {
        source, disconnectCode: code, reason, phase, diagnostics: payload?.diagnostics || null,
    });
    saveStats();
    void Promise.resolve(quiesceBot(`连接断开: ${source}`, true)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({
        type: 'account_disconnected',
        source,
        code,
        reason,
        phase,
        connectionId: Number(payload?.connectionId) || 0,
        diagnostics: payload?.diagnostics || null,
        at: Number(payload?.at) || Date.now(),
    });
    setTimeout(exitWorker, 300, 0);
}

function onKickout(payload: any): void {
    if (shutdownStarted) return;
    const reason = payload && payload.reason ? payload.reason : '未知';
    const reasonCode = Number(payload?.reasonCode) || 0;
    const diagnostics = payload?.diagnostics || null;
    log('系统', `检测到踢下线，准备自动停止账号。原因: ${reason} (${reasonCode})`, { reasonCode, diagnostics });
    saveStats();
    void Promise.resolve(quiesceBot(`踢下线: ${reason}`)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({ type: 'account_kicked', reason, reasonCode, diagnostics });
    setTimeout(exitWorker, 300, 0);
}

// 处理来自 Admin 面板的直接调用请求 (如: 购买种子、开关设置等)
const taskJournal = require('../models/task-journal');
taskJournal.recoverInterruptedTasks(process.env.FARM_ACCOUNT_ID || '');
const journalMethods = new Set(['placeTravelItem','sendTravelInvite','unlockTravelPass','claimTravelPass','claimTravelInitialItem','claimTravelLetter','claimTravelSettle','buyTravelFood','unlockTravelCard','withdrawTravelDog','deployTravelDog','purchaseRareShop','applyCloseFriend','acceptCloseFriend','rejectCloseFriend','dissolveCloseFriend','setCloseFriendRemark','claimCloseFriendReward']);
async function handleApiCall(msg: any): Promise<void> {
    const { id, method, args } = msg;

    let result: any = null;
    let error: { message: string; code?: string | number; errorMessage?: string; name?: string } | string | null = null;

    try {
        if (method === 'applyRuntimeConfigSnapshot') {
            const appliedRevision = applyRuntimeConfig((args && args[0]) || {}, true);
            result = { appliedRevision };
        } else {
            if (!isRunning || shutdownStarted || !loginReady) {
                throw new Error('账号未连接');
            }
            const executeApi = async () => {
                if (!loginReady || shutdownStarted) throw new Error('账号未连接');
                switch (method) {
                case 'getRanchState':
                    // 打包版的 fork 使用 JSON IPC，会把缺省的好友 GID 编码成 null。
                    result = await require('../services/ranch').getRanchState(args[0], args[1], args[2] ?? undefined);
                    break;
                case 'clearRanchIllustratedNew':
                    result = await require('../services/ranch/book').clearGiantBookNew();
                    break;
                case 'prepareRanchAction':
                    result = await require('../services/ranch').prepareRanchAction(args[0], args[1]);
                    break;
                case 'operateRanch':
                    result = await require('../services/ranch').operateRanch(args[0], args[1]);
                    break;
                case 'getLands':
                    result = await getLandsDetail(args[0] === true);
                    break;
                case 'getIllustratedSnapshot':
                    result = await require('../services/illustrated').getIllustratedSnapshot();
                    break;
                case 'getCollectionsSnapshot':
                    result = await require('../services/collections').getCollectionsSnapshot();
                    break;
                case 'operateCollections':
                    result = await require('../services/collections').operateCollections(args[0], args[1]);
                    break;
                case 'claimIllustratedRewards':
                    result = await require('../services/illustrated').claimIllustratedRewards(args[0]);
                    break;
                case 'clearIllustratedNew':
                    result = await require('../services/illustrated').clearIllustratedNew(args[0]);
                    break;
                case 'getSolarCalendar':
                    result = await require('../services/solar-calendar').getSolarCalendar();
                    break;
                case 'operateSolarCalendar':
                    result = await require('../services/solar-calendar').operateSolarCalendar(args[0], args[1]);
                    break;
                case 'getFriends':
                    result = await getFriendsList(args[0] === true, 'normal', args[1] === true);
                    if (args[2]) result = { data: result, partial: isFriendsListPartial() };
                    break;
                case 'getFriendsCache':
                    result = getFriendsListCacheOnly();
                    if (args[0]) result = { data: result, partial: isFriendsListPartial() };
                    break;
                case 'clearFriendsCache':
                    require('../services/friend').clearFriendsListCache();
                    result = { ok: true };
                    break;
                case 'getInteractRecords':
                    result = await getInteractRecords();
                    break;
                case 'getFriendLands':
                    result = await getFriendLandsDetail(args[0], args[1] === true);
                    break;
                case 'getFriendInteractionItems':
                    result = await require('../services/friend-interaction-items').getFriendInteractionItems(args[0] === true);
                    break;
                case 'useFriendInteractionItemBatch':
                    result = await require('../services/friend-interaction-items').useFriendInteractionItemBatch(args[0], args[1], args[2], args[3] === true);
                    break;
                case 'useFriendFarmInteractionItem':
                    result = await require('../services/friend-interaction-items').useFriendFarmInteractionItem(args[0], args[1], args[2] === true);
                    break;
                case 'getSelfInteractionItems':
                    result = await require('../services/friend-interaction-items').getSelfInteractionItems(args[0] === true);
                    break;
                case 'useSelfInteractionItemBatch':
                    result = await require('../services/friend-interaction-items').useSelfInteractionItemBatch(args[0], args[1], args[2] === true);
                    break;
                case 'doFriendOp':
                    result = await doFriendOperation(args[0], args[1], args[2] === true);
                    break;
                case 'delFriend':
                    result = await deleteFriend(args[0]);
                    break;
                case 'getSeeds':
                    result = await getAvailableSeeds(args[0] === true);
                    break;
                case 'purchaseSeed':
                    result = await purchaseSeed(args[0], args[1]);
                    break;
                case 'getBag':
                    result = await require('../services/warehouse').getBagDetail();
                    break;
                case 'getBagSeeds':
                    result = await require('../services/warehouse').getBagSeeds();
                    break;
                case 'getDiamondBalance':
                    result = await require('../services/pay').getDiamondBalance();
                    break;
                case 'useItem': {
                    const { useItem: _useItem } = require('../services/warehouse');
                    const itemId = Number(args[0]) || 0;
                    const count = Math.max(1, Number(args[1]) || 1);
                    const uid = Number(args[2]) || 0;
                    result = await _useItem(itemId, count, [], uid);
                    break;
                }
                case 'sellItems': {
                    const { sellItems: _sell } = require('../services/warehouse');
                    const sellList = Array.isArray(args[0]) ? args[0] : [];
                    result = await _sell(sellList.map((it: any) => ({
                        id: it.id,
                        count: it.count,
                        uid: it.uid || 0,
                        expire_time: it.expireTime ?? it.expire_time,
                    })));
                    break;
                }
                case 'setItemsLocked':
                    result = await require('../services/warehouse').setItemsLocked(args[0], args[1] === true);
                    break;
                case 'getDogSkillGiftStatus': {
                    const dogGifts = require('../services/dog-skill-gifts');
                    const info = await dogGifts.getDogInfo();
                    result = { pendingCount: dogGifts.getPendingGiftCount(info) };
                    break;
                }
                case 'claimDogSkillGifts':
                    result = await require('../services/dog-skill-gifts').checkAndClaimDogSkillGifts(undefined, true);
                    break;
                case 'getPetInfo':
                    result = await require('../services/pets').getPetInfo();
                    break;
                case 'activateDog':
                    result = await require('../services/pets').activateDog(args[0]);
                    break;
                case 'deployDog':
                    result = await require('../services/pets').deployDog(args[0]);
                    releasePetGuard();
                    break;
                case 'withdrawDog':
                    result = await require('../services/pets').withdrawDog();
                    releasePetGuard();
                    break;
                case 'runPetAutoFeed':
                    result = await require('../services/pet-auto-feed').runPetAutoFeed(() => loginReady);
                    break;
                case 'useDogFood':
                    result = await require('../services/pets').useDogFood(args[0], args[1], args[2]);
                    break;
                case 'getPetProtectLogs':
                    result = await require('../services/pets').getProtectLogs();
                    break;
                case 'setAutomation': {
                    const payload = args && args[0] ? args[0] : {};
                    applyRuntimeConfig({ automation: { [payload.key]: payload.value } }, true);
                    result = getAutomation();
                    break;
                }
                case 'doFarmOp':
                    result = await runExclusiveAutomationTask('manual_farm_operation', () => args[0] === 'remove'
                        ? require('../services/farm/remove').removeSelectedFarmPlants(args[1])
                        : runFarmOperation(args[0], args[1], args[2] === true));
                    break;
                case 'fertilizeOwnLand':
                    result = await fertilizeOwnLand(args[0], args[1]);
                    break;
                case 'fertilizeAllOwnLands':
                    result = await require('../services/farm').fertilizeAllOwnLands(args[0], args[1]);
                    break;
                case 'buyFertilizer': {
                    const fertilizerType = args[0] || 'organic';
                    const fertilizerCount = Number(args[1]) || 0;
                    result = await autoBuyFertilizer(true, fertilizerType, fertilizerCount, args[2] === true);
                    break;
                }
                case 'checkAndBuyFertilizer': {
                    const options = args[0] || {};
                    result = await checkAndBuyFertilizerBoth(options, args[1] === true);
                    break;
                }
                case 'getAnalytics': {
                    const { getPlantRankings } = require('../services/analytics');
                    result = getPlantRankings(args[0]); // sortBy
                    break;
                }
                case 'getDailyGiftOverview':
                    result = await getDailyGiftOverview(args[0] === true);
                    break;
                case 'getRanchActivityDirectorySnapshot':
                    result = await require('../services/activity-center').getRanchActivityDirectorySnapshot();
                    break;
                case 'getActivityDirectorySnapshot':
                    result = await require('../services/activity-center').getActivityDirectorySnapshot();
                    break;
                case 'redeemGiftCode':
                    result = await require('../services/gift-code').redeemGiftCode(args[0]);
                    break;
                case 'getMapleMarketOverview':
                    result = await require('../services/activity-center').getMapleMarketOverview();
                    break;
                case 'getMapleMarketPurchaseRecords':
                    result = await require('../services/activity-center').getMapleMarketPurchaseRecords();
                    break;
                case 'getMapleFriendShopQuotes':
                    result = await require('../services/activity-center').getMapleFriendShopQuotes(args[0]);
                    break;
                case 'sellMapleMarketPotatoes':
                    result = await require('../services/activity-center').sellMapleMarketPotatoes(args[0], args[1], args[2]);
                    break;
                case 'claimMapleMarketCommission':
                    result = await require('../services/activity-center').claimMapleMarketCommission();
                    break;
                case 'claimMapleMarketSeeds':
                    result = await require('../services/activity-center').claimMapleMarketSeeds();
                    break;
                case 'shareMapleMarketQuote':
                    result = await require('../services/activity-center').shareMapleMarketQuote();
                    break;
                case 'exchangeMapleMarketGoods':
                    result = await require('../services/activity-center').exchangeMapleMarketGoods(args[0], args[1], args[2], args[3]);
                    break;
                case 'getActivityCenterSnapshot':
                    result = await require('../services/activity-center').getActivityCenterSnapshot();
                    break;
                case 'getCurrentSeasonEvent':
                    result = await require('../services/activity-center').getCurrentSeasonEvent();
                    break;
                case 'getCurrentStellarActivity':
                    result = await require('../services/activity-center').getCurrentStellarActivity();
                    break;
                case 'getCurrentStarSandShop':
                    result = await require('../services/activity-center').getCurrentStarSandShop();
                    break;
                case 'getCurrentSolarTerms':
                    result = await require('../services/activity-center').getCurrentSolarTerms();
                    break;
                case 'getCurrentQixiActivity':
                    result = await require('../services/activity-center').getCurrentQixiActivity();
                    break;
                case 'getCurrentCharityRedFlowerActivity':
                    result = await require('../services/activity-center').getCurrentCharityRedFlowerActivity();
                    break;
                case 'getPetDiary':
                    result = await require('../services/activity-center').getPetDiary();
                    break;
                case 'operatePetDiary':
                    result = await require('../services/activity-center').operatePetDiary(args[0], args[1]);
                    break;
                case 'getPetDiaryRecords':
                    result = await require('../services/activity-center').getPetDiaryRecords(args[0]);
                    break;
                case 'getPetDiaryFriend':
                    result = await require('../services/activity-center').getPetDiaryFriend(args[0]);
                    break;
                case 'claimCharityRedFlowerSeeds':
                    result = await require('../services/activity-center').claimCharityRedFlowerSeeds();
                    break;
                case 'donateCharityRedFlowerLove':
                    result = await require('../services/activity-center').donateCharityRedFlowerLove();
                    break;
                case 'claimCharityRedFlowerDailyGift':
                    result = await require('../services/activity-center').claimCharityRedFlowerDailyGift();
                    break;
                case 'claimCharityRedFlowerProgressReward':
                    result = await require('../services/activity-center').claimCharityRedFlowerProgressReward(args[0]);
                    break;
                case 'getCurrentWeatherActivity':
                    result = await require('../services/activity-center').getCurrentWeatherActivity();
                    break;
                case 'buyWeatherBottle':
                    result = await require('../services/activity-center').buyWeatherBottle(args[0]);
                    break;
                case 'collectWeatherBottle':
                    result = await require('../services/activity-center').collectWeatherBottle(args[0]);
                    break;
                case 'lightWeatherResearch':
                    result = await require('../services/activity-center').lightWeatherResearch(args[0]);
                    break;
                case 'summonWeatherRain':
                    result = await require('../services/activity-center').summonWeatherRain();
                    break;
                case 'claimBattlePassRewards':
                    result = await require('../services/activity-center').claimBattlePassRewards();
                    break;
                case 'exchangeStarSandGoods':
                    result = await require('../services/activity-center').exchangeStarSandGoods(args[0], args[1]);
                    break;
                case 'lightConstellation':
                    result = await require('../services/activity-center').lightConstellation();
                    break;
                case 'claimSolarTerm':
                    result = await require('../services/activity-center').claimSolarTerm(String(args[0] || ''));
                    break;
                case 'getCurrentQingMeiActivity':
                    result = await require('../services/activity-center').getCurrentQingMeiActivity();
                    break;
                case 'claimQingMeiDailySeed':
                    result = await require('../services/activity-center').claimQingMeiDailySeed();
                    break;
                case 'startQingMeiBrew':
                    result = await require('../services/activity-center').startQingMeiBrew(args[0]);
                    break;
                case 'continueQingMeiBrew':
                    result = await require('../services/activity-center').continueQingMeiBrew();
                    break;
                case 'settleQingMeiBrew':
                    result = await require('../services/activity-center').settleQingMeiBrew();
                    break;
                case 'claimQixiBridgeRewards':
                    result = await require('../services/activity-center').claimQixiBridgeRewards();
                    break;
                case 'giftQixiSachet':
                    result = await require('../services/activity-center').giftQixiSachet(args[0], args[1]);
                    break;
                case 'exchangeWeatherCollectorBottle':
                    result = await require('../services/activity-center').exchangeWeatherCollectorBottle();
                    break;
                case 'getWeatherFriends':
                    result = await require('../services/activity-center').getWeatherFriends();
                    break;
                case 'scanWeatherFriends':
                    result = await require('../services/activity-center').scanWeatherFriends(args[0]);
                    break;
                case 'useWeatherCollectorBottle':
                    result = await require('../services/activity-center').useWeatherCollectorBottle(args[0]);
                    break;
                case 'useWeatherSummonBottle':
                    result = await require('../services/activity-center').useWeatherSummonBottle();
                    break;
                case 'useWeatherFrogBottle':
                    result = await require('../services/activity-center').useWeatherFrogBottle(args[0]);
                    break;
                case 'useWeatherCloudBottle':
                    result = await require('../services/activity-center').useWeatherCloudBottle(args[0], args[1]);
                    break;
                case 'advanceWeatherResearch':
                    result = await require('../services/activity-center').advanceWeatherResearch(args[0]);
                    break;
                case 'getAutumnActivity':
                    result = await require('../services/autumn-activities').getAutumnActivity(args[0]);
                    break;
                case 'getMugeActivity':
                    result = await require('../services/muge-activity').getMugeActivity();
                    break;
                case 'operateMugeActivity':
                    result = await require('../services/muge-activity').operateMugeActivity(args[0], args[1]);
                    break;
                case 'getMilkTeaActivity':
                    result = await require('../services/milk-tea').getMilkTeaActivity(args[0], args[1]);
                    break;
                case 'operateMilkTeaActivity':
                    result = await require('../services/milk-tea').operateMilkTeaActivity(args[0], args[1]);
                    break;
                case 'getShareRewardActivity':
                    result = await require('../services/share-reward-activity').getShareRewardActivity(args[0]);
                    break;
                case 'operateShareRewardActivity':
                    result = await require('../services/share-reward-activity').operateShareRewardActivity(args[0], args[1], args[2]);
                    break;
                case 'operateAutumnActivity':
                    result = await require('../services/autumn-activities').operateAutumnActivity(args[0], args[1], args[2]);
                    break;
                case 'getFarmShops':
                    result = await require('../services/commerce').getFarmShops();
                    break;
                case 'purchaseFarmShopProduct':
                    result = await require('../services/commerce').purchaseFarmShopProduct(args[0], args[1], args[2], args[3]);
                    break;
                case 'getPropsShop':
                    result = await require('../services/commerce').getPropsShop();
                    break;
                case 'purchaseProps':
                    result = await require('../services/commerce').purchaseProps(args[0], args[1], args[2]);
                    break;
                case 'getMallCatalog':
                    result = await require('../services/commerce').getMallCatalog(args[0], args[1]);
                    break;
                case 'purchaseMallProduct':
                    result = await require('../services/commerce').purchaseMallProduct(args[0], args[1], args[2], args[3]);
                    break;
                case 'getMysteryShop':
                    result = await require('../services/commerce').getMysteryShop();
                    break;
                case 'purchaseMysteryOffer':
                    result = await require('../services/commerce').purchaseMysteryOffer(args[0]);
                    break;
                case 'getTravelActivity':
                    result = await require('../services/activity-center').getTravelActivity();
                    break;
                case 'getTravelMap':
                    result = await require('../services/activity-center').getTravelMap();
                    break;
                case 'getTravelDiaries':
                    result = await require('../services/activity-center').getTravelDiaries();
                    break;
                case 'getTravelPass':
                    result = await require('../services/activity-center').getTravelPass();
                    break;
                case 'getTravelCardHolders':
                    result = await require('../services/activity-center').getTravelCardHolders(...args);
                    break;
                case 'unlockTravelPass':
                    result = await require('../services/activity-center').unlockTravelPass(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'claimTravelPass':
                    result = await require('../services/activity-center').claimTravelPass(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'placeTravelItem':
                    result = await require('../services/activity-center').placeTravelItem(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'sendTravelInvite':
                    result = await require('../services/activity-center').sendTravelInvite(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'claimTravelInitialItem':
                    result = await require('../services/activity-center').claimTravelInitialItem(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'claimTravelLetter':
                    result = await require('../services/activity-center').claimTravelLetter(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'claimTravelSettle':
                    result = await require('../services/activity-center').claimTravelSettle(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'buyTravelFood':
                    result = await require('../services/activity-center').buyTravelFood(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'unlockTravelCard':
                    result = await require('../services/activity-center').unlockTravelCard(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'withdrawTravelDog':
                    result = await require('../services/activity-center').withdrawTravelDog(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'deployTravelDog':
                    result = await require('../services/activity-center').deployTravelDog(process.env.FARM_ACCOUNT_ID, ...args);
                    break;
                case 'getCloseFriendOverview':
                    result = await require('../services/close-friend').getCloseFriendOverview({ force: args[0] === true });
                    break;
                case 'applyCloseFriend':
                    result = await require('../services/close-friend').applyCloseFriend(...args);
                    break;
                case 'acceptCloseFriend':
                    result = await require('../services/close-friend').acceptCloseFriend(...args);
                    break;
                case 'rejectCloseFriend':
                    result = await require('../services/close-friend').rejectCloseFriend(...args);
                    break;
                case 'dissolveCloseFriend':
                    result = await require('../services/close-friend').dissolveCloseFriend(...args);
                    break;
                case 'setCloseFriendRemark':
                    result = await require('../services/close-friend').setCloseFriendRemark(...args);
                    break;
                case 'claimCloseFriendReward':
                    result = await require('../services/close-friend').claimCloseFriendReward(...args);
                    break;
                case 'markCloseFriendInteractionsViewed':
                    result = await require('../services/close-friend').markInteractionsViewed(...args);
                    break;
                case 'markCloseFriendApplicationsViewed':
                    result = await require('../services/close-friend').markApplicationsViewed(...args);
                    break;
                case 'getRareShop':
                    result = await require('../services/rare-shop').getShopInfo(...args);
                    break;
                case 'purchaseRareShop':
                    result = await require('../services/rare-shop').buySlot(...args);
                    break;
                case 'getFriendRankings':
                    result = await require('../services/friend-rankings').getFriendRankings();break;
                case 'readNextRankingCareers':
                    result = await require('../services/friend-rankings').readNextRankingCareers();break;
                case 'getSchedulers':
                    await persistRoutineSnapshot();
                    result = getSchedulerRegistrySnapshot();
                    break;
                default:
                    error = 'Unknown method';
                }
            };
            await runExclusiveAutomationTask(`api:${method}`, () => journalMethods.has(method)
                ? require('../utils/operation-receipt').runTrackedTask(process.env.FARM_ACCOUNT_ID, method, executeApi) : executeApi());
        }
    } catch (e: any) {
        error = {
            message: String(e?.message || e || 'Worker API error'),
            code: e?.code,
            errorMessage: e?.errorMessage ?? e?.error_message,
            name: String(e?.name || 'Error'),
        };
    }

    sendToMaster({ type: 'api_response', id, result, error });
}

async function getDailyGiftOverview(propagateErrors: boolean = false, cachedOnly: boolean = false): Promise<any> {
    const auto = getAutomation() || {};
    const task = !cachedOnly && getTaskDailyStateLikeApp
        ? await getTaskDailyStateLikeApp(propagateErrors)
        : (getTaskClaimDailyState ? getTaskClaimDailyState() : { doneToday: false, lastClaimAt: 0 });
    const growthTask = !cachedOnly && getGrowthTaskStateLikeApp
        ? await getGrowthTaskStateLikeApp(propagateErrors)
        : { doneToday: false, completedCount: 0, totalCount: 0, tasks: [] };
    const email = getEmailDailyState ? getEmailDailyState() : { doneToday: false, lastCheckAt: 0 };
    const free = getFreeGiftDailyState ? getFreeGiftDailyState() : { doneToday: false, lastClaimAt: 0 };
    const share = getShareDailyState ? getShareDailyState() : { doneToday: false, lastClaimAt: 0 };
    const vip = getVipDailyState ? getVipDailyState() : { doneToday: false, lastClaimAt: 0 };
    const month = getMonthCardDailyState ? getMonthCardDailyState() : { doneToday: false, lastClaimAt: 0 };

    return {
        date: getSystemDateKey(),
        timeZone: CONFIG.timeZone,
        tasks: Array.isArray(task.tasks) ? task.tasks : [],
        growth: {
            key: 'growth_task',
            label: '成长任务',
            doneToday: !!growthTask.doneToday,
            completedCount: Number(growthTask.completedCount || 0),
            totalCount: Number(growthTask.totalCount || 0),
            currentTask: growthTask.currentTask || null,
            tasks: Array.isArray(growthTask.tasks) ? growthTask.tasks : [],
        },
        ranch: require('../services/ranch/daily').getOverview(!!auto.ranch_task, !!auto.ranch_share, !!auto.ranch_daily_benefit),
        gifts: [
            {
                key: 'task_claim',
                label: '每日任务',
                enabled: !!auto.task,
                doneToday: !!task.doneToday,
                lastAt: Number(task.lastClaimAt || 0),
                completedCount: Number(task.completedCount || 0),
                totalCount: Number(task.totalCount || 3),
            },
            // 以下功能默认启用，enabled 固定为 true
            {
                key: 'email_rewards',
                label: '邮箱奖励',
                enabled: true,
                doneToday: email.doneToday,
                lastAt: email.lastCheckAt,
                nextAt: email.nextCheckAt,
                scheduledHour: email.scheduledHour,
                result: email.result,
                lastError: email.lastError,
            },
            { key: 'mall_free_gifts', label: '商城免费礼包', enabled: true, doneToday: !!free.doneToday, lastAt: Number(free.lastClaimAt || 0) },
            {
                key: 'daily_share',
                label: '分享礼包',
                enabled: true,
                mode: 'auto_claim',
                doneToday: !!share.doneToday,
                checkedToday: !!share.checkedToday,
                checkStatus: String(share.checkStatus || 'unchecked'),
                canShare: typeof share.canShare === 'boolean' ? share.canShare : null,
                lastAt: Number(share.lastClaimAt || share.lastCheckAt || 0),
            },
            {
                key: 'vip_daily_gift',
                label: '会员礼包',
                enabled: true,
                doneToday: !!vip.doneToday,
                lastAt: Math.max(Number(vip.lastClaimAt || 0), Number(vip.lastCheckAt || 0)),
                isVip: typeof vip.isVip === 'boolean' ? vip.isVip : null,
                hasGift: typeof vip.hasGift === 'boolean' ? vip.hasGift : null,
                canClaim: typeof vip.canClaim === 'boolean' ? vip.canClaim : null,
                result: vip.result || '',
                lastError: vip.lastError || '',
            },
            {
                key: 'month_card_gift',
                label: '月卡礼包',
                enabled: true,
                doneToday: !!month.doneToday,
                lastAt: Number(month.lastClaimAt || month.lastCheckAt || 0),
                hasCard: Object.hasOwn(month, 'hasCard') ? !!month.hasCard : undefined,
                hasClaimable: Object.hasOwn(month, 'hasClaimable') ? !!month.hasClaimable : undefined,
                result: month.result || '',
            },
        ],
    };
}

let nextRoutineSnapshotAt = 0;
async function persistRoutineSnapshot(): Promise<void> {
    if (!loginReady || !process.env.FARM_ACCOUNT_ID) return;
    const snapshot = await getDailyGiftOverview(false, true);
    require('../models/routine-snapshots').saveRoutineSnapshot(process.env.FARM_ACCOUNT_ID, snapshot);
}

function syncStatus(force: boolean = false): void {
    if (!process.send && !parentPort) return;

    const userState = getUserState();
    const ws = getWs();
    const connected = !!(loginReady && ws && ws.readyState === 1);

    let expProgress: any = null;
    const level = (userState.level ?? statusData.level ?? 0);
    const exp = (userState.exp ?? statusData.exp ?? 0);

    if (level > 0 && exp >= 0) {
        expProgress = getLevelExpProgress(level, exp);
    }

    const limits = require('../services/friend').getOperationLimits();
    const fullStats = require('../services/stats').getStats(statusData, userState, connected, limits);
    const nowMs = Date.now();
    const farmRemainSec = Math.max(0, Math.ceil((Number(nextFarmRunAt || 0) - nowMs) / 1000));
    const friendDeadline = nextFriendDeadline();
    const friendRemainSec = Number.isFinite(friendDeadline) ? Math.max(0, Math.ceil((friendDeadline - nowMs) / 1000)) : 0;
    const visitStrategy = require('../services/friend/visit-strategy');
    const friendQuiet = !!visitStrategy.inFriendQuietHours();
    const farmQuiet = !!visitStrategy.inFarmQuietHours();
    fullStats.nextChecks = {
        farmRemainSec,
        helpRemainSec: friendRemainSec,
        stealRemainSec: friendRemainSec,
        friendRemainSec,
        farmQuiet,
        friendQuiet,
        helpQuiet: friendQuiet,
        stealQuiet: friendQuiet,
    };

    fullStats.ranchNextChecks = connected ? ranchAutomation.getPatrolStatus(ranchDeferredUntil) : null;
    fullStats.automation = getAutomation();
    const mapleEnabled = ['maple_auto_share', 'maple_auto_claim_seeds', 'maple_auto_claim_commission']
        .some(key => fullStats.automation[key] === true);
    const mapleDoneToday = lastMapleShareDate === getSystemDateKey() && fullStats.automation.maple_auto_claim_commission !== true;
    const maplePaused = automationIsPaused();
    fullStats.automationPausedUntil = maplePaused ? automationPausedUntil : 0;
    fullStats.mapleTask = {
        ...mapleTaskStatus,
        state: !connected ? 'offline'
            : !mapleEnabled ? 'disabled'
                : maplePaused ? 'paused'
                    : mapleShareQueued ? 'running'
                        : mapleDoneToday ? 'done' : 'waiting',
        nextCheckAt: !connected || !mapleEnabled ? null
            : maplePaused ? automationPausedUntil
                : mapleDoneToday || !nextMapleShareCheckAt ? null : nextMapleShareCheckAt,
    };
    fullStats.preferredSeed = getPreferredSeed();
    fullStats.levelProgress = expProgress;
    fullStats.levelForecast = require('../services/level-forecast').getLevelForecast(
        userState, expProgress, fullStats, fullStats.automation, farmQuiet,
    );
    if (connected && !noticeQueued && Date.now() >= nextNoticeAt && (getAutomation().daily_report || getAutomation().activity_deadline_notify)) {
        noticeQueued=true;nextNoticeAt=Date.now()+10*60_000;
        const generation = runtimeGeneration;
        void require('../services/routine-notices').buildRoutineNotices(getAutomation(),fullStats)
            .then((candidates:any[])=>{
                if (!loginReady || generation !== runtimeGeneration) return;
                const options = getAutomation();
                for (const candidate of candidates) {
                    if (candidate.type === 'dailyReport' && !options.daily_report) continue;
                    if (candidate.type === 'activityDeadline' && !options.activity_deadline_notify) continue;
                    sendToMaster({type:'push_notify',candidates:[candidate]});
                }
            })
            .catch(()=>{}).finally(()=>{noticeQueued=false;});
    }
    if (connected && Date.now() >= nextRoutineSnapshotAt) {
        nextRoutineSnapshotAt = Date.now() + 30_000;
        void persistRoutineSnapshot().catch(() => logWarn('任务', '日常任务状态保存失败，请检查本地数据库', {module:'task',event:'任务状态保存'}));
    }
    fullStats.configRevision = appliedConfigRevision;
    if (!force && require('../models/runtime-preferences').readRuntimePreferences().lowMemory && Date.now()-lastStatusSentAt<30_000) return;
    const hash = JSON.stringify(fullStats);
    const now = Date.now();
    if (force || hash !== lastStatusHash || now - lastStatusSentAt > 8000) {
        lastStatusHash = hash;
        lastStatusSentAt = now;
        sendToMaster({ type: 'status_sync', data: fullStats });
    }
}
