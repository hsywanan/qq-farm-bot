<script setup lang="ts">
import type { ActivityDirectoryItemDto, ActivityRulesDto } from '@/stores/activity-center'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NModal } from 'naive-ui/es/modal'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityRulesDialog from '@/components/activity/ActivityRulesDialog.vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { MAPLE_MARKET_CURRENCY_ICON, MAPLE_MARKET_GOODS, MAPLE_MARKET_ICON } from '@/constants/maple-market'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { purchaseMaxCount } from '@/utils/purchase-count'

const props = defineProps<{ activity: ActivityDirectoryItemDto }>()
defineEmits<{ back: [] }>()

interface MapleMarketOverview {
  rules: ActivityRulesDto | null
  marketOpen: boolean | null
  initialPrice: number | null
  currentPrice: number | null
  shareBonus: number | null
  seedsClaimed: boolean | null
  sharedToday: boolean | null
  claimedSeedCount: number | null
  shareSeedCount: number | null
  coinBalance: string | null
  remainingPurchaseQuota: string | null
  pendingCommission: string | null
  sweetPotatoBalance: string | null
  settlement: { quantity: string, coins: string } | null
  catalog: { coinBalance: string, goods: { index: number, price: number, limit: number, remaining: number }[] } | null
}

interface MaplePurchaseRecord {
  timestamp: number
  name: string
  quantity: string
  total: string
  commission: string
}

const tab = ref('rules')
const showRecords = ref(false)
const purchaseRecords = ref<MaplePurchaseRecord[]>([])
const recordsLoading = ref(false)
const recordsError = ref('')
const overview = ref<MapleMarketOverview | null>(null)
const marketClosed = computed(() => overview.value?.marketOpen === false)
const loadError = ref('')
const showRules = ref(false)
const loading = ref(false)
const pendingAction = ref(false)
const sellCount = ref<number | null>(1)
interface FriendShopInput { gid: string, shareKey: string }
interface FriendShopQuote { gid: string, name: string, price: number, remaining: string | null, canSell: boolean }
const friendShopText = ref('')
const friendShopQuotes = ref<FriendShopQuote[]>([])
const friendShopInputs = ref<FriendShopInput[]>([])
const friendShopLoading = ref(false)
const friendShopNotice = ref('')
const selectedShopGid = ref('')
let friendShopRequest = 0
const selectedFriendQuote = computed(() => friendShopQuotes.value.find(quote => quote.gid === selectedShopGid.value))
const salePrice = computed(() => selectedFriendQuote.value?.price ?? overview.value?.currentPrice ?? 0)

async function compareFriendShops() {
  const accountId = currentAccountId.value
  if (!accountId || friendShopLoading.value)
    return
  const entries = friendShopText.value.trim().split(/\r?\n/).filter(line => line.trim())
  const shops = entries.map((line) => {
    const [gid = '', shareKey = ''] = line.trim().split(/[\s,，]+/)
    return { gid, shareKey }
  })
  if (!shops.length || shops.length > 5 || shops.some(shop => !/^[1-9]\d*$/.test(shop.gid) || !shop.shareKey)) {
    friendShopNotice.value = '每行填写一个好友 GID 和分享标识，最多 5 家'
    return
  }
  const request = ++friendShopRequest
  friendShopLoading.value = true
  friendShopNotice.value = ''
  selectedShopGid.value = ''
  friendShopQuotes.value = []
  friendShopInputs.value = []
  try {
    const config = { headers: { 'x-account-id': accountId }, skipErrorToast: true, timeout: 30000 }
    const { data } = await api.post('/api/activity-center/maple-market/friend-quotes', { shops }, config)
    if (request !== friendShopRequest)
      return
    if (!data.ok)
      throw new Error(data.error || '未获取好友报价')
    friendShopQuotes.value = data.data.quotes
    friendShopInputs.value = shops
    const failed = data.data.unavailable.length
    friendShopNotice.value = failed ? `${failed} 家小铺未返回有效报价` : ''
  }
  catch (error) {
    if (request === friendShopRequest)
      friendShopNotice.value = getApiErrorMessage(error, '未获取好友报价')
  }
  finally {
    if (request === friendShopRequest)
      friendShopLoading.value = false
  }
}
const automationLabels = { maple_auto_claim_seeds: '每日自动领种', maple_auto_share: '每日自动分享', maple_auto_claim_commission: '自动领取提成' } as const
type AutomationKey = keyof typeof automationLabels
const automationKeys = Object.keys(automationLabels) as AutomationKey[]
const activityAutomation = ref<Partial<Record<AutomationKey, boolean>> | null>(null)
const autoShareSaving = ref(false)
const toast = useToastStore()
const exchangeQuantities = ref<Record<number, number>>({})
const refreshCount = ref(0)
const { currentAccountId } = storeToRefs(useAccountStore())
const { mapleMarketReceipt, realtimeConnected, status } = storeToRefs(useStatusStore())

