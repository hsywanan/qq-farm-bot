export {};
const { getSolarCalendar, operateSolarCalendar } = require('./solar-calendar');
const { runTrackedTask } = require('../utils/operation-receipt');
const { log } = require('../utils/utils');
/** Always refresh authoritative state before each action; never guess a missing answer. */
async function runSolarAutomation(getOptions: () => any, canRun: () => boolean): Promise<void> {
    if (!canRun()) return;
    let state = await getSolarCalendar();
    for (const item of state.events) {
        if (!canRun()) return;
        const options = getOptions();
        if (options.solar_auto_claim && item.canClaim) {
            await runTrackedTask(process.env.FARM_ACCOUNT_ID, `solar:claim:${item.id}`, () => operateSolarCalendar('claim', {id:item.id},()=>canRun()&&getOptions().solar_auto_claim));
            log('任务', `已领取${item.name}节令奖励`, {module:'task',event:'节令自动领奖'});
        }
        if (!canRun() || !getOptions().solar_auto_answer) continue;
        state = await getSolarCalendar();
        const current = state.events.find((v: any) => v.id === item.id);
        if (!current?.canAnswer || current.answerIndex === null || current.wrongOptions.includes(current.answerIndex)) continue;
        const result = await runTrackedTask(process.env.FARM_ACCOUNT_ID, `solar:answer:${item.id}`, () => operateSolarCalendar('answer', {id:item.id, optionIndex:current.answerIndex, expectedQuestion:current.question},()=>canRun()&&getOptions().solar_auto_answer));
        log('任务', `${item.name}自动答题${result.correct ? '完成' : '未答对，已停止本日重试'}`, {module:'task',event:'节令自动答题'});
    }
    if (!canRun() || !getOptions().solar_auto_claim) return;
    state = await getSolarCalendar();
    for (const season of state.seasons) {
        if (!canRun() || !getOptions().solar_auto_claim) return;
        if (season.canClaim) await runTrackedTask(process.env.FARM_ACCOUNT_ID, `solar:season:${season.id}`, () => operateSolarCalendar('season', {id:season.id},()=>canRun()&&getOptions().solar_auto_claim));
    }
}
module.exports = {runSolarAutomation};
