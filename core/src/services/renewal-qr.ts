import { createHash } from 'node:crypto';
import { readPersonalChannels } from '../models/personal-channels';
type Factory=(accountId:string,ownerId:string,createdAt:number)=>Promise<void>;
let factory:Factory|null=null;
export function registerRenewalQrFactory(value:Factory) {factory=value;return ()=>{if(factory===value)factory=null;};}
export async function requestRenewalQr(accountId:string,ownerId:string,createdAt:number) {if(factory)await factory(accountId,ownerId,createdAt);}
export function hasQrPush(owner:string) {return readPersonalChannels(owner).some(c=>c.enabled&&c.qrImages&&['telegram','wecombot'].includes(c.channel));}
export async function pushRenewalQr(owner:string,qr:Buffer,title:string,request:typeof fetch=fetch):Promise<boolean> {
    const channels=readPersonalChannels(owner).filter(c=>c.enabled&&c.qrImages);
    let delivered=false;
    for(const channel of channels) {
        try {
            let response:Response;
            if(channel.channel==='wecombot') {
                response=await request(channel.endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({msgtype:'image',image:{base64:qr.toString('base64'),md5:createHash('md5').update(qr).digest('hex')}}),signal:AbortSignal.timeout(10_000)});
                delivered ||= response.ok && Number((await response.json()).errcode)===0;
            } else if(channel.channel==='telegram') {
                const [token,chat]=channel.token.split('#');
                if(!/^\d+:[\w-]+$/.test(token||'')||!/^[-\w@]+$/.test(chat||''))continue;
                const body=new FormData();body.set('chat_id',chat);body.set('caption',title+'\n二维码三分钟内有效，请用原微信账号扫码。');body.set('photo',new Blob([Uint8Array.from(qr)],{type:'image/jpeg'}),'renewal.jpg');
                response=await request(`https://api.telegram.org/bot${token}/sendPhoto`,{method:'POST',redirect:'error',body,signal:AbortSignal.timeout(10_000)});
                delivered ||= response.ok && (await response.json()).ok===true;
            }
        }catch{/* Never include provider errors, tokens or QR bytes in logs. */}
    }
    return delivered;
}
