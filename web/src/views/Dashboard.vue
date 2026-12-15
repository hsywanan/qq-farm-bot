<script setup lang="ts">
import type { CareerHarvestSteal as Career } from '@/components/CareerHarvestSteal.vue'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import OverviewInventory from '@/components/OverviewInventory.vue'
import LevelForecast from '@/components/LevelForecast.vue'
import OverviewActivityCards from '@/components/OverviewActivityCards.vue'
import OverviewCareerPanel from '@/components/OverviewCareerPanel.vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import { getAccountLoginLabel, useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useStatusStore } from '@/stores/status'
import { formatFarmBucket } from '@/utils/farm-inventory'

const showAccountModal = ref(false)
async function handleAccountSaved() {
  showAccountModal.value = false
  await accountStore.fetchAccounts()
}

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const {
  status,
  diamondBalance,
  realtimeConnected,
} = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const isOnline = computed(() => !!currentAccount.value?.running && status.value?.connection?.connected === true)
const { dashboardItems: bagItems, loadedAccountId: bagAccountId } = storeToRefs(bagStore)
const dashboardItems = computed(() => bagAccountId.value === currentAccountId.value ? bagItems.value : [])
const lastBagFetchAt = ref(0)

const displayName = computed(() => {
  const account = accountStore.currentAccount

  // Try to use nickname from status (game server)
  const gameName = status.value?.status?.name
  if (gameName) {
    // 如果有备注，显示为“昵称（备注）”
    if (account?.name && account.name !== gameName) {
      return `${gameName} (${account.name})`
    }
    return gameName
  }

  // Check login status
  if (!status.value?.connection?.connected) {
    if (account) {
      // 如果有备注和昵称，显示为“昵称（备注）”
      if (account.name && account.nick && account.name !== account.nick) {
        return `${account.nick} (${account.name})`
      }
      return account.name || account.nick || '未登录'
    }
    return '未登录'
  }

  // Fallback to account name (usually ID) or '未命名'
  if (account) {
    // 如果有备注和昵称，显示为“昵称（备注）”
    if (account.name && account.nick && account.name !== account.nick) {
      return `${account.nick} (${account.name})`
    }
    return account.name || account.nick || '未命名'
  }
  return '未命名'
})

// Exp Rate & Time to Level
const expRate = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  if (!uptime)
    return '0/时'
  const hours = uptime / 3600
  const rate = hours > 0 ? (gain / hours) : 0
  return `${Math.floor(rate)}/时`
})

// Fertilizer & Collection
const fertilizerNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3002))

const career = ref<Career | null>(null)
const careerOwner = ref('')
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)
watch([currentAccountId, isOnline, () => liveStatus.value?.operations?.harvest, () => liveStatus.value?.operations?.steal],
  async ([accountId, online], _, onCleanup) => {
    if (careerOwner.value !== accountId)
      career.value = null
    if (!accountId || !online || !liveStatus.value)
      return
    const request = new AbortController()
    onCleanup(() => request.abort())
    try {
      const config = { headers: { 'x-account-id': accountId }, signal: request.signal, skipErrorToast: true }
      const { data } = await api.get('/api/lands', config)
      if (!request.signal.aborted && currentAccountId.value === accountId && data.ok) {
        careerOwner.value = accountId
        career.value = data.data.career ?? null
      }
    }
    catch {
      // 读取失败时继续显示同一账号上次取得的数据。
    }
  }, { immediate: true })

const inventory = computed(() => [
 { label: '普通化肥', value: formatFarmBucket(fertilizerNormal.value), icon: 'i-carbon-chemistry' },
 { label: '有机化肥', value: formatFarmBucket(fertilizerOrganic.value), icon: 'i-carbon-soil-moisture' },
 { label: '普通收藏点', value: formatPlainNumber(collectionNormal.value?.count), icon: 'i-carbon-bookmark' },
 { label: '典藏收藏点', value: formatPlainNumber(collectionRare.value?.count), icon: 'i-carbon-gem' },
])
const assets = computed(() => [
 { label: '金币', value: formatAssetAmount(status.value?.status?.gold), delta: status.value?.sessionGoldGained || 0 },
 { label: '点券', value: formatAssetAmount(status.value?.status?.coupon), delta: status.value?.sessionCouponGained || 0 },
 { label: '金豆豆', value: formatAssetAmount(status.value?.status?.goldBean), delta: 0 },
 { label: '钻石', value: formatAssetAmount(diamondBalance.value), delta: 0 },
])

