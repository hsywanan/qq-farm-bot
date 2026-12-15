import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const {getDataDir,getResourceRoot}=require('../config/runtime-paths');
const {writeJsonFileAtomic}=require('./json-db');
const decoder=require('./resource-decoder');
const ORIGIN='https://cdn-resource.nqf.qq.com/release/';
const root=()=>path.join(getDataDir(),'official-resources');
let busy=false;
export function resourceStatus() {
    const pointer=path.join(root(),'active.json');
    const state=fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,'utf8')):{active:'builtin',previous:null};
    return {...state,busy};
}
export async function checkOfficialResources(bundleVersion:unknown) {
    if(typeof bundleVersion!=='string'||!/^[a-zA-Z0-9_-]{3,64}$/.test(bundleVersion))throw new Error('请填写官方 mainscene 资源版本号');
    const manifest=await decoder.downloadJson(`${ORIGIN}remote/mainscene/config.${bundleVersion}.json`,10*1024*1024);
    const resources=decoder.resolveResources(manifest,ORIGIN,'mainscene',bundleVersion);
    if(resources.length<8||resources.length>500)throw new Error('官方资源清单数量异常');
    const version=createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
    return {bundleVersion,version,count:resources.length,available:resourceStatus().active!==version};
}
export async function installOfficialResources(bundleVersion:unknown,expectedVersion:unknown,canInstall:()=>boolean) {
    if(busy)throw new Error('已有资源操作正在执行');
    busy=true;
    let stage='';
    try {
        if(!canInstall())throw new Error('请先停止所有游戏账号，再安装资源');
        const checked=await checkOfficialResources(bundleVersion);
        if(checked.version!==expectedVersion)throw new Error('资源清单已变化，请重新检查后确认');
        if(!checked.available)return resourceStatus();
        const manifest=await decoder.downloadJson(`${ORIGIN}remote/mainscene/config.${bundleVersion}.json`,10*1024*1024);
        if(createHash('sha256').update(JSON.stringify(manifest)).digest('hex')!==checked.version)throw new Error('下载期间资源清单已变化');
        const resources=decoder.resolveResources(manifest,ORIGIN,'mainscene',bundleVersion);
        const old=resourceStatus();
        fs.mkdirSync(root(),{recursive:true});stage=path.join(root(),`.stage-${randomUUID()}`);
        const source=old.active==='builtin'?path.join(getResourceRoot(),'gameConfig'):path.join(root(),old.active);
        await fs.promises.cp(source,stage,{recursive:true,errorOnExist:true,force:false});
        const configs=new Map<string,any>();
        let next=0;
        const workers=Array.from({length:4},async()=>{
            while(next<resources.length){
                const resource=resources[next++];
                if(new URL(resource.url).origin!==new URL(ORIGIN).origin)throw new Error('资源下载来源不属于官方 CDN');
                const payload=await decoder.downloadJson(resource.url,32*1024*1024);
                const text=decoder.extractTextAsset(payload,resource.assetName);
                const data=decoder.decodeConfig(text.text,resource.path);
                configs.set(resource.path,data);
            }
        });
        const results=await Promise.allSettled(workers);
        const failed=results.find(r=>r.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
        decoder.validateSelectedConfigs(new Map(decoder.SELECTED_RESOURCES.map((r:any)=>[r.name,configs.get(r.path)])));
        for(const resource of resources){
            let relative=resource.outputRelative;
            if(!resource.selected && /^[A-Za-z0-9_-]+$/.test(resource.assetName)) {
                if(fs.existsSync(path.join(source,'ranch',resource.assetName+'.json')))relative=path.join('ranch',resource.assetName+'.json');
                else if(fs.existsSync(path.join(source,resource.assetName+'.json')))relative=resource.assetName+'.json';
            }
            const target=path.resolve(stage,relative);
            if(!target.startsWith(path.resolve(stage)+path.sep))throw new Error('资源文件路径无效');
            fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(configs.get(resource.path))+'\n');
        }
        fs.writeFileSync(path.join(stage,'OfficialResourceVersion.json'),JSON.stringify(checked));
        if(!canInstall())throw new Error('账号已启动，资源未切换；请停止账号后重新安装');
        const destination=path.join(root(),checked.version);
        if(!fs.existsSync(destination))await fs.promises.rename(stage,destination);
        else await fs.promises.rm(stage,{recursive:true,force:true});
        stage='';
        if(!canInstall())throw new Error('账号已启动，资源未切换');
        writeJsonFileAtomic(path.join(root(),'active.json'),{active:checked.version,previous:old.active,installedAt:Date.now(),bundleVersion});
        return {...resourceStatus(),restartRequired:true};
    } finally {
        if(stage && path.resolve(stage).startsWith(path.resolve(root())+path.sep))await fs.promises.rm(stage,{recursive:true,force:true});
        busy=false;
    }
}
export function rollbackOfficialResources(canInstall:()=>boolean) {
    if(busy||!canInstall())throw new Error('请等待资源操作结束并停止全部游戏账号');
    const current=resourceStatus();
    if(!current.previous)throw new Error('暂无可以回滚的资源版本');
    if(current.previous!=='builtin'&&!/^[a-f0-9]{64}$/.test(current.previous))throw new Error('回滚版本无效');
    if(current.previous!=='builtin'&&!fs.existsSync(path.join(root(),current.previous)))throw new Error('回滚资源不存在');
    writeJsonFileAtomic(path.join(root(),'active.json'),{active:current.previous,previous:current.active,installedAt:Date.now()});
    return {...resourceStatus(),restartRequired:true};
}
