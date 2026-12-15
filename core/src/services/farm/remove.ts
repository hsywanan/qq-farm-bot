const { getAllLands, getLivingPlantRemovalRemaining, removePlant } = require('./api');
const { analyzeLands } = require('./land-analysis');
const { getUserState } = require('../../utils/network');
const { toNum, log } = require('../../utils/utils');

function hasPlant(land: any): boolean {
    return toNum(land?.plant?.id) > 0 || !!land?.plant?.phases?.length;
}

export async function removeSelectedFarmPlants(selection: unknown) {
    if (!Array.isArray(selection) || !selection.length || !selection.every(id => Number.isSafeInteger(id) && id > 0)) {
        throw new Error('请选择要铲除作物的地块');
    }
    const ids: number[] = [...new Set<number>(selection)];
    const removed: number[] = [];
    let snapshot = await getAllLands();
    let remaining: number | null = getLivingPlantRemovalRemaining(snapshot.operation_limits);

    function plannedPlots(targets: number[]) {
        const plots = new Map<number, any>(snapshot.lands.map((land: any) => [toNum(land.id), land]));
        const status = analyzeLands(snapshot.lands, false, getUserState().gid);
        const dead = new Set<number>(status.dead);
        const planted = new Set<number>([...status.dead, ...status.growing, ...status.harvestable]);
        return targets.map(id => {
            const land = plots.get(id);
            const master = toNum(land?.master_land_id);
            if (!land?.unlocked || !planted.has(id) || (master && master !== id)) {
                throw new Error(`土地 #${id} 已变动，请刷新后重新选择`);
            }
            return { id, living: !dead.has(id) };
        });
    }

    const limitMessage = (count: number) => `今日未枯萎作物铲除次数不足（剩余 ${count} 次）`;
    const planned = plannedPlots(ids);
    if (remaining !== null && planned.filter(land => land.living).length > remaining) {
        throw new Error(limitMessage(remaining));
    }

    let message = '';
    for (const id of ids) {
        try {
            const [plot] = plannedPlots([id]);
            if (plot.living && remaining === 0) throw new Error(limitMessage(remaining));
            const reply = await removePlant([id]);
            snapshot = await getAllLands();
            const current = snapshot.lands.find((land: any) => toNum(land.id) === id);
            if (!current?.unlocked || hasPlant(current)) {
                throw new Error(`未确认土地 #${id} 已铲除，请刷新后检查`);
            }
            removed.push(id);
            log('铲除', `已铲除土地 #${id} 的作物`, { module: 'farm', event: '铲除植物', result: 'ok', landId: id });
            if (plot.living && remaining !== null) remaining = Math.max(0, remaining - 1);
            for (const limits of [reply.operation_limits, snapshot.operation_limits]) {
                const reported = getLivingPlantRemovalRemaining(limits);
                if (reported !== null) remaining = remaining === null ? reported : Math.min(remaining, reported);
            }
        } catch (error: any) {
            message = error?.errorMessage || error?.message || '铲除结果暂无法确认，请刷新土地';
            break;
        }
    }
    return { hadWork: removed.length > 0, actions: removed.length ? [`铲除 ${removed.length} 株`] : [], removed, message };
}