const taskStateLabels = {
  offline: '账号离线',
  disabled: '自动任务已关闭',
  paused: '自动任务已暂停',
  running: '正在检查',
  done: '今日已完成',
  waiting: '等待检查',
}
const taskResultLabels = { pending: '等待首次检查', confirmed: '已确认', deferred: '已跳过或等待重试', failed: '请求失败' }
interface MapleTaskStatus {
  state: keyof typeof taskStateLabels
  lastResult: keyof typeof taskResultLabels
  lastStartedAt: number
  lastSuccessAt: number
  nextCheckAt: number | null
  reasons: string[]
}
const mapleTask = computed<MapleTaskStatus | null>(() => {
  if (!currentAccountId.value || String(status.value?.accountId || '') !== String(currentAccountId.value))
    return null
  return status.value?.mapleTask ?? null
})

function taskTime(timestamp: number | null) {
  return timestamp ? new Date(timestamp).toLocaleString() : '—'
}

watch(mapleMarketReceipt, (receipt) => {
  if (receipt && receipt.accountId === currentAccountId.value)
    refreshCount.value++
})

watch(realtimeConnected, (connected) => {
  if (connected && (loadError.value || activityAutomation.value && automationKeys.some(key => activityAutomation.value?.[key])))
    refreshCount.value++
})

watch(currentAccountId, async (accountId, _, onCleanup) => {
  activityAutomation.value = null
  sellCount.value = 1
  friendShopRequest++
  friendShopText.value = ''
  friendShopQuotes.value = []
  friendShopInputs.value = []
  friendShopNotice.value = ''
  friendShopLoading.value = false
  selectedShopGid.value = ''
  if (!accountId)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const config = { headers: { 'x-account-id': accountId }, signal: controller.signal, skipErrorToast: true }
  try {
    const { data } = await api.get<{ ok: boolean, data?: { automation?: Partial<Record<AutomationKey, boolean>> }, error?: string }>(
      '/api/settings', config,
    )
    if (controller.signal.aborted)
      return
    if (!data.ok || !data.data)
      throw new Error(data.error || '无法读取活动自动化设置')
    activityAutomation.value = data.data.automation ?? {}
  }
  catch (error) {
    if (!controller.signal.aborted)
      toast.error(getApiErrorMessage(error, '无法读取活动自动化设置'))
  }
}, { immediate: true })

async function saveActivityAutomation(key: AutomationKey, value: boolean | undefined) {
  const accountId = currentAccountId.value
  if (!accountId || typeof value !== 'boolean' || activityAutomation.value == null || autoShareSaving.value)
    return
  autoShareSaving.value = true
  const config = { headers: { 'x-account-id': accountId }, timeout: 15000, skipErrorToast: true }
  try {
    const { data } = await api.post<{ ok: boolean, saved?: boolean, error?: string }>(
      '/api/settings/save', { automation: { [key]: value } }, config,
    )
    if (currentAccountId.value !== accountId)
      return
    if (data.ok || data.saved)
      activityAutomation.value = { ...activityAutomation.value, [key]: value }
    if (!data.ok) {
      if (data.saved)
        toast.warning(data.error || '设置已保存，等待账号确认')
      else
        throw new Error(data.error || '活动自动化设置保存失败')
    }
    else {
      toast.success(`${value ? '已开启' : '已关闭'}${automationLabels[key]}`)
    }
  }
  catch (error) {
    if (currentAccountId.value === accountId)
      toast.error(getApiErrorMessage(error, '活动自动化设置保存失败'))
  }
  finally {
    autoShareSaving.value = false
  }
}

