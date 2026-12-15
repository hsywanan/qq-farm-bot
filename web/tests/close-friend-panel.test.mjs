import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const vue = require('vue')
const ts = require('typescript')
const { parse } = require('vue/compiler-sfc')
function panel(t) {
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const accountId = vue.ref('a'), data = vue.ref(null)
  const calls = []
  let resolve
  const resource = { accountId, data, act: (url, body) => { calls.push({url,body}); return new Promise(done => { resolve=done }) } }
  const source = parse(readFileSync(new URL('../src/components/CloseFriendPanel.vue', import.meta.url),'utf8')).descriptor.scriptSetup.content
  const { outputText } = ts.transpileModule(source+'\nmodule.exports={remarks,pending,relation,execute};', {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
  const module={exports:{}}
  scope.run(() => new Function('require','module','exports',outputText)(id => {
    if(id==='vue')return vue
    if(id==='@/api')return {__esModule:true,default:{get:async()=>({data:{ok:true,data:{}}})}}
    if(id==='@/composables/useAccountResource')return {useAccountResource:()=>resource}
    if(id==='@/stores/toast')return {useToastStore:()=>({success:()=>{}})}
    return {}
  },module,module.exports))
  return {...module.exports,accountId,data,calls,finish:()=>resolve({})}
}
test('friend remark drafts are independent and cleared when the account changes',async t=>{
 const p=panel(t)
 p.data.value={friends:{friends:[{gid:'1',remark:'称谓甲'},{gid:'2',remark:'称谓乙'}]}}
 await vue.nextTick()
 assert.deepEqual(p.remarks.value,{'1':'称谓甲','2':'称谓乙'})
 p.remarks.value['1']='修改后的称谓'
 assert.equal(p.remarks.value['2'],'称谓乙')
 p.pending.value={action:'remark',gid:'1',remark:'修改后的称谓'}
 p.accountId.value='b'
 await vue.nextTick()
 assert.deepEqual(p.remarks.value,{})
 assert.equal(p.pending.value,null)
})
test('friend actions retain their captured values and ignore replies after account switch',async t=>{
 const p=panel(t)
 p.pending.value={action:'remark',gid:'1',remark:'称谓甲'}
 const request=p.execute()
 p.relation.value=4
 p.accountId.value='b'
 await vue.nextTick()
 p.pending.value={action:'apply',gid:'2',relationType:4}
 p.finish()
 await request
 assert.equal(p.calls[0].body.gid,'1')
 assert.equal(p.calls[0].body.remark,'称谓甲')
 assert.equal(p.pending.value.gid,'2')
})
