// Growth task IDs verified against the Task and Plant tables.
// https://github.com/XooUooX/QQ-Farm-Bot/blob/main/core/src/gameConfig/GrowthPlantingTasks.json
const growthPlantingTasks = new Map<number, readonly [seedId: number, total: number]>([
    [100003, [20003, 6]],
    [100008, [20059, 6]],
    [100013, [20065, 6]],
    [100019, [20064, 7]],
    [100025, [20060, 7]],
    [100031, [20061, 8]],
    [100036, [20004, 8]],
    [100042, [20066, 9]],
    [100046, [20005, 9]],
]);

export function getGrowthPlantingNeeds(tasks: readonly any[]): Map<number, number> {
    const needs = new Map<number, number>();
    for (const task of tasks) {
        const definition = growthPlantingTasks.get(Number(task.id));
        if (!definition || task.is_unlocked !== true || task.is_claimed === true) continue;
        const [seedId, expectedTotal] = definition;
        const total = Number(task.total_progress);
        const progress = Number(task.progress ?? 0);
        if (total !== expectedTotal || !Number.isSafeInteger(progress) || progress < 0 || progress >= total) continue;
        needs.set(seedId, Math.max(needs.get(seedId) ?? 0, total - progress));
    }
    return needs;
}