// Next Check Countdown
const nextFarmCheck = ref('--:--:--')
const nextFriendCheck = ref('--:--:--')
const localUptime = ref(0)
let localNextFarmRemainSec = 0
let localNextFriendRemainSec = 0
let farmQuiet = false
let friendQuiet = false

function updateCountdowns() {
  // Update uptime
  if (!status.value?.connection?.connected) {
    nextFarmCheck.value = '账号未登录'
    nextFriendCheck.value = '账号未登录'
  }
  else {
    localUptime.value++
    const paused = Number(status.value?.automationPausedUntil || 0) > Date.now()
    if (paused) {
      nextFarmCheck.value = '已暂停'
    }
    else if (farmQuiet) {
      nextFarmCheck.value = '静默中'
    }
    else if (localNextFarmRemainSec > 0) {
      localNextFarmRemainSec--
      nextFarmCheck.value = formatDuration(localNextFarmRemainSec)
    }
    else {
      nextFarmCheck.value = '巡查中...'
    }

    if (paused) {
      nextFriendCheck.value = '已暂停'
    }
    else if (friendQuiet) {
      nextFriendCheck.value = '静默中'
    }
    else if (localNextFriendRemainSec > 0) {
      localNextFriendRemainSec--
      nextFriendCheck.value = formatDuration(localNextFriendRemainSec)
    }
    else {
      nextFriendCheck.value = '巡查中...'
    }
  }
}

watch(() => status.value?.nextChecks, (nextChecks) => {
  if (nextChecks) {
    // Only update local counters if they are significantly different or 0
    // Actually, we should sync from server periodically.
    // Here we just take server value when it comes.
    localNextFarmRemainSec = nextChecks.farmRemainSec || 0
    // 统一好友农场巡查倒计时；兼容旧 Worker 返回的帮助/偷菜字段。
    localNextFriendRemainSec = nextChecks.friendRemainSec
      ?? nextChecks.helpRemainSec
      ?? nextChecks.stealRemainSec
      ?? 0
    farmQuiet = !!nextChecks.farmQuiet
    friendQuiet = nextChecks.friendQuiet
      ?? nextChecks.helpQuiet
      ?? nextChecks.stealQuiet
      ?? false
    updateCountdowns() // Update immediately
  }
}, { immediate: true })

watch(() => status.value?.uptime, (uptime) => {
  if (uptime !== undefined)
    localUptime.value = uptime
}, { immediate: true })

function formatDuration(seconds: number) {
  if (seconds <= 0)
    return '00:00:00'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)

  const pad = (n: number) => n.toString().padStart(2, '0')

  if (d > 0)
    return `${d}天 ${pad(h)}:${pad(m)}:${pad(s)}`
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

const OP_META: Record<string, { label: string, icon: string, color: string }> = {
  harvest: { label: '收获', icon: 'i-carbon-wheat', color: 'text-green-500' },
  farming: { label: '一键务农', icon: 'i-carbon-agriculture-analytics', color: 'text-yellow-500' },
  fertilize: { label: '施肥', icon: 'i-carbon-chemistry', color: 'text-emerald-500' },
  plant: { label: '种植', icon: 'i-carbon-sprout', color: 'text-lime-500' },
  steal: { label: '偷菜', icon: 'i-carbon-run', color: 'text-orange-500' },
  helpFarming: { label: '帮务农', icon: 'i-carbon-collaborate', color: 'text-yellow-400' },
  taskClaim: { label: '任务', icon: 'i-carbon-task-complete', color: 'text-indigo-500' },
  sell: { label: '出售', icon: 'i-carbon-currency-dollar', color: 'text-pink-500' },
}