watch([currentAccountId, refreshCount], async ([accountId], [previousAccountId], onCleanup) => {
  if (accountId !== previousAccountId) {
    overview.value = null
    showRules.value = false
    showRecords.value = false
    exchangeQuantities.value = {}
  }
  loadError.value = ''
  loading.value = Boolean(accountId)
  if (!accountId)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const config = { headers: { 'x-account-id': accountId }, signal: controller.signal, skipErrorToast: true }
  try {
    const { data } = await api.get<{ ok: boolean, data?: MapleMarketOverview, error?: string }>(
      '/api/activity-center/maple-market',
      config,
    )
    if (controller.signal.aborted)
      return
    if (!data.ok || !data.data)
      throw new Error(data.error || '暂时无法读取小铺数据')
    overview.value = data.data
  }
  catch (error) {
    if (!controller.signal.aborted) {
      loadError.value = getApiErrorMessage(error, '暂时无法读取小铺数据')
      if (overview.value)
        loadError.value += '，下方保留上次成功读取的数据。'
    }
  }
  finally {
    if (!controller.signal.aborted)
      loading.value = false
  }
}, { immediate: true })
watch([showRecords, currentAccountId], async ([open, accountId], _, onCleanup) => {
  if (!open || !accountId)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  recordsLoading.value = true
  recordsError.value = ''
  purchaseRecords.value = []
  const config = { headers: { 'x-account-id': accountId }, signal: controller.signal, skipErrorToast: true }
  try {
    const { data } = await api.get<{ ok: boolean, data?: MaplePurchaseRecord[], error?: string }>(
      '/api/activity-center/maple-market/purchase-records', config,
    )
    if (controller.signal.aborted)
      return
    if (!data.ok || !Array.isArray(data.data))
      throw new Error(data.error || '无法获取收购记录')
    purchaseRecords.value = data.data
  }
  catch (error) {
    if (!controller.signal.aborted)
      recordsError.value = getApiErrorMessage(error, '无法获取收购记录')
  }
  finally {
    if (!controller.signal.aborted)
      recordsLoading.value = false
  }
})

const exchangeBalance = computed(() => overview.value?.catalog?.coinBalance ?? null)
const exchangeGoods = computed(() => {
  const catalog = new Map(overview.value?.catalog?.goods.map(item => [item.index, item]))
  return MAPLE_MARKET_GOODS.map((item) => {
    const entry = catalog.get(item.index)
    const price = entry?.price ?? item.price
    const remaining = entry?.remaining ?? null
    const maximum = purchaseMaxCount({
      limitRemaining: remaining ?? 0,
      costs: [{ count: price, balance: exchangeBalance.value }],
    })
    const quantity = Math.min(exchangeQuantities.value[item.index] ?? 1, maximum || 1)
    return { ...item, price, remaining, limit: entry?.limit ?? item.limit, maximum, quantity }
  })
})

type ExchangeItem = (typeof exchangeGoods.value)[number]

function canExchange(item: ExchangeItem) {
  return !marketClosed.value && !loading.value && !loadError.value && !pendingAction.value && item.maximum > 0
}

function setExchangeQuantity(item: ExchangeItem, value: number | null) {
  if (canExchange(item))
    exchangeQuantities.value[item.index] = Math.max(1, Math.min(item.maximum, Math.floor(value ?? 1)))
}

async function exchangeItem(item: ExchangeItem) {
  if (!canExchange(item) || item.remaining === null)
    return
  const accountId = currentAccountId.value
  const exchanged = await submitAction('exchange', {
    index: item.index,
    price: item.price,
    remaining: item.remaining,
    count: item.quantity,
  })
  if (exchanged && currentAccountId.value === accountId)
    delete exchangeQuantities.value[item.index]
}

