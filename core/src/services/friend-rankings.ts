export {};
const {getFriendsList}=require('./friend/visit-strategy');
const {getCareerInfo}=require('./career');
const {networkEvents}=require('../utils/network');
const careers=new Map<string,{at:number,value:any}>();
async function getFriendRankings() {
    const friends=await getFriendsList(false,'normal',true);
    const now=Date.now();
    for(const [gid,entry] of careers)if(now-entry.at>3600_000)careers.delete(gid);
    return {source:'current-account-friends',fetchedAt:now,rows:friends.map((f:any)=>({gid:String(f.gid),name:f.name,avatarUrl:f.avatarUrl,level:f.level,gold:f.goldKnown===false?null:f.gold,career:careers.get(String(f.gid))?.value||null})),careerLoaded:friends.filter((f:any)=>careers.has(String(f.gid))).length};
}
async function readNextRankingCareers() {
    const state=await getFriendRankings();
    const rows=state.rows.filter((r:any)=>!r.career).slice(0,5);
    const failures:string[]=[];
    // Small batches only; never perform a full friend crawl as a side effect of opening a page.
    await Promise.all(rows.map(async(r:any)=>{
        try {const value=await getCareerInfo(Number(r.gid));careers.set(r.gid,{at:Date.now(),value});}
        catch {failures.push(r.gid);}
    }));
    return {...await getFriendRankings(),failed:failures};
}
networkEvents.on('disconnected',()=>careers.clear());
module.exports={getFriendRankings,readNextRankingCareers};