const filteredOperations = computed(() => {
  const ops = status.value?.operations || {}
  const result: Record<string, number> = {}
  for (const key of Object.keys(ops)) {
    if (key !== 'upgrade' && key !== 'levelUp') {
      result[key] = ops[key]
    }
  }
  return result
})

const todayOperations = computed(() => Object.entries(filteredOperations.value).map(([key, count]) => ({
  key, count, label: OP_META[key]?.label || key, icon: OP_META[key]?.icon,
})))
const patrols = computed(() => [
  { label: '巡查', icon: 'i-carbon-sprout text-green-500', value: nextFarmCheck.value },
  { label: '好友巡查', icon: 'i-carbon-collaborate text-blue-500', value: nextFriendCheck.value },
])

const platformLabel = computed(() => getAccountLoginLabel(accountStore.currentAccount))
const accountAvatar = computed(() => {
  const account = accountStore.currentAccount
  if (!account)
    return ''
  const live = String(status.value?.accountId || '') === String(account.id || '')
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return live || String(account.avatar || '').trim()
})
const failedAccountAvatar = ref('')

watch(accountAvatar, () => {
  failedAccountAvatar.value = ''
})

function handleAccountAvatarError(event: Event) {
  failedAccountAvatar.value = (event.currentTarget as HTMLImageElement | null)?.getAttribute('src') || ''
}

function formatPlainNumber(value: unknown) {
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : '0'
}

function getExpPercent(p: any) {
  if (!p || !p.needed)
    return 0
  return Math.min(100, Math.max(0, (p.current / p.needed) * 100))
}

function formatAssetAmount(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)).toLocaleString('zh-CN') : '0'
}