async function submitMarketTrade(action: 'claim-commission' | 'sell') {
  const accountId = currentAccountId.value
  if (!accountId || !(action === 'sell' ? canSellPotatoes.value : canClaimCommission.value))
    return
  pendingAction.value = true
  try {
    const config = { headers: { 'x-account-id': accountId }, skipErrorToast: true }
    const selling = action === 'sell'
    const shop = friendShopInputs.value.find(entry => entry.gid === selectedShopGid.value)
    const payload = selling ? { count: sellCount.value, price: salePrice.value, shop } : {}
    const { data } = await api.post(`/api/activity-center/maple-market/${action}`, payload, config)
    if (!data.ok)
      throw new Error(data.error || '未确认操作结果')
    if (currentAccountId.value === accountId) {
      if (selling) {
        sellCount.value = 1
        if (shop) {
          friendShopQuotes.value = friendShopQuotes.value.filter(quote => quote.gid !== shop.gid)
          selectedShopGid.value = ''
        }
        toast.success(`已出售 ${amountText(data.data.sold)} 个蜜薯，获得 ${amountText(data.data.total)} 福气币`)
      }
      else {
        toast.success(`已领取 ${amountText(data.data.amount)} 福气币`)
      }
    }
  }
  catch (error) {
    if (currentAccountId.value === accountId)
      toast.error(getApiErrorMessage(error, '未确认操作结果，请先刷新核对'))
  }
  finally {
    pendingAction.value = false
    if (currentAccountId.value === accountId)
      refreshCount.value++
  }
}

const maximumPotatoSale = computed(() => {
  const balance = Number(overview.value?.sweetPotatoBalance)
  if (!Number.isSafeInteger(balance) || balance <= 0)
    return 0
  const quote = selectedFriendQuote.value
  return quote ? quote.canSell ? Math.min(balance, Number(quote.remaining) || 0) : 0 : balance
})
const canSellPotatoes = computed(() => Number.isSafeInteger(sellCount.value) && Number(sellCount.value) > 0
  && Number(sellCount.value) <= maximumPotatoSale.value && salePrice.value > 0
  && !marketClosed.value && !pendingAction.value && !loading.value && !loadError.value)
const estimatedSale = computed(() => canSellPotatoes.value
  ? (BigInt(sellCount.value!) * BigInt(salePrice.value)).toString() : null)
const canClaimCommission = computed(() => /^[1-9]\d*$/.test(overview.value?.pendingCommission ?? '') && !marketClosed.value && !pendingAction.value && !loading.value && !loadError.value)

async function submitAction(action: 'claim-seeds' | 'share' | 'exchange', payload?: object) {
  const accountId = currentAccountId.value
  if (!accountId || marketClosed.value || pendingAction.value || loading.value || loadError.value)
    return
  pendingAction.value = true
  try {
    const config = { headers: { 'x-account-id': accountId }, skipErrorToast: true }
    const { data } = await api.post<{
      ok: boolean
      data?: { reward: { count: number, itemId: number } | null, claimedReward?: { count: number }, rewardName?: string, coinBalance?: string | null }
      error?: string
    }>(`/api/activity-center/maple-market/${action}`, payload ?? {}, config)
    if (!data.ok || !data.data)
      throw new Error(data.error || '未能确认操作结果，请先刷新核对')
    if (currentAccountId.value === accountId) {
      const { coinBalance, claimedReward, reward } = data.data
      if (!reward && action === 'share') {
        toast.success(claimedReward
          ? `已领取今日种子 ${claimedReward.count} 粒，分享成功，分享种子数量待确认`
          : '分享成功，种子数量待确认')
        return true
      }
      if (!reward)
        throw new Error('奖励回执未确认，请刷新核对')
      const { count, itemId } = reward
      if (action === 'exchange' && coinBalance != null && overview.value) {
        overview.value.coinBalance = coinBalance
        if (overview.value.catalog)
          overview.value.catalog.coinBalance = coinBalance
      }
      const name = data.data.rewardName || MAPLE_MARKET_GOODS.find(item => item.id === itemId)?.name || `道具 #${itemId}`
      const messages = {
        'claim-seeds': `已领取 ${count} 粒红薯种子`,
        'share': claimedReward
          ? `已领取今日种子 ${claimedReward.count} 粒，分享另获 ${count} 粒红薯种子`
          : `分享奖励，获得 ${count} 粒红薯种子`,
        'exchange': `兑换成功，获得 ${name} ×${numberFormat.format(count)}`,
      }
      toast.success(messages[action])
    }
    return true
  }
  catch (error) {
    if (currentAccountId.value === accountId)
      toast.error(getApiErrorMessage(error, '未能确认操作结果，请先刷新核对'))
  }
  finally {
    pendingAction.value = false
    if (currentAccountId.value === accountId)
      refreshCount.value++
  }
}

