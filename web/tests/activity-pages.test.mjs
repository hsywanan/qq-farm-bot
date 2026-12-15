import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia, setActivePinia } = require('pinia')
const { effectScope, nextTick, ref } = require('vue')
const { compileScript, parse } = require('vue/compiler-sfc')
const ts = require('typescript')

function loadSource(relativePath, imports) {
  const file = new URL(relativePath, import.meta.url)
  const source = readFileSync(file, 'utf8')
  const script = file.pathname.endsWith('.vue')
    ? compileScript(parse(source, { filename: file.pathname }).descriptor, { id: 'maple-market-test' }).content
    : source
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(id => {
    if (Object.hasOwn(imports, id)) return imports[id]
    if (id.endsWith('.vue') || id.startsWith('naive-ui/')) return {}
    return require(id)
  }, module, module.exports)
  return module.exports
}

function mountMaplePage(t, overview, post = () => { throw new Error('Unexpected write') }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    disposePinia(pinia)
  })
  const handlers = new Map()
  const socket = { on: (name, handler) => handlers.set(name, handler), connect() {}, emit() {} }
  const account = { currentAccountId: ref('first') }
  const refreshes = []
  const imports = {
    '@/api': {
      __esModule: true,
      getApiErrorMessage: (error, fallback) => error?.message || fallback,
      default: {
        post,
        async get(path, config) {
          if (path === '/api/settings')
            return { data: { ok: true, data: { automation: { maple_auto_share: true } } } }
          if (path === '/api/activity-center/maple-market') {
            refreshes.push(config.headers['x-account-id'])
            if (overview.value instanceof Error)
              throw overview.value
            return { data: { ok: true, data: overview.value } }
          }
          return { data: { ok: true, data: {} } }
        },
      },
    },
    '@/constants/log-filters': { LOG_CACHE_LIMIT: 100 },
    '@/constants/maple-market': {
      MAPLE_MARKET_GOODS: [{ id: 80001, index: 10, name: '化肥（1 小时）', price: 7000, limit: 50 }],
    },
    '@/utils/purchase-count': loadSource('../src/utils/purchase-count.ts', {}),
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/toast': { useToastStore: () => ({ success() {} }) },
    '@vueuse/core': { useStorage: () => ref('test-token') },
    'socket.io-client': { io: () => socket },
  }
  const { useStatusStore } = loadSource('../src/stores/status.ts', imports)
  const store = useStatusStore(pinia)
  store.connectRealtime('first')
  handlers.get('connect')()
  store.setRealtimeLogsEnabled(false)
  const page = loadSource('../src/views/activity-center/MapleMarketPage.vue', {
    ...imports,
    '@/stores/status': { useStatusStore },
  }).default
  const state = scope.run(() => page.setup({ activity: {} }, { emit() {}, expose() {} }))
  return { state, scope, store, handlers, refreshes }
}

test('general settings and configuration have independent tabs and legacy links keep their space', () => {
  const { resolveSettingsTab, legacyConfigurationRoute } = loadSource('../src/router/settings-tabs.ts', {})
  assert.equal(resolveSettingsTab('general', 'strategy', 'automation', true), 'account')
  assert.equal(resolveSettingsTab('general', 'system', 'account', true), 'system')
  assert.equal(resolveSettingsTab('configuration', 'account', 'system'), 'strategy')
  assert.equal(resolveSettingsTab('configuration', undefined, 'automation'), 'automation')
  assert.equal(legacyConfigurationRoute('Settings', 'strategy'), 'Configuration')
  assert.equal(legacyConfigurationRoute('ranch-Settings', 'automation'), 'ranch-Configuration')
  assert.equal(legacyConfigurationRoute('ranch-Settings', 'account'), undefined)
  assert.equal(legacyConfigurationRoute('Configuration', 'strategy'), undefined)
})