async function refreshBag(force = false) {
  if (!currentAccountId.value)
    return
  if (!currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return

  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return
  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refreshDiamond() {
  if (!currentAccountId.value || !currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return
  await statusStore.fetchDiamond(currentAccountId.value)
}

async function refresh() {
  if (currentAccountId.value) {
    const acc = currentAccount.value
    if (!acc)
      return

    // 首次加载、断线兜底时走 HTTP；连接正常时优先走 WS 实时推送
    if (!realtimeConnected.value) {
      await statusStore.fetchStatus(currentAccountId.value)
    }


    // 仅在账号已运行且连接就绪后拉背包，避免启动阶段触发500
    await refreshBag()
  }
}


watch(currentAccountId, async () => {
  diamondBalance.value = 0
  await refresh()
  await refreshDiamond()
})

watch(() => status.value?.connection?.connected, (connected) => {
  if (connected) {
    refreshBag(true)
    refreshDiamond()
  }
})

function operationsEqual(next: Record<string, unknown> | null | undefined, prev: Record<string, unknown> | null | undefined) {
  const nextOperations = next || {}
  const prevOperations = prev || {}
  const nextKeys = Object.keys(nextOperations)
  const prevKeys = Object.keys(prevOperations)
  return nextKeys.length === prevKeys.length && nextKeys.every(key => nextOperations[key] === prevOperations[key])
}

watch(() => status.value?.operations, (next, prev) => {
  if (!realtimeConnected.value || operationsEqual(next, prev))
    return
  refreshBag()
})

onMounted(async () => {
  await refresh()
  await refreshDiamond()
})

// Countdown timer (every 1s)
useIntervalFn(updateCountdowns, 1000)
</script>

<template>
  <div class="farm-overview">
    <div v-if="!currentAccount" class="onboarding">
      <span class="onboarding__icon i-carbon-sprout" aria-hidden="true" />
      <div><h2>从一个农场开始。</h2><p>添加游戏账号，在这里查看生长进度、巡查与每日收获。</p></div>
      <button class="overview-button" type="button" @click="showAccountModal = true">添加账号</button>
    </div>

    <div class="overview-top">
      <section class="account-summary" aria-label="账号与资产">
        <div class="account-summary__main">
          <div class="account-identity">
            <div class="account-identity__avatar">
              <img v-if="accountAvatar && accountAvatar !== failedAccountAvatar" :key="accountAvatar" :src="accountAvatar" alt="" width="76" height="76" @error="handleAccountAvatarError">
              <span v-else class="i-carbon-user-avatar" aria-hidden="true" />
            </div>
            <div class="account-identity__text">
              <p class="account-identity__status"><i :class="{ online: isOnline }" />{{ isOnline ? '正在打理农场' : currentAccount ? '账号离线' : '尚未添加账号' }}<span v-if="platformLabel">{{ platformLabel }}</span></p>
              <h2 :title="displayName">{{ currentAccount ? displayName : '你的农场，井井有条。' }}</h2>
              <p class="account-identity__uptime">{{ isOnline ? `本次已运行 ${formatDuration(localUptime)}` : '上线后同步游戏进度与资产' }}</p>
            </div>
          </div>
          <div class="level-progress" :aria-label="`等级 ${status?.status?.level || 0}，经验进度 ${Math.floor(getExpPercent(status?.levelProgress))}%`">
            <svg class="level-progress__ring" viewBox="0 0 104 104" aria-hidden="true"><circle cx="52" cy="52" r="45" /><circle class="level-progress__value" cx="52" cy="52" r="45" :stroke-dasharray="`${getExpPercent(status?.levelProgress) * 2.8274} 282.74`" /></svg>
            <div><span>等级</span><strong>{{ currentAccount ? status?.status?.level || 0 : '—' }}</strong></div>
          </div>
        </div>
        <div class="account-summary__progress">
          <span>经验 <b>{{ currentAccount ? formatPlainNumber(status?.levelProgress?.current) : '—' }} / {{ status?.levelProgress?.needed ? formatPlainNumber(status.levelProgress.needed) : '—' }}</b></span>
          <span>本次效率 <b>{{ currentAccount ? expRate : '—' }}</b></span>
        </div>
        <LevelForecast v-if="isOnline" class="account-summary__forecast" :forecast="status?.levelForecast" />
        <div class="asset-ledger">
          <div v-for="asset in assets" :key="asset.label" class="asset-ledger__item">
            <span class="asset-ledger__label">{{ asset.label }}</span>
            <strong>{{ currentAccount ? asset.value : '—' }}</strong>
            <small v-if="asset.delta" :class="asset.delta > 0 ? 'positive' : 'negative'">本次 {{ asset.delta > 0 ? '+' : '' }}{{ formatPlainNumber(asset.delta) }}</small>
          </div>
        </div>
      </section>

      <OverviewInventory :items="inventory" :available="!!currentAccount" />
    </div>

    <div class="overview-activity">
      <OverviewActivityCards :online="isOnline" :patrols="patrols" :operations="todayOperations" />
    </div>
    <OverviewCareerPanel v-if="career && careerOwner === currentAccountId" :career="career" title="农场生涯" />

    <section class="overview-log" aria-label="运行日志">
      <RunLogPanel default-module="farm" :max-logs="200" list-class="max-h-[45vh] min-h-[220px] flex-1" />
    </section>
    <AccountModal :show="showAccountModal" @close="showAccountModal = false" @saved="handleAccountSaved" />
  </div>
</template>

<style scoped>
.farm-overview { display:flex; flex-direction:column; gap:24px; }
.overview-top { display:grid; grid-template-columns:minmax(0,1.7fr) minmax(260px,1fr); gap:24px; align-items:stretch; }
.account-summary { min-width:0; background:var(--ui-surface-solid); border-radius:20px; padding:28px 28px 0; border:1px solid var(--ui-border); }
.account-summary__main { display:flex; align-items:center; justify-content:space-between; gap:20px; }
.account-identity { display:flex; min-width:0; align-items:center; gap:16px; }
.account-identity__avatar { display:grid; place-items:center; width:76px; height:76px; flex:none; border-radius:16px; color:var(--ui-muted); background:var(--ui-bg-soft); font-size:32px; overflow:hidden; }
.account-identity__avatar img { width:100%; height:100%; object-fit:cover; }
.account-identity__text { min-width:0; }
.account-identity h2 { font-size:25px; letter-spacing:-.7px; line-height:1.4; font-weight:650; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin:7px 0 4px; }
.account-identity__status { display:flex; gap:7px; align-items:center; flex-wrap:wrap; color:var(--ui-muted); font-size:11px; }
.account-identity__status i { width:6px; height:6px; border-radius:50%; background:var(--ui-subtle); }
.account-identity__status i.online { background:#248a3d; }
.account-identity__status span { padding-left:7px; border-left:1px solid var(--ui-border-strong); }
.account-identity__uptime { color:var(--ui-muted); font-size:12px; }
.level-progress { position:relative; flex:none; height:104px; width:104px; }
.level-progress__ring { width:100%; height:100%; fill:none; stroke:var(--ui-bg-soft); stroke-width:5; transform:rotate(-90deg); }
.level-progress__ring .level-progress__value { stroke:#248a3d; stroke-linecap:round; }
.level-progress > div { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; }
.level-progress span { font-size:10px; color:var(--ui-muted); }
.level-progress strong { font-size:30px; line-height:1.2; letter-spacing:-1px; }
.account-summary__progress { display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; margin:20px 0; color:var(--ui-muted); font-size:12px; font-variant-numeric:tabular-nums; }
.account-summary__progress b { color:var(--ui-ink); font-weight:500; margin-left:6px; }
.account-summary__forecast { margin-top:0 !important; padding-bottom:16px; color:var(--ui-muted); }
.asset-ledger { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border-top:1px solid var(--ui-border); padding:20px 0 24px; gap:12px; }
.asset-ledger__item { display:flex; min-width:0; flex-direction:column; gap:5px; }
.asset-ledger__label { font-size:11px; color:var(--ui-muted); }
.asset-ledger__item strong { font-size:24px; font-weight:600; letter-spacing:-.8px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.asset-ledger__item small { font-size:11px; }
.positive { color:var(--ui-teal); } .negative { color:var(--ui-danger); }
.overview-activity { display:grid; grid-template-columns:minmax(260px,1fr) minmax(0,1.7fr); gap:24px; }
.overview-log { min-width:0; background:var(--ui-surface-solid); border:1px solid var(--ui-border); border-radius:16px; padding:24px; }
.onboarding { display:flex; align-items:center; gap:18px; padding:24px 28px; border:1px solid var(--ui-border); border-radius:16px; background:var(--ui-surface-solid); }
.onboarding__icon { width:36px; height:36px; color:var(--ui-teal); flex:none; }
.onboarding h2 { font-size:20px; font-weight:600; letter-spacing:-.5px; }
.onboarding p { color:var(--ui-muted); margin-top:6px; font-size:13px; line-height:1.6; }
.overview-button { flex:none; margin-left:auto; border-radius:8px; padding:10px 16px; background:var(--ui-primary-fill); color:white; font-size:13px; font-weight:500; }
.overview-button:hover { filter:brightness(1.1); }
@media (max-width:1099px) { .overview-top { grid-template-columns:minmax(0,1fr); } .account-summary { padding-top:24px; } .overview-activity { grid-template-columns:minmax(240px,1fr) minmax(0,1.3fr); } }
@media (max-width:639px) {
  .farm-overview { gap:16px; } .overview-top,.overview-activity { display:flex; flex-direction:column; gap:16px; }
  .account-summary { padding:20px 18px 0; border-radius:16px; } .account-summary__main { gap:8px; }
  .account-identity { gap:10px; } .account-identity__avatar { width:60px; height:60px; border-radius:12px; font-size:24px; }
  .account-identity h2 { font-size:19px; } .account-identity__uptime { font-size:11px; } .level-progress { width:76px; height:76px; }
  .level-progress strong { font-size:24px; } .asset-ledger { grid-template-columns:repeat(2,minmax(0,1fr)); gap:20px; } .asset-ledger__item strong { font-size:24px; }
  .overview-log { padding:18px 14px; } .onboarding { padding:20px; flex-wrap:wrap; gap:12px; } .onboarding__icon { display:none; } .overview-button { margin-left:0; width:100%; min-height:44px; }
}
</style>