const seedStatus = computed(() => {
  const claimed = overview.value?.seedsClaimed
  if (claimed == null)
    return '领取状态未获取'
  if (!claimed)
    return '今日待领取'
  const count = overview.value?.claimedSeedCount
  return count == null ? '今日已领取' : `今日已领取 ${priceText(count)} 粒红薯种子`
})
const settlementText = computed(() => {
  const settlement = overview.value?.settlement
  if (!settlement)
    return ''
  return `已自动收购 ${amountText(settlement.quantity)} 个蜜薯，获得 ${amountText(settlement.coins)} 福气币。`
})
const steps = computed(() => [
  { title: '领取种子', icon: 'i-carbon-sprout', status: seedStatus.value, copy: '每日首次进入小铺可领红薯种子。收获红薯时会额外获得蜜薯。' },
  { title: '分享提价', icon: 'i-carbon-share', copy: '首次分享可提高当天的收购价，并获得红薯种子奖励。' },
  { title: '出售与分红', icon: 'i-carbon-store', copy: '自家小铺不限收购量。卖给好友会占用对方的收购额度，店主可获得福气币分红。未领取的分红可由游戏邮件补发。' },
  { title: '每日结算', icon: 'i-carbon-time', status: settlementText.value, copy: '每日 24:00，剩余蜜薯按自己小铺的最终收购价结算为福气币。' },
])
const numberFormat = new Intl.NumberFormat('zh-CN')
function amountText(amount: string | null | undefined) {
  return amount != null && /^\d+$/.test(amount) ? numberFormat.format(BigInt(amount)) : '未获取'
}
function priceText(price: number | null | undefined) {
  return price == null ? '未获取' : numberFormat.format(price)
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai',
})
const activityPeriod = computed(() => {
  const { startTime, endTime } = props.activity
  const start = startTime !== null && startTime > 0 ? dateFormat.format(startTime) : '未获取'
  const end = endTime !== null && endTime > 0 ? dateFormat.format(endTime) : '未获取'
  return `${start} – ${end}（UTC+8）`
})
</script>

