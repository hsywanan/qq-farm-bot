import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const vue = require('vue')
const { parse, compileScript } = require('vue/compiler-sfc')
const ts = require('typescript')
const { NTab } = require('naive-ui')
const { renderToString } = require('vue/server-renderer')
function pageTabs() {
 const { descriptor } = parse(readFileSync(new URL('../src/components/PageTabs.vue',import.meta.url),'utf8'))
 const script = compileScript(descriptor,{id:'page-tabs-test',inlineTemplate:true})
 const { outputText } = ts.transpileModule(script.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 const module = { exports:{} }
 new Function('require','module','exports',outputText)(id=>id==='@vueuse/core'?{useResizeObserver:()=>{}}:require(id),module,module.exports)
 return module.exports.default
}
test('shared tab navigation renders real selected and disabled buttons without measuring an animated capsule', async () => {
 const html = await renderToString(vue.h(pageTabs(), {inline:true,value:'rewards','aria-label':'测试分类'}, {default:()=>[
  vue.h(NTab,{name:'tasks'},()=> '任务'),
  vue.h(NTab,{name:'rewards'},()=> '每日礼包'),
  vue.h(NTab,{name:'locked',disabled:true},()=> '未解锁'),
 ]}))
 assert.match(html,/role="tablist" aria-label="测试分类"/)
 assert.equal((html.match(/role="tab"/g)||[]).length,3)
 assert.match(html,/class="page-tab is-active"[^>]*aria-selected="true"[^>]*>每日礼包/)
 assert.match(html,/<button[^>]*disabled[^>]*aria-disabled="true"[^>]*>未解锁/)
 assert.doesNotMatch(html,/n-tabs-capsule/)
})
