export {};
const {getActivityWindows}=require('./activity-windows');
const {getSystemDateKey,getSystemClockMinutes,getServerTimeSec}=require('../utils/utils');
/** Notices are deduplicated persistently by the panel inbox, rather than process-local timers. */
async function buildRoutineNotices(options:any,stats:any) {
    const day=getSystemDateKey();
    const candidates:any[]=[];
    if(options.daily_report && getSystemClockMinutes()>=Number(options.daily_report_hour ?? 21)*60) {
        const farm=stats.operations||{},ranch=stats.ranchOperations||{};
        candidates.push({type:'dailyReport',dedupeKey:`daily-report:${day}`,title:`${day} 运行日报`,content:
            `农场：收获 ${farm.harvest||0}、种植 ${farm.plant||0}、偷取 ${farm.steal||0}、帮忙 ${farm.helpFarming||0}。\n牧场：收获 ${ranch.harvest||0}、偷取 ${ranch.steal||0}、帮忙 ${ranch.helpFarming||0}。\n本次运行新增经验 ${stats.sessionExpGained||0}，金币净变动 ${stats.sessionGoldGained||0}。`});
    }
    if(options.activity_deadline_notify) {
        const now=getServerTimeSec();
        const windows=await getActivityWindows();
        for(const entry of windows)if(entry.endTime>now && entry.endTime-now<=86400 && entry.name)
            candidates.push({type:'activityDeadline',dedupeKey:`activity-end:${entry.id}:${entry.endTime}`,title:'活动即将结束',content:`${entry.name} 将于 ${new Date(entry.endTime*1000).toLocaleString('zh-CN',{timeZone:require('../config/config').CONFIG.timeZone})} 结束，请及时处理剩余兑换和奖励。`});
    }
    return candidates;
}
module.exports={buildRoutineNotices};