<template>
  <section class="maple">
    <header class="maple-head">
      <NButton quaternary circle aria-label="返回活动列表" title="返回活动列表" @click="$emit('back')">
        <template #icon>
          <span class="i-carbon-arrow-left" />
        </template>
      </NButton>
      <img :src="MAPLE_MARKET_ICON" width="32" height="32" alt="">
      <div class="maple-head__title">
        <h1>{{ activity.name }}</h1>
        <p><span class="i-carbon-calendar" aria-hidden="true" />{{ activityPeriod }}</p>
      </div>
      <NButton v-if="overview?.rules" secondary size="small" @click="showRules = true">
        活动说明
      </NButton>
      <NButton
        quaternary circle :loading="loading" :disabled="!currentAccountId"
        aria-label="刷新活动数据" title="刷新活动数据" @click="refreshCount++"
      >
        <template #icon>
          <span class="i-carbon-renew" />
        </template>
      </NButton>
    </header>

    <NTabs v-model:value="tab" type="line" class="maple-tabs" aria-label="以薯换福玩法">
      <NTab name="rules">
        <span class="maple-tab"><span class="i-carbon-store" aria-hidden="true" />红薯小铺</span>
      </NTab>
      <NTab name="shop">
        <span class="maple-tab"><span class="i-carbon-gift" aria-hidden="true" />兑换商店</span>
      </NTab>
    </NTabs>

    <div class="maple-content">
      <p v-if="loadError" class="maple-note" role="status">{{ loadError }}</p>
      <p v-else-if="marketClosed" class="maple-note" role="status">活动当前未开放，可查看已有活动数据。</p>
      <template v-if="tab === 'rules'">
        <section class="maple-card">
          <header class="maple-overview">
            <div>
              <h2>今日蜜薯收购价</h2>
              <p v-if="overview?.sharedToday">今日已分享</p>
            </div>
            <div class="maple-share-controls">
              <NButton
                secondary
                :disabled="marketClosed || overview?.seedsClaimed == null || overview.sharedToday !== false || pendingAction || loading || !!loadError"
                @click="submitAction('share')"
              >
                <template #icon>
                  <span class="i-carbon-share" />
                </template>
                分享
              </NButton>
            </div>
          </header>
          <dl class="maple-quote">
            <div><dt>初始收购价</dt><dd>{{ priceText(overview?.initialPrice) }}</dd></div>
            <div><dt>当前收购价</dt><dd>{{ priceText(overview?.currentPrice) }}</dd></div>
            <div><dt>分享加价</dt><dd>{{ priceText(overview?.shareBonus) }}</dd></div>
            <div><dt>分享奖励种子</dt><dd>{{ priceText(overview?.shareSeedCount) }}</dd></div>
          </dl>
        </section>

        <section class="maple-card p-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="font-semibold">出售蜜薯</h3>
              <p class="maple-note">可售库存 <strong>{{ amountText(overview?.sweetPotatoBalance) }}</strong></p>
              <p v-if="canSellPotatoes" class="maple-note">
                预计获得 {{ amountText(estimatedSale) }} 福气币
              </p>
            </div>
            <div class="flex items-center gap-2">
              <NInputNumber
                v-model:value="sellCount" class="w-24" size="small" :min="1" :max="Math.max(1, maximumPotatoSale)"
                :precision="0" :disabled="!maximumPotatoSale || pendingAction" aria-label="蜜薯出售数量"
              />
              <NButton secondary size="small" :disabled="!canSellPotatoes" @click="submitMarketTrade('sell')">
                {{ selectedFriendQuote ? `出售给 ${selectedFriendQuote.name}` : '出售给自家小铺' }}
              </NButton>
            </div>
          </div>
        </section>

        <section class="maple-card p-4">
          <h3 class="font-semibold">好友小铺比价</h3>
          <label for="maple-friend-shops" class="maple-note block">每行填一个好友 GID 和当天分享标识，用空格分开</label>
          <NInput
            id="maple-friend-shops" v-model:value="friendShopText" type="textarea"
            :autosize="{ minRows: 2, maxRows: 5 }" :disabled="friendShopLoading" :maxlength="800"
          />
          <div class="mt-2 flex flex-wrap items-center gap-3">
            <NButton secondary size="small" :loading="friendShopLoading" :disabled="!currentAccountId || !friendShopText.trim()" @click="compareFriendShops">
              比价
            </NButton>
            <p v-if="friendShopNotice" class="maple-note" aria-live="polite">{{ friendShopNotice }}</p>
            <NButton v-if="selectedFriendQuote" text size="small" @click="selectedShopGid = ''">
              改卖给自家小铺
            </NButton>
          </div>
          <ul v-if="friendShopQuotes.length" class="mt-3 space-y-2">
            <li v-for="quote in friendShopQuotes" :key="quote.gid" class="flex flex-wrap items-center justify-between gap-2">
              <span>{{ quote.name }} · {{ priceText(quote.price) }} 福气币/个 · 剩余 {{ amountText(quote.remaining) }}</span>
              <NButton
                secondary size="small" :disabled="marketClosed || !quote.canSell || Number(quote.remaining) <= 0 || pendingAction"
                :aria-pressed="selectedShopGid === quote.gid" @click="selectedShopGid = quote.gid; sellCount = 1"
              >
                {{ selectedShopGid === quote.gid ? '已选择' : '选此小铺' }}
              </NButton>
            </li>
          </ul>
        </section>

        <section class="maple-card p-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="font-semibold">收购提成</h3>
              <p class="maple-note">待领取 <strong>{{ amountText(overview?.pendingCommission) }}</strong> 福气币</p>
            </div>
            <NButton secondary size="small" :disabled="!canClaimCommission" @click="submitMarketTrade('claim-commission')">
              领取提成
            </NButton>
          </div>
          <div class="mt-3 flex flex-wrap gap-4">
            <BaseSwitch
              v-for="key in automationKeys" :key="key" :model-value="activityAutomation?.[key] ?? false"
              :disabled="activityAutomation == null || autoShareSaving" :label="automationLabels[key]"
              @update:model-value="saveActivityAutomation(key, $event)"
            />
          </div>
          <div v-if="mapleTask" class="mt-4 border-t border-[var(--ui-border)] pt-3 text-sm">
            <p class="font-medium">{{ taskStateLabels[mapleTask.state] }}</p>
            <dl class="maple-note mt-2 flex flex-wrap gap-x-6 gap-y-2">
              <div><dt>上次检查</dt><dd>{{ taskTime(mapleTask.lastStartedAt) }}</dd></div>
              <div><dt>上次确认</dt><dd>{{ taskTime(mapleTask.lastSuccessAt) }}</dd></div>
              <div><dt>{{ mapleTask.state === 'paused' ? '恢复时间' : '最早下次检查' }}</dt><dd>{{ taskTime(mapleTask.nextCheckAt) }}</dd></div>
            </dl>
            <p class="maple-note mt-2">
              {{ taskResultLabels[mapleTask.lastResult] }}<span v-if="mapleTask.reasons.length"> · {{ mapleTask.reasons.join(' · ') }}</span>
            </p>
          </div>
        </section>

        <div class="maple-records-trigger">
          <p class="maple-note">还可收购 <strong>{{ amountText(overview?.remainingPurchaseQuota) }}<span v-if="overview?.remainingPurchaseQuota != null"> 个</span></strong></p>
          <NButton secondary size="small" :disabled="!currentAccountId" @click="showRecords = true">
            <template #icon><span class="i-carbon-list" /></template>
            收购记录
          </NButton>
        </div>

        <div class="maple-grid">
          <section v-for="step in steps" :key="step.title" class="maple-card maple-step">
            <span class="maple-step__icon" aria-hidden="true"><span :class="step.icon" /></span>
            <div>
              <h3>{{ step.title }}</h3>
              <p v-if="step.status">{{ step.status }}</p>
              <p>{{ step.copy }}</p>
              <NButton
                v-if="step.title === '领取种子' && overview?.seedsClaimed === false"
                secondary size="small" :disabled="marketClosed || pendingAction || loading || !!loadError" @click="submitAction('claim-seeds')"
              >
                领取
              </NButton>
            </div>
          </section>
        </div>
      </template>

      <template v-else>
        <div class="maple-shop-heading">
          <p id="maple-exchange-status" class="maple-note">
            <span class="i-carbon-information" aria-hidden="true" />
            {{ overview?.catalog ? '剩余可兑 / 限购总量' : '剩余可兑 / 限购总量。剩余次数尚未获取。' }}
          </p>
          <p class="maple-shop-balance">
            <img :src="MAPLE_MARKET_CURRENCY_ICON" width="18" height="18" alt="">
            福气币余额 <strong>{{ amountText(exchangeBalance ?? overview?.coinBalance) }}</strong>
          </p>
        </div>

        <ul class="maple-grid" aria-label="兑换商品">
          <li v-for="item in exchangeGoods" :key="item.id" class="maple-card maple-good">
            <CommerceItemImage :src="item.image" />
            <div class="maple-good__main">
              <h3>{{ item.name }}</h3>
              <div class="maple-good__limit">
                {{ item.remaining ?? '未获取' }}/{{ item.limit }}
              </div>
            </div>
            <div class="maple-good__action">
              <span class="maple-good__price" :title="`单价 ${numberFormat.format(item.price)} 福气币`">
                <img :src="MAPLE_MARKET_CURRENCY_ICON" width="18" height="18" alt="福气币">
                <strong>{{ numberFormat.format(BigInt(item.price) * BigInt(item.quantity)) }}</strong>
              </span>
              <div class="maple-good__controls">
                <NInputNumber
                  :value="item.quantity"
                  :min="1" :max="item.maximum || 1" :precision="0"
                  size="small" class="maple-good__quantity"
                  :disabled="!canExchange(item)"
                  :input-props="{ 'aria-label': `${item.name}兑换数量`, inputmode: 'numeric' }"
                  @update:value="setExchangeQuantity(item, $event)"
                />
                <NButton
                  v-if="item.maximum > 1"
                  size="small" secondary :disabled="!canExchange(item) || item.quantity >= item.maximum"
                  :aria-label="`${item.name}最大可兑换数量`" @click="setExchangeQuantity(item, item.maximum)"
                >
                  最大
                </NButton>
                <NButton size="small" secondary :disabled="!canExchange(item)" :aria-label="`兑换${item.name}`" @click="exchangeItem(item)">
                  兑换
                </NButton>
              </div>
            </div>
          </li>
        </ul>
      </template>
    </div>

    <NModal v-model:show="showRecords" preset="card" title="收购记录" style="width: min(460px, calc(100vw - 32px))">
      <p v-if="recordsLoading" class="maple-note" role="status">正在读取收购记录…</p>
      <p v-else-if="recordsError" class="maple-note" role="alert">{{ recordsError }}</p>
      <p v-else-if="!purchaseRecords.length" class="maple-note">暂无收购记录</p>
      <ul v-else class="maple-records">
        <li v-for="(entry, index) in purchaseRecords" :key="index">
          <strong>{{ entry.name || '收购记录' }}</strong>
          <p>蜜薯 {{ amountText(entry.quantity) }} 个 · 福气币 {{ amountText(entry.total) }}</p>
          <p v-if="entry.commission !== '0'">分红 {{ amountText(entry.commission) }} 福气币</p>
          <time v-if="entry.timestamp > 0 && entry.timestamp <= 8640000000000">{{ dateFormat.format(entry.timestamp * 1000) }}</time>
        </li>
      </ul>
    </NModal>
    <ActivityRulesDialog :open="showRules" :rules="overview?.rules" @close="showRules = false" />
  </section>
