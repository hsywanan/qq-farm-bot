import { animalMap, cubMap } from './ranch-animals';

const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_prefer_giant_cubs: false,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_feed_normal: true,
    ranch_feed_normal_stage: 'longest' as RanchFeedStage,
    ranch_feed_organic: true,
    ranch_feed_organic_stage: 'near_harvest' as RanchFeedStage,
    ranch_clean: true,
    ranch_stroke: true,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_check_minutes: 5, // 兼容旧配置
    ranch_check_min_seconds: 300,
    ranch_check_max_seconds: 300,
    ranch_friend_check_min_seconds: 300,
    ranch_friend_check_max_seconds: 300,
    ranch_quiet_enabled: false,
    ranch_quiet_start: '01:00',
    ranch_quiet_end: '07:30',
    ranch_quiet_continue_own: true,
    ranch_stocking_delay_seconds: 0,
    ranch_steal_delay_seconds: 0,
    ranch_strategy: 'level' as 'level' | 'preferred' | 'rotation' | 'bag_priority',
    ranch_bag_fallback: 'level' as 'level' | 'preferred' | 'rotation',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_rotation: [] as number[],
    ranch_shed_rotation: [] as number[],
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key =>
    !key.startsWith('ranch_quiet_') && typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');

const PATROL_INTERVAL_FIELDS = [
    ['ranch_check_min_seconds', 'ranch_check_max_seconds'],
    ['ranch_friend_check_min_seconds', 'ranch_friend_check_max_seconds'],
] as const;

export function ranchPatrolBounds(auto: Partial<RanchAutomationConfig>, friends = false): [number, number] {
    const [min, max] = PATROL_INTERVAL_FIELDS[friends ? 1 : 0];
    const legacy = (auto.ranch_check_minutes ?? 5) * 60;
    return [auto[min] ?? legacy, auto[max] ?? legacy];
}

export function ranchQuietMinutesRemaining(auto: RanchAutomationConfig, clockMinutes: number): number {
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const start = minutes(auto.ranch_quiet_start);
    const end = minutes(auto.ranch_quiet_end);
    if (start === end) return Infinity;
    const quiet = start < end ? clockMinutes >= start && clockMinutes < end : clockMinutes >= start || clockMinutes < end;
    return quiet ? (end - clockMinutes + 1440) % 1440 : 0;
}

export function assertRanchPatrolIntervals(auto: Partial<RanchAutomationConfig>): void {
    for (const friends of [false, true]) {
        const [min, max] = ranchPatrolBounds(auto, friends);
        if (min > max)
            throw Object.assign(new Error(`${friends ? '好友牧场' : '牧场'}巡查最小秒数不能大于最大秒数`), { code: 'INVALID_CONFIG' });
    }
}
export const RANCH_ANIMAL_OPTIONS = [...animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback') {
        const allowed = key === 'ranch_strategy' ? ['level', 'preferred', 'rotation', 'bag_priority'] : ['level', 'preferred', 'rotation'];
        if (!allowed.includes(String(value))) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_rotation' || key === 'ranch_shed_rotation') {
        const housing = key === 'ranch_coop_rotation' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => !RANCH_ANIMAL_OPTIONS.some(animal => animal.kind === housing && animal.value === id))) {
            throw Object.assign(new Error(`${housing}的轮养顺序包含不适用的动物`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (PATROL_INTERVAL_FIELDS.some(pair => pair.some(field => field === key))
        || key === 'ranch_stocking_delay_seconds' || key === 'ranch_steal_delay_seconds') {
        const number = value === null || value === '' ? NaN : Number(value);
        const patrol = key.endsWith('_max_seconds') || key.endsWith('_min_seconds');
        const min = patrol ? 20 : 0;
        const max = patrol ? 3600 : key === 'ranch_stocking_delay_seconds' ? 60 : 300;
        if (!Number.isInteger(number) || number < min || number > max)
            throw Object.assign(new Error(`${patrol ? '牧场巡查间隔' : '牧场操作延迟'}必须是 ${min}–${max} 的整数秒`), { code: 'INVALID_CONFIG' });
        return number;
    }
    if (key === 'ranch_quiet_start' || key === 'ranch_quiet_end') {
        if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
            throw Object.assign(new Error('牧场静默时间必须为 HH:mm'), { code: 'INVALID_CONFIG' });
        return value;
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}

export const RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: 'ranch_market_organic_poop',
    1008: 'ranch_market_organic_pinecone',
} as const;
export const RANCH_MARKET_SWITCH_KEYS = Object.values(RANCH_MARKET_SWITCH_BY_CURRENCY);

export function migrateRanchAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (result.ranch_check_minutes !== undefined) {
        const seconds = Number(normalizeRanchSetting('ranch_check_minutes', result.ranch_check_minutes)) * 60;
        for (const field of PATROL_INTERVAL_FIELDS.flat())
            result[field] ??= seconds;
    }
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of RANCH_MARKET_SWITCH_KEYS) {
            if (result[key] === undefined) result[key] = result.ranch_market_organic;
        }
    }
    return result;
}

export function isRanchMarketEnabled(input: Partial<RanchAutomationConfig>): boolean {
    return RANCH_MARKET_SWITCH_KEYS.some(key => (input[key] ?? input.ranch_market_organic) === true);
}