test('ranch strategy and automation tabs save only their own account settings', async () => {
  const account = { currentAccountId: ref('ranch-account') }
  const initial = {
    ranch_strategy: 'bag_priority', ranch_bag_fallback: 'level',
    ranch_check_min_seconds: 40, ranch_check_max_seconds: 60,
    ranch_friend_check_min_seconds: 80, ranch_friend_check_max_seconds: 100,
    ranch_quiet_enabled: true, ranch_stocking_delay_seconds: 2, ranch_steal_delay_seconds: 4,
    ranch_check_minutes: 5, ranch_harvest: false, farm: true,
  }
  const requests = []
  const settings = ref({ automation: initial })
  const settingStore = {
    settings, loadedAccountId: ref('ranch-account'), loading: ref(false),
    async saveSettings(accountId, payload) {
      requests.push({ accountId, ...payload })
      settings.value = { automation: { ...settings.value.automation, ...payload.automation } }
      return { ok: true }
    },
  }
  const page = loadSource('../src/components/settings/RanchSettingsForm.vue', {
    '@/api': { getApiErrorMessage: error => error.message },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/setting': { useSettingStore: () => settingStore },
    '@/stores/status': { useStatusStore: () => ({ currentAccountConnected: ref(false) }) },
    '@/stores/toast': { useToastStore: () => ({ success() {} }) },
  }).default
  async function savePanel(panel, field, value) {
    const scope = effectScope()
    try {
      const state = scope.run(() => page.setup({ panel }, { expose() {} }))
      state.model.value.automation[field] = value
      await state.save()
    }
    finally {
      scope.stop()
    }
  }
  await savePanel('strategy', 'ranch_check_min_seconds', 50)
  await savePanel('automation', 'ranch_harvest', true)
  assert.equal(requests[0].accountId, 'ranch-account')
  assert.equal(requests[0].automation.ranch_check_min_seconds, 50)
  assert.equal(requests[0].automation.ranch_bag_fallback, 'level')
  assert.equal('ranch_harvest' in requests[0].automation, false)
  assert.equal('ranch_check_minutes' in requests[0].automation, false)
  assert.deepEqual(requests[1].automation, { ranch_harvest: true })
})

test('live claim and share receipts refresh the selected shop even while the log panel is paused', async (t) => {
  const overview = ref({ sharedToday: false, currentPrice: 82 })
  const { state, scope, store, handlers, refreshes } = mountMaplePage(t, overview)
  await nextTick()
  assert.deepEqual(refreshes, ['first'])

  const receipt = { accountId: 'first', meta: { event: '以薯换福分享回执' } }
  handlers.get('log:new')({ ...receipt, accountId: 'second' })
  await nextTick()
  assert.deepEqual(refreshes, ['first'])

  overview.value = { seedsClaimed: true, sharedToday: false, claimedSeedCount: 28, currentPrice: 82 }
  handlers.get('log:new')({ ...receipt, meta: { event: '以薯换福领种回执' } })
  await nextTick()
  await nextTick()
  assert.deepEqual(refreshes, ['first', 'first'])
  assert.equal(state.overview.value.claimedSeedCount, 28)

  overview.value = { sharedToday: true, currentPrice: 214, shareBonus: 132, shareSeedCount: 4 }
  handlers.get('log:new')(receipt)
  await nextTick()
  await nextTick()
  assert.deepEqual(refreshes, ['first', 'first', 'first'])
  assert.deepEqual(state.overview.value, overview.value)
  assert.equal(store.logs.length, 0)

  scope.stop()
  handlers.get('log:new')(receipt)
  await nextTick()
  assert.deepEqual(refreshes, ['first', 'first', 'first'])
})

test('inline exchange submits the chosen quantity within the live balance and limit', async (t) => {
  const overview = ref({
    catalog: { coinBalance: '127260', goods: [{ index: 10, price: 7000, limit: 50, remaining: 41 }] },
  })
  const calls = []
  const { state } = mountMaplePage(t, overview, async (path, payload, config) => {
    calls.push({ path, payload, account: config.headers['x-account-id'] })
    return { data: { ok: true, data: { reward: { itemId: 80001, count: 18 }, coinBalance: '1260' } } }
  })
  await nextTick()
  assert.equal(state.exchangeGoods.value[0].quantity, 1)
  assert.equal(state.exchangeGoods.value[0].maximum, 18)

  state.setExchangeQuantity(state.exchangeGoods.value[0], 100)
  assert.equal(state.exchangeGoods.value[0].quantity, 18)
  await state.exchangeItem(state.exchangeGoods.value[0])
  assert.deepEqual(calls, [{
    path: '/api/activity-center/maple-market/exchange',
    payload: { index: 10, price: 7000, remaining: 41, count: 18 },
    account: 'first',
  }])
  assert.equal(state.exchangeGoods.value[0].maximum, 0)
  assert.equal(state.exchangeGoods.value[0].quantity, 1)
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), false)
})

test('a failed shop refresh keeps the last confirmed data and blocks exchange until it recovers', async (t) => {
  const confirmed = { catalog: { coinBalance: '7000', goods: [{ index: 10, price: 7000, limit: 50, remaining: 41 }] } }
  const overview = ref(confirmed)
  const { state } = mountMaplePage(t, overview)
  await nextTick()
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), true)
  overview.value = new Error('临时断开')
  state.refreshCount.value++
  await nextTick()
  await nextTick()
  assert.deepEqual(state.overview.value, confirmed)
  assert.match(state.loadError.value, /上次成功读取/)
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), false)
  overview.value = confirmed
  state.refreshCount.value++
  await nextTick()
  await nextTick()
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), true)
})