</template>

<style scoped>
.maple-share-controls { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 12px; }

.maple-records-trigger { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.maple-records { display: grid; gap: 12px; max-height: 60vh; overflow: auto; margin: 0; padding: 0; list-style: none; }
.maple-records li { padding: 10px 12px; border: 1px solid var(--ui-border); border-radius: 10px; }
.maple-records p, .maple-records time { color: var(--ui-muted); font-size: 12px; }

.maple {
  min-width: 0;
  padding-bottom: 24px;
}

.maple :is(h1, h2, h3, p) {
  margin: 0;
}

.maple-head {
  display: flex;
  min-height: 44px;
  align-items: center;
  gap: 10px;
  padding-top: 16px;
}

.maple-head > img {
  flex: none;
  object-fit: contain;
}

.maple-head__title {
  min-width: 0;
}

.maple-head h1 {
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.3;
}

.maple-head p,
.maple-note {
  display: flex;
  align-items: baseline;
  gap: 5px;
  color: var(--ui-muted);
  font-size: 12px;
}

.maple-note > span,
.maple-head p > span {
  flex: none;
}

.maple-shop-heading,
.maple-shop-balance {
  display: flex;
  align-items: center;
}

.maple-shop-heading {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
}

.maple-shop-balance {
  gap: 6px;
  color: var(--ui-muted);
  font-size: 12px;
}

.maple-shop-balance strong {
  color: var(--ui-ink);
}

.maple-tabs {
  margin-top: 8px;
}

.maple-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.maple-content {
  display: grid;
  gap: 12px;
  padding-top: 16px;
}

.maple-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.maple-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}

