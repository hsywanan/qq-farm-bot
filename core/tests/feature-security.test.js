const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'farm-features-'));
process.env.FARM_DATA_DIR=directory;
const channels=require('../dist/models/personal-channels');
const sessionId=require.resolve('../dist/controllers/admin/panel-user-sessions');
require.cache[sessionId]={id:sessionId,filename:sessionId,loaded:true,exports:{getPanelUserSession:token=>token==='user-token'?{id:'user-a'}:null}};
const {createPanelAuth}=require('../dist/controllers/admin/middleware');
const express=require('express');
test.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
test('personal notification credentials are encrypted and never returned by summary',()=>{
 const rows=channels.savePersonalChannels('a',[{channel:'pushplus',enabled:true,token:'test-personal-secret'}]);
 assert.equal(rows[0].configured,true);
 assert.equal(rows[0].token,undefined);
 assert.equal(channels.readPersonalChannels('b').length,0);
 const bytes=fs.readFileSync(path.join(directory,'panel.sqlite'));
 assert.equal(bytes.includes(Buffer.from('test-personal-secret')),false);
 channels.savePersonalChannels('a',[{channel:'pushplus',enabled:false,token:''}]);
 assert.equal(channels.readPersonalChannels('a')[0].token,'test-personal-secret');
});
test('ordinary-user webhook settings cannot address private network or unrelated hosts',()=>{
 for(const endpoint of ['http://127.0.0.1/','https://192.168.0.2/','https://evil.example/','https://qyapi.weixin.qq.com@evil.example/'])
   assert.throws(()=>channels.savePersonalChannels('a',[{channel:'wecombot',endpoint,enabled:true}]));
 assert.throws(()=>channels.savePersonalChannels('a',[{channel:'webhook',endpoint:'https://evil.example',enabled:true}]));
});

test('removed or disabled personal channels never restore legacy PushPlus settings',()=>{
 assert.equal(channels.hasPersonalChannelConfiguration('legacy-owner'),false);
 channels.migrateLegacyPersonalChannel('legacy-owner','legacy-test-token');
 assert.equal(channels.readPersonalChannels('legacy-owner')[0].channel,'pushplus');
 channels.savePersonalChannels('legacy-owner',[]);
 channels.migrateLegacyPersonalChannel('legacy-owner','legacy-test-token');
 assert.equal(channels.hasPersonalChannelConfiguration('legacy-owner'),true);
 assert.deepEqual(channels.readPersonalChannels('legacy-owner'),[]);
});
test('direct QR delivery uploads an image only to configured owner channel',async()=>{
 channels.savePersonalChannels('qr-owner',[{channel:'wecombot',enabled:true,qrImages:true,endpoint:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-only'}]);
 const {pushRenewalQr}=require('../dist/services/renewal-qr');
 let called=0;
 const request=async(url,options)=>{called++;assert.equal(new URL(url).hostname,'qyapi.weixin.qq.com');const body=JSON.parse(options.body);assert.equal(body.msgtype,'image');assert.equal(Buffer.from(body.image.base64,'base64').toString(),'test-qr');return {ok:true,json:async()=>({errcode:0})};};
 assert.equal(await pushRenewalQr('other-owner',Buffer.from('test-qr'),'test',request),false);
 assert.equal(await pushRenewalQr('qr-owner',Buffer.from('test-qr'),'test',request),true);
 assert.equal(called,1);
});
test('new game endpoints enforce ownership; administrator pages reject ordinary users',async()=>{
 const app=express();
 const ctx={tokens:new Set(['admin-token']),provider:{getAccounts:()=>({accounts:[{id:'1',ownerId:'user-a'},{id:'2',ownerId:'user-b'},{id:'3',ownerId:'admin'}]})}};
 app.use('/api',createPanelAuth(ctx));
 app.all('*',(_req,res)=>res.json({ok:true}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+server.address().port;
 try{
   for(const url of ['/task-center','/close-friend','/rare-shop','/friends/management','/friends/rankings','/activity-center/travel']) {
     assert.equal((await fetch(base+'/api'+url,{headers:{'x-admin-token':'user-token','x-account-id':'1'}})).status,200,url);
     assert.equal((await fetch(base+'/api'+url,{headers:{'x-admin-token':'user-token','x-account-id':'2'}})).status,403,url);
   }
   for(const url of ['/admin/audit','/admin/runtime','/admin/resources']) {
     assert.equal((await fetch(base+'/api'+url,{headers:{'x-admin-token':'user-token'}})).status,403,url);
     assert.equal((await fetch(base+'/api'+url,{headers:{'x-admin-token':'admin-token'}})).status,200,url);
   }
   assert.equal((await fetch(base+'/api/rare-shop/purchase',{method:'POST',headers:{'x-admin-token':'user-token','x-account-id':'2'}})).status,403);
   assert.equal((await fetch(base+'/api/user/notifications/channels',{headers:{'x-admin-token':'user-token'}})).status,200);
 }finally{await new Promise(r=>server.close(r));}
});
