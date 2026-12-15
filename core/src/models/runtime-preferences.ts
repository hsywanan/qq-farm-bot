import { withPanelDatabase } from './panel-database';
const {getDataFile}=require('../config/runtime-paths');
interface Preferences {lowMemory:boolean}
let cache:{value:Preferences,at:number}|null=null;
export function readRuntimePreferences():Preferences {
    if(cache && Date.now()-cache.at<5000)return {...cache.value};
    const value=withPanelDatabase(getDataFile('panel-users.json'),db=>{
        const row=db.get("SELECT metadata FROM panel_meta WHERE section='runtime-preferences'");
        return {lowMemory:row?JSON.parse(String(row.metadata)).lowMemory===true:false};
    });
    cache={value,at:Date.now()};return {...value};
}
export function saveRuntimePreferences(input:any):Preferences {
    if(!input || typeof input.lowMemory!=='boolean')throw new Error('运行模式无效');
    const value={lowMemory:input.lowMemory};
    withPanelDatabase(getDataFile('panel-users.json'),db=>db.run("INSERT INTO panel_meta(section,revision,metadata) VALUES('runtime-preferences',1,?) ON CONFLICT(section) DO UPDATE SET revision=revision+1,metadata=excluded.metadata",[JSON.stringify(value)]));
    cache={value,at:Date.now()};return {...value};
}
