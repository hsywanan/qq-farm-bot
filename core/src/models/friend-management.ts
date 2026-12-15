import { randomUUID } from 'node:crypto';
import { withPanelDatabase } from './panel-database';
const { getDataFile } = require('../config/runtime-paths');
export interface FriendManagement {
    stealBlockedGids: string[];
    stealQuietHours: {enabled:boolean,start:string,end:string};
    pool: string[];
    groups: Array<{id:string,name:string,gids:string[]}>;
}
const defaults = (): FriendManagement => ({stealBlockedGids:[],stealQuietHours:{enabled:false,start:'23:00',end:'07:00'},pool:[],groups:[]});
function database<T>(fn: (db:any)=>T):T { return withPanelDatabase(getDataFile('panel-users.json'),db=>{db.exec('CREATE TABLE IF NOT EXISTS friend_management (account TEXT PRIMARY KEY, payload TEXT NOT NULL)');return fn(db);}); }
function gids(input: unknown): string[] {
    if (!Array.isArray(input) || input.length > 5000 || input.some(x=>typeof x!=='string' || !/^[1-9]\d{0,18}$/.test(x))) throw new Error('好友 GID 列表无效，最多 5000 项');
    return [...new Set(input)];
}
export function validateFriendManagement(input:any): FriendManagement {
    if (!input || typeof input!=='object') throw new Error('好友配置无效');
    const quiet = input.stealQuietHours;
    if (!quiet || typeof quiet.enabled!=='boolean' || ![quiet.start,quiet.end].every(t=>typeof t==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('静默时间应为 00:00 至 23:59');
    if (!Array.isArray(input.groups) || input.groups.length>50) throw new Error('好友分组最多 50 个');
    const groups = input.groups.map((g:any)=>{
        if (typeof g.name!=='string' || !g.name.trim() || g.name.trim().length>30) throw new Error('分组名需为 1 至 30 个字');
        if (g.id && (typeof g.id!=='string' || !/^[a-f0-9-]{36}$/.test(g.id))) throw new Error('分组标识无效');
        return {id:g.id || randomUUID(),name:g.name.trim(),gids:gids(g.gids)};
    });
    if (new Set(groups.map((g:any)=>g.id)).size!==groups.length) throw new Error('分组标识不能重复');
    return {stealBlockedGids:gids(input.stealBlockedGids),stealQuietHours:{enabled:quiet.enabled,start:quiet.start,end:quiet.end},pool:gids(input.pool),groups};
}
export function getFriendManagement(account:string):FriendManagement {
    return database(db=>{const row=db.get('SELECT payload FROM friend_management WHERE account=?',[account]);return row?validateFriendManagement(JSON.parse(row.payload)):defaults();});
}
export function saveFriendManagement(account:string,input:unknown):FriendManagement {
    const config=validateFriendManagement(input);
    database(db=>db.run('INSERT INTO friend_management(account,payload) VALUES(?,?) ON CONFLICT(account) DO UPDATE SET payload=excluded.payload',[account,JSON.stringify(config)]));
    return config;
}
export function isStealBlocked(config:FriendManagement,gid:string,clockMinutes:number):boolean {
    if (config.stealBlockedGids.includes(gid)) return true;
    const q=config.stealQuietHours;
    if (!q.enabled) return false;
    const minutes=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3));
    const start=minutes(q.start),end=minutes(q.end);
    return start===end || (start<end?clockMinutes>=start&&clockMinutes<end:clockMinutes>=start||clockMinutes<end);
}
