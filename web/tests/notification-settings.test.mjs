import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const vue = require('vue')
const { parse } = require('vue/compiler-sfc')
function evaluate(source, mocks) {
 const { outputText } = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
 const module={exports:{}}
 new Function('require','module','exports',outputText)(id=>Object.hasOwn(mocks,id)?mocks[id]:id.endsWith('.vue')?{}:require(id),module,module.exports)
 return module.exports
}
const setting = evaluate(readFileSync(new URL('../src/stores/setting.ts',import.meta.url),'utf8'),{'@/api':{__esModule:true,default:{}}})
function mount(name, api, exports, role='user') {
 const source=parse(readFileSync(new URL('../src/components/settings/'+name+'.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content
 return evaluate(source+'\nmodule.exports={'+exports+'}',{
  'vue':{...vue,onMounted:()=>{}},
  '@/api':{__esModule:true,default:api,getApiErrorMessage:error=>error?.message||'error'},
  '@/stores/setting':setting,
  '@/stores/user':{useUserStore:()=>({userInfo:{role}})},
  '@/stores/toast':{useToastStore:()=>({success:()=>{}})},
  '@/composables/useUnsavedEditGuard':{useUnsavedEditGuard:()=>{}},
 })
}
test('personal notification preferences use the same owner-scoped endpoints for administrators and users',async()=>{
 for (const role of ['admin','user']) {
  const calls=[]
  const p=mount('NotificationSettings',{
   get:async url=>{calls.push(url);return {data:{ok:true,data:{preferences:{offline:true,event:true}}}}},
   patch:async(url,body)=>{calls.push(url);assert.deepEqual(body,{event:false});return {data:{ok:true,data:{offline:true,event:false}}}},
  },'load,savePreference,preferences,isAdmin',role)
  await p.load();await p.savePreference('event',false)
  assert.equal(p.preferences.value.event,false)
  assert.equal(p.isAdmin.value,role==='admin')
  assert.deepEqual(calls,['/api/user/notifications','/api/user/notifications/preferences'])
 }
})
test('saving an administrator channel preserves unrelated unsaved notification drafts',async()=>{
 const original={title:'原题目',msg:'原内容',offlineDeleteSec:0,channels:[]}
 const p=mount('AdminNotificationSettings',{
  post:async(url,body)=>{assert.equal(url,'/api/settings/offline-reminder');return {data:{ok:true,data:{...original,channels:body.channels}}}},
 },'applyConfig,localOffline,handleSaveChannel,dirty')
 p.applyConfig(original)
 p.localOffline.value.title='尚未保存的标题'
 let done
 await p.handleSaveChannel({channels:[{channel:'pushplus',enabled:true,token:'test-only'}]},ok=>{done=ok})
 assert.equal(done,true)
 assert.equal(p.localOffline.value.title,'尚未保存的标题')
 assert.equal(p.dirty.value,true)
 assert.equal(p.localOffline.value.channels.length,1)
})
test('failed initial channel loading cannot save an empty configuration over existing channels',async()=>{
 let writes=0
 const p=mount('PersonalChannels',{get:async()=>{throw Error('offline')},patch:async()=>{writes++}},'load,save,ready')
 await p.load();await p.save()
 assert.equal(p.ready.value,false)
 assert.equal(writes,0)
})
