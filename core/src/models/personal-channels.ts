import { withPanelDatabase } from './panel-database';
import { openPanelSecret, sealPanelSecret } from './panel-secrets';
const {getDataFile}=require('../config/runtime-paths');
export const PERSONAL_CHANNELS = ['pushplus','serverchan','bark','telegram','wecombot','dingtalk','feishu'] as const;
interface Channel {channel:string,enabled:boolean,qrImages:boolean,token:string,endpoint:string,secret:string}
function database<T>(fn:(db:any)=>T):T {return withPanelDatabase(getDataFile('panel-users.json'),db=>{db.exec('CREATE TABLE IF NOT EXISTS personal_channels (owner TEXT PRIMARY KEY, payload TEXT NOT NULL)');return fn(db);});}
export function readPersonalChannels(owner:string):Channel[] {
    return database(db=>{const row=db.get('SELECT payload FROM personal_channels WHERE owner=?',[owner]);return row?JSON.parse(openPanelSecret(row.payload,`channels:${owner}`)):[];});
}
export function hasPersonalChannelConfiguration(owner:string):boolean {
    return database(db=>!!db.get('SELECT owner FROM personal_channels WHERE owner=?',[owner]));
}
export function migrateLegacyPersonalChannel(owner:string, token:string):void {
    if (!token || hasPersonalChannelConfiguration(owner)) return;
    const payload=sealPanelSecret(JSON.stringify([{channel:'pushplus',enabled:true,qrImages:false,token,endpoint:'',secret:''}]),`channels:${owner}`);
    database(db=>db.run('INSERT OR IGNORE INTO personal_channels(owner,payload) VALUES(?,?)',[owner,payload]));
}
export function personalChannelSummary(owner:string) {return readPersonalChannels(owner).map(c=>({channel:c.channel,enabled:c.enabled,configured:!!(c.token||c.endpoint),qrImages:c.qrImages===true,hasSecret:!!c.secret}));}
export function savePersonalChannels(owner:string,input:unknown) {
    if (!Array.isArray(input) || input.length>PERSONAL_CHANNELS.length) throw new Error('推送渠道配置无效');
    const previous=readPersonalChannels(owner);
    const names=new Set();
    const next=input.map((value:any):Channel=>{
        if (!value || !PERSONAL_CHANNELS.includes(value.channel) || names.has(value.channel) || typeof value.enabled!=='boolean') throw new Error('渠道类型无效或重复');
        names.add(value.channel);
        const old=previous.find(c=>c.channel===value.channel);
        const field=(key:'token'|'endpoint'|'secret')=>{
            const supplied=value[key];
            if (supplied!==undefined && (typeof supplied!=='string'||supplied.length>2048||/[\r\n\0]/.test(supplied))) throw new Error('推送凭据格式无效');
            return supplied?supplied.trim():old?.[key]||'';
        };
        const c={channel:value.channel,enabled:value.enabled,qrImages:value.qrImages===true,token:field('token'),endpoint:field('endpoint'),secret:field('secret')};
        // User supplied endpoints must stay on the actual provider; prevent intranet requests.
        const hosts:Record<string,string[]>={wecombot:['qyapi.weixin.qq.com'],dingtalk:['oapi.dingtalk.com'],feishu:['open.feishu.cn']};
        if (hosts[c.channel]) {
            let url:URL;try {url=new URL(c.endpoint);}catch {throw new Error('请填写有效的服务商 HTTPS Webhook');}
            if(url.protocol!=='https:'||url.port&&url.port!=='443'||url.username||url.password||!hosts[c.channel].includes(url.hostname))throw new Error('Webhook 地址必须属于所选推送服务商');
        } else {c.endpoint='';if(c.enabled&&!c.token)throw new Error('请填写推送 Token');}
        return c;
    });
    const sealed=sealPanelSecret(JSON.stringify(next),`channels:${owner}`);
    database(db=>db.run('INSERT INTO personal_channels(owner,payload) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET payload=excluded.payload',[owner,sealed]));
    return personalChannelSummary(owner);
}