.maple-card h2,
.maple-card h3 {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-700);
}

.maple-card p {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.6;
}

.maple-overview,
.maple-step {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.maple-overview {
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
}

.maple-quote {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 14px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
}

.maple-quote dt {
  color: var(--ui-muted);
  font-size: 12px;
}

.maple-quote dd {
  margin: 4px 0 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-700);
}

.maple-step__icon {
  display: grid;
  width: 36px;
  height: 36px;
  flex: none;
  place-items: center;
  border-radius: var(--ui-radius-control);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 18px;
}

.maple-good {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.maple-good__limit {
  margin-top: 4px;
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.maple-good__action {
  display: grid;
  justify-items: end;
  gap: 6px;
}

.maple-good__controls {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.maple-good__quantity {
  width: 104px;
}

.maple-good__price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-ink);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.maple-good__price img {
  object-fit: contain;
}

@media (max-width: 960px) {
  .maple-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .maple-quote {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .maple-card {
    padding: 12px;
  }

  .maple-good {
    gap: 8px;
  }

  .maple-good__action {
    grid-column: 1 / -1;
    grid-template-columns: 1fr auto;
    align-items: center;
    justify-items: stretch;
  }

  .maple-good__action .maple-good__price {
    justify-self: start;
  }

  .maple-good :deep(.item-image) {
    width: 44px;
    height: 44px;
  }
}
</style>
