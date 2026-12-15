import type { ActivityWindow } from '../../config/sell-conditions';

const activitySeeds = new Map<number, readonly string[]>([
    [20307, ['2026111708', '2026111707']], // 以薯换福 · 红薯种子
]);

export type ActivitySeedGuard = (seedId: number) => string | null;

export function createActivitySeedGuard(
    settings: { farm_keep_activity_seeds?: boolean; farm_activity_seed_deadline?: boolean },
    windows: readonly ActivityWindow[],
    now: () => number,
    growTime: (seedId: number) => number,
): ActivitySeedGuard {
    return seedId => {
        const ids = activitySeeds.get(seedId);
        if (!ids) return null;
        if (settings.farm_keep_activity_seeds) return '保留活动种子';
        if (!settings.farm_activity_seed_deadline) return null;
        const time = now();
        const ends = windows.filter(window => ids.includes(String(window.id)) && window.beginTime > 0
            && window.beginTime <= time && window.endTime > time).map(window => window.endTime);
        if (!ends.length) return '活动未开放或截止时间未确认';
        const duration = growTime(seedId);
        if (!Number.isFinite(duration) || duration <= 0) return '作物成熟时间未确认';
        return time + duration >= Math.min(...ends) ? '预计活动结束前无法成熟' : null;
    };
}
