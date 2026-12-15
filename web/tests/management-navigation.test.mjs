import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript')
function load(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('module','exports',outputText)(module,module.exports)
  return module.exports
}
const tabs = load('../src/router/settings-tabs.ts')
const menu = load('../src/router/menu.ts')
test('management tabs stay admin-only through query and remembered tab selection', () => {
 for (const key of ['official-resources','runtime-diagnostics','security-audit']) {
  assert.equal(tabs.resolveSettingsTab('general',key,null,true),key === 'security-audit' ? key : 'system')
  assert.equal(tabs.resolveSettingsTab('general',key,key,false),'notifications')
  assert.equal(tabs.resolveSettingsTab('configuration',key,key,true),'strategy')
 }
})
test('both spaces remove management shortcuts and retain legacy destinations under general settings', () => {
 for (const routes of [menu.menuRoutes,menu.ranchMenuRoutes]) {
  assert.equal(routes.some(route=>/official-resources|runtime-diagnostics|security-audit/.test(route.name)),false)
  assert.ok(routes.some(route=>route.name.endsWith('task-center')))
 }
 assert.equal(menu.legacyManagementRoutes.length,6)
 for (const route of menu.legacyManagementRoutes) {
  assert.equal(route.target,route.path.startsWith('ranch/')?'ranch-Settings':'Settings')
  assert.ok(tabs.visibleSettingsTabs('general',true).some(tab=>tab.key===tabs.resolveSettingsTab('general',route.tab,null,true)))
 }
})
const presentation = load('../src/utils/task-presentation.ts')
test('scheduler presentation handles unknown tasks and invalid times without leaking internal identifiers', () => {
 assert.equal(presentation.describeScheduledTask('worker','status_sync').label,'面板数据更新')
 const unknown=presentation.describeScheduledTask('private-internal','unmapped_task')
 assert.equal(unknown.label,'其他后台任务')
 for (const value of [undefined,NaN,Infinity,0,-1,'bad',1e20])assert.equal(presentation.scheduledTaskTime(value),'等待安排')
 assert.ok(!presentation.scheduledTaskTime(Date.now()).includes('Invalid'))
})

test('ordinary users get notification settings only and system settings stays last for administrators', () => {
 assert.deepEqual(tabs.visibleSettingsTabs('general',false).map(tab=>tab.key),['notifications'])
 assert.equal(tabs.resolveSettingsTab('general','system','account',false),'notifications')
 assert.equal(tabs.visibleSettingsTabs('general',true).at(-1).key,'system')
 assert.ok(tabs.visibleSettingsTabs('general',true).some(tab=>tab.key==='notifications'))
})


test('system tools share the system settings page and legacy entry points remain valid', () => {
 for(const key of ['runtime-diagnostics','official-resources']) {
  assert.equal(tabs.resolveSettingsTab('general',key,null,true),'system')
  assert.equal(tabs.resolveSettingsTab('general',key,null,false),'notifications')
 }
 assert.equal(tabs.resolveSettingsTab('general','notifications','official-resources',true),'notifications')
 assert.equal(tabs.visibleSettingsTabs('general',true).some(tab=>['official-resources','runtime-diagnostics'].includes(tab.key)),false)
})


test('farm and ranch navigation follow the same workflow and keep general settings last', () => {
 const farm=menu.getSpaceMenu(false).map(item=>item.name)
 const ranch=menu.getSpaceMenu(true).map(item=>item.name.replace(/^ranch-/,''))
 assert.deepEqual(farm,['dashboard','personal','pets','friends','game-mall','activity-center','solar-calendar','illustrated','analytics','Configuration','task-center','Settings'])
 assert.deepEqual(ranch,['dashboard','personal','friends','game-mall','activity-center','illustrated','Configuration','task-center','Settings'])
 assert.deepEqual(menu.getSpaceMenu(false).map(item=>item.name),farm)
})

test('farm and ranch schedules stay isolated while shared maintenance remains visible', () => {
 for (const [namespace,name] of [['farm','farm_push_check'],['friend','friend_check_loop'],['task','task_claim_debounce'],['worker','pet_auto_feed'],['worker','daily_routine_interval']]) {
  assert.equal(presentation.taskMatchesSpace(namespace,name,'farm'),true)
  assert.equal(presentation.taskMatchesSpace(namespace,name,'ranch'),false)
 }
 assert.equal(presentation.taskMatchesSpace('ranch','ranch_check','ranch'),true)
 assert.equal(presentation.taskMatchesSpace('ranch','ranch_check','farm'),false)
 for (const space of ['farm','ranch']) assert.equal(presentation.taskMatchesSpace('worker','status_sync',space),true)
 assert.equal(menu.ranchMenuRoutes.find(route=>route.name==='ranch-dashboard').label,'牧场概览')
})
