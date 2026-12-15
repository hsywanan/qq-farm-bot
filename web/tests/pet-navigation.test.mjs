import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url)
const vue=require('vue'),ts=require('typescript')
const {parse}=require('vue/compiler-sfc')
function mount(t,file,query,expose) {
 const scope=vue.effectScope();t.after(()=>scope.stop())
 const route=vue.reactive({query,hash:'#keep'})
 const replacements=[]
 const router={replace:location=>{replacements.push(location);route.query=location.query;return Promise.resolve()}}
 const source=parse(readFileSync(new URL(file,import.meta.url),'utf8')).descriptor.scriptSetup.content
 const {outputText}=ts.transpileModule(source+'\nmodule.exports={'+expose+'}',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 const module={exports:{}}
 scope.run(()=>new Function('require','module','exports',outputText)(id=>id==='vue'?vue:id==='vue-router'?{useRoute:()=>route,useRouter:()=>router}:{},module,module.exports))
 return {...module.exports,route,replacements}
}
test('old personal pet and travel links redirect to the permanent pet workspace', async t=>{
 for (const tab of ['pet','travel']) {
  const p=mount(t,'../src/views/Personal.vue',{tab,other:'preserved'},'currentTab,tabPanels')
  await vue.nextTick()
  assert.equal(p.replacements[0].path,'/pets')
  assert.equal(p.route.query.other,'preserved')
  assert.equal(p.replacements[0].hash,'#keep')
  if(tab==='travel') assert.equal(p.route.query.petTab,'travel')
  assert.equal(Object.hasOwn(p.tabPanels,'pet'),false)
 }
})

test('old journey links redirect to farm activities while travel stays in pets', async t=>{
 const p=mount(t,'../src/views/Personal.vue',{tab:'pet',petTab:'journey',other:'preserved'},'currentTab')
 await vue.nextTick()
 assert.equal(p.replacements[0].path,'/activity')
 assert.equal(p.route.query.activity,'pet-journey')
 const q=mount(t,'../src/components/PetWorkspace.vue',{petTab:'journey',other:'preserved'},'section')
 await vue.nextTick()
 assert.equal(q.replacements[0].path,'/activity')
 assert.equal(q.route.query.other,'preserved')
 const r=mount(t,'../src/components/PetWorkspace.vue',{petTab:'travel'},'section')
 assert.equal(r.section.value,'travel')
 r.section.value='care'
 await vue.nextTick()
 assert.equal(r.route.query.petTab,'care')
})