test('activity directory sorts events and preserves a verified undated detail entry without reviving old records', () => {
  const now = Date.UTC(2026, 11, 2, 7)
  const serverNow = ref(now)
  const entries = [
    { id: 'old', startTime: now - 5000, endTime: now + 1000 },
    { id: '2026030200', startTime: null, endTime: null },
    { id: '2026110102', startTime: now - 12000, endTime: now + 20000 },
    { id: '2026111707', startTime: now - 50000, endTime: now + 90000 },
    { id: 'later', startTime: now + 9000, endTime: now + 10000 },
    { id: 'past', startTime: now - 9000, endTime: now - 1000 },
    { id: 'new', startTime: now - 1000, endTime: now + 8000 },
    { id: 'soon', startTime: now + 2000, endTime: now + 7000 },
  ].map(item => ({ ...item, name: item.id, activityIds: [item.id] }))
  const page = loadSource('../src/views/activity-center/ActivityDirectoryPage.vue', {
    '@/api': {},
    '@/components/activity/gameplays': { activityHasGameplay: () => true },
    '@/constants/maple-market': {},
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('first') }) },
    '@/stores/activity-center': {
      useActivityCenterStore: () => ({
        activities: ref(entries),
        season: ref({ id: 'stellar-season', title: '千星游记', startTime: null, endTime: null }),
        shop: ref(null), solarTerms: ref(null), constellation: ref(null),
        qixi: ref(null), qingMei: ref(null), charity: ref(null), weather: ref(null),
      }),
    },
    './useActivityClock': { useActivityClock: () => ({ serverNow }) },
    vue: { ...require('vue'), onUnmounted() {} },
  }).default
  const scope = effectScope()
  try {
    const state = scope.run(() => page.setup({ space: 'farm' }, { emit() {}, expose() {} }))
    assert.deepEqual(state.currentActivities.value.map(activity => activity.id), ['new', 'old', '2026111707', 'soon', 'later'])
    assert.equal(state.pastActivities.value[0].activity.id, 'past')
    assert.equal(state.pastActivities.value.filter(row => row.name === '奶茶热销中').length, 1)
    assert.equal(state.pastActivities.value.find(row => row.name === '奶茶热销中').activity.gameplayKey, null)
    assert.equal(state.pastActivities.value.find(row => row.name === '奶茶热销中').ids.includes('2026110102'), true)
    assert.equal(state.pastActivities.value.some(row => row.name === '萌宠日记'), true)
    assert.equal(state.pastActivities.value.some(row => row.name === '牧歌初启'), false)
    assert.equal(state.editionCounts.value.get('快乐不独享'), 2)
    assert.deepEqual(state.standingActivities.value.map(activity => activity.id), ['stellar-season'])
    assert.match(state.pickerSummary.value, /3 个进行中.*2 个未开始.*1 项开放时间待定/)

    serverNow.value = now + 1000
    assert.deepEqual(state.currentActivities.value.map(activity => activity.id), ['new', '2026111707', 'soon', 'later'])
    assert.deepEqual(state.pastActivities.value.slice(0, 2).map(row => row.activity.id), ['old', 'past'])
    const ranch = scope.run(() => page.setup({ space: 'ranch' }, { emit() {}, expose() {} }))
    assert.deepEqual(ranch.pastActivities.value.map(row => row.name), ['牧歌初启'])
  }
  finally {
    scope.stop()
  }
})

test('a closed red-potato shop keeps confirmed data visible and blocks stale interactions', async (t) => {
  const overview = ref({
    marketOpen: false,
    currentPrice: 114,
    seedsClaimed: false,
    sharedToday: false,
    pendingCommission: '12',
    sweetPotatoBalance: '3',
    catalog: { coinBalance: '14000', goods: [{ index: 10, price: 7000, remaining: 2, limit: 50 }] },
  })
  let writes = 0
  const { state } = mountMaplePage(t, overview, () => { writes++; throw new Error('Unexpected write') })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.marketClosed.value, true)
  assert.equal(state.overview.value.currentPrice, 114)
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), false)
  assert.equal(state.canSellPotatoes.value, false)
  assert.equal(state.canClaimCommission.value, false)
  await state.submitAction('claim-seeds')
  await state.submitAction('share')
  assert.equal(writes, 0)

  overview.value = { ...overview.value, marketOpen: true }
  state.refreshCount.value++
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.marketClosed.value, false)
  assert.equal(state.canExchange(state.exchangeGoods.value[0]), true)
})
