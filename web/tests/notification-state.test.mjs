import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const vue = require('vue')
const ts = require('typescript')
function harness(t) {
 const scope = vue.effectScope()
 t.after(() => scope.stop())
 const user = vue.reactive({ token: 'owner-a' })
 const calls = []
 const api = { get: (url, options) => new Promise((resolve, reject) => calls.push({ url, options, resolve, reject })) }
 const source = readFileSync(new URL('../src/stores/notifications.ts', import.meta.url),'utf8')
 const { outputText } = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 const module = { exports: {} }
 new Function('require','module','exports',outputText)(id => id === 'vue' ? vue : id === 'pinia' ? {defineStore: (_id, setup) => setup} : id === '@/api' ? {default:api,getApiErrorMessage:err=>err.message} : {useUserStore:()=>user},module,module.exports)
 const store = scope.run(() => module.exports.useNotificationStore())
 const respond = (index, notices) => calls[index].resolve({data:{ok:true,data:{notifications:notices}}})
 return { store, user, calls, respond }
}
const notice = {id:'test',readAt:null,title:'通知'}
test('notification badge shares the inbox read state and deduplicates simultaneous refreshes', async t => {
 const {store,calls,respond} = harness(t)
 const first = store.refresh()
 assert.equal(calls.length,1)
 respond(0,[notice])
 await first
 assert.equal(store.hasUnread.value,true)
 const refresh = store.refresh()
 respond(1,[{...notice,readAt:100}])
 await refresh
 assert.equal(store.hasUnread.value,false)
 assert.equal(store.unread.value,0)
})
test('account switches and logout discard a previous user notification response', async t => {
 const {store,user,calls,respond} = harness(t)
 const oldRequest = store.refresh()
 user.token = 'owner-b'
 assert.equal(calls.length,2)
 const currentRequest = store.refresh()
 respond(0,[notice])
 await oldRequest
 assert.deepEqual(store.messages.value,[])
 respond(1,[{...notice,id:'b'}])
 await currentRequest
 assert.equal(store.messages.value[0].id,'b')
 const late = store.refresh()
 user.token = ''
 respond(2,[notice])
 await late
 assert.deepEqual(store.messages.value,[])
 assert.equal(store.hasUnread.value,false)
})
test('a failed background check preserves the last confirmed unread state without an error', async t => {
 const {store,calls,respond} = harness(t)
 const first = store.refresh()
 respond(0,[notice])
 await first
 const refresh = store.refresh(true)
 calls[1].reject(new Error('offline'))
 await refresh
 assert.equal(store.hasUnread.value,true)
 assert.equal(store.error.value,'')
})

test('a read acknowledgement can supersede an older background request immediately', async t => {
 const {store,respond} = harness(t)
 const old = store.refresh(true)
 const current = store.refresh(false,true)
 respond(1,[{...notice,readAt:100}])
 await current
 respond(0,[notice])
 await old
 assert.equal(store.hasUnread.value,false)
})
