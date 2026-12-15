<script setup lang="ts">
import { useDebounceFn, useNow } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { BUCKETS, formatCount, formatDuration, formatHours, RANCH_IMAGE, sortFacilities, useRanchClock, useRanchLoader, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import LevelForecast from '@/components/LevelForecast.vue'
import OverviewActivityCards from '@/components/OverviewActivityCards.vue'
import OverviewCareerPanel from '@/components/OverviewCareerPanel.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { getAccountLoginLabel, useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, currentAccountConnected: isOnline } = storeToRefs(useStatusStore())
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('overview')
const { remainingSeconds } = useRanchClock()
useRanchUnmountReset()

const facilities = computed<any[]>(() => sortFacilities(state.value?.facilities || []))
const pens = computed(() => facilities.value.filter(f => f.ranch))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))
const blocked = computed(() => animals.value.filter(({ animal }) => animal.grassBlocked).length)

const displayName = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? status.value?.status?.name : ''
  const name = live || account?.nick || account?.name || '我的牧场'
  return account?.name && account.name !== name ? `${name} (${account.name})` : name
})
const avatar = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? String(status.value?.status?.avatarUrl || '').trim() : ''
  return live || String(account?.avatar || '').trim()
})
const failedAvatar = ref('')
watch(avatar, () => failedAvatar.value = '')
const platformLabel = computed(() => getAccountLoginLabel(currentAccount.value))
const clock = useNow({ interval: 1000 })
const statusReceivedAt = ref(Date.now())
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)
watch(liveStatus, () => { statusReceivedAt.value = Date.now() }, { immediate: true })
const statusAge = computed(() => Math.max(0, Math.floor((clock.value.getTime() - statusReceivedAt.value) / 1000)))
const uptime = computed(() => liveStatus.value ? (Number(liveStatus.value.uptime) || 0) + statusAge.value : 0)
const expRate = computed(() => {
  const rate = state.value?.experience?.expPerHour
  return typeof rate === 'number' && Number.isFinite(rate) ? `${formatCount(Math.floor(rate))}/时` : '待统计'
})

const expPercent = computed(() => {
  const needed = Number(state.value?.neededExp) || 0
  return needed > 0 ? Math.min(100, Math.max(0, Number(state.value.currentExp) / needed * 100)) : 100
})
const expHint = computed(() => {
  if (!state.value?.neededExp)
    return '牧场已满级'
  const remain = Number(state.value.neededExp) - Number(state.value.currentExp)
  return `距 Lv.${Number(state.value.level) + 1} 还差 ${formatCount(Math.max(0, remain))} 经验`
})

const currency = (id: number) => state.value?.currencies?.find((c: any) => Number(c.id) === id)
const assetTiles = computed(() => [1007, 1002, 1005, 1008].map(id => currency(id)).filter(Boolean))
const stockTiles = computed(() => {
  const buckets = BUCKETS.map(bucket => ({
    key: bucket.id,
    label: bucket.name,
    image: bucket.image,
    value: formatHours(state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0),
    hours: true,
  }))
  const dung = currency(7002)
  return [
    { key: 7001, label: '牧草', image: RANCH_IMAGE(7001), value: formatCount(state.value?.grass ?? 0), hours: false },
    ...(dung ? [{ key: 7002, label: dung.name, image: dung.image, value: formatCount(dung.count), hours: false }] : []),
    ...buckets,
  ]
})

function countdown(remain: number | null | undefined, quiet: boolean | undefined) {
  if (!isOnline.value) return '账号未登录'
  if (Number(liveStatus.value?.automationPausedUntil || 0) > Date.now()) return '已暂停'
  if (quiet) return '静默中'
  if (remain === null) return '暂无待巡查'
  if (remain === undefined) return '--:--:--'
  const seconds = Math.max(0, remain - statusAge.value)
  return seconds ? formatUptime(seconds) : '巡查中…'
}
function formatUptime(seconds: number) {
  const part = (value: number) => String(Math.floor(value)).padStart(2, '0')
  return `${part(seconds / 3600)}:${part(seconds / 60 % 60)}:${part(seconds % 60)}`
}
const patrols = computed(() => {
  const next = liveStatus.value?.ranchNextChecks
  return [
    { label: '巡查', icon: 'i-fa-solid-paw text-green-500', value: countdown(next?.ownRemainSec, next?.ownQuiet) },
    { label: '好友巡查', icon: 'i-carbon-collaborate text-blue-500', value: countdown(next?.friendRemainSec, next?.friendQuiet) },
  ]
})

const refreshAfterOperation = useDebounceFn((accountId: string) => {
  if (accountId === currentAccountId.value && isOnline.value && !loading.value)
    void refresh()
}, 750)
watch(() => [liveStatus.value?.ranchOperations?.harvest, liveStatus.value?.ranchOperations?.produce] as const,
  ([harvest, produce], [previousHarvest, previousProduce]) => {
    if (state.value?.unlocked && currentAccountId.value && (harvest !== previousHarvest || produce !== previousProduce))
      void refreshAfterOperation(currentAccountId.value)
  })

const todayOperations = computed(() => {
  const operations = liveStatus.value?.ranchOperations
  return [
    { key: 'harvest', label: '收获', icon: 'i-fa-solid-egg', count: formatCount(operations?.harvest ?? 0) },
    { key: 'produce', label: '生产', icon: 'i-fa-solid-paw', count: formatCount(operations?.produce ?? 0) },
    { key: 'helpFarming', label: '帮忙', icon: 'i-carbon-collaborate', count: formatCount(operations?.helpFarming ?? 0) },
    { key: 'steal', label: '偷取', icon: 'i-carbon-run', count: formatCount(operations?.steal ?? 0) },
  ]
})

function facilityMeter(f: any) {
  if (f.state === 2)
    return { text: '待建造', percent: 0 }
  if (f.upgradeState)
    return { text: `升级中 · ${formatDuration(remainingSeconds(f.upgradeEndTime))}`, percent: 0 }
  if (f.ranch)
    return { text: `${f.ranch.count} / ${f.ranch.capacity}`, percent: f.ranch.capacity ? f.ranch.count / f.ranch.capacity * 100 : 0 }
  if (f.feed)
    return { text: `牧草 ${f.feed.count} / ${f.capacity}`, percent: f.capacity ? f.feed.count / f.capacity * 100 : 0 }
  return { text: `容量 ${f.capacity}`, percent: 0 }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-5">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <RanchGate v-else @retry="refresh">
      <div class="overview-band">
        <div class="overview-grid">
          <!-- 账号：身份、在线状态与牧场等级 -->
          <section class="ov-card ov-account">
            <div class="ov-account__head">
              <div class="ov-avatar" :class="{ 'is-online': isOnline }">
                <img v-if="avatar && avatar !== failedAvatar" :key="avatar" :src="avatar" alt="" @error="failedAvatar = avatar">
                <span v-else class="i-carbon-user-avatar" />
                <i class="ov-avatar__dot" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="ov-account__name-row">
                  <strong class="ov-account__name" :title="displayName">{{ displayName }}</strong>
                  <span class="ov-level">Lv.{{ state.level }}</span>
                </div>
                <div class="ov-presence">
                  <span class="ov-presence__state" :class="isOnline ? 'is-online' : 'is-offline'">{{ isOnline ? '在线' : '离线' }}</span>
                  <span v-if="isOnline && liveStatus" class="ov-presence__item"><span class="i-carbon-time" />已运行 {{ formatUptime(uptime) }}</span>
                  <span v-if="platformLabel" class="ov-presence__item">{{ platformLabel }}</span>
                </div>
              </div>
              <NButton circle quaternary :loading="loading" title="刷新牧场" aria-label="刷新牧场" @click="refresh">
                <template #icon>
                  <span class="i-carbon-renew" />
                </template>
              </NButton>
            </div>

            <div class="ov-exp">
              <div class="ov-exp__labels">
                <span>经验</span>
                <span class="ov-exp__value">
                  {{ formatCount(state.currentExp) }} / {{ state.neededExp ? formatCount(state.neededExp) : '—' }}
                  <b>{{ Math.floor(expPercent) }}%</b>
                </span>
              </div>
              <div class="ov-exp__track">
                <div class="ov-exp__bar" :style="{ width: `${expPercent}%` }" />
              </div>
            </div>

            <div class="ov-account__foot">
              <span>本次经验/时 <b>{{ expRate }}</b></span>
              <LevelForecast v-if="isOnline && state.experience?.forecast" space="ranch" :forecast="state.experience.forecast" />
              <span v-else>{{ expHint }}</span>
            </div>
          </section>

          <!-- 资产 -->
          <section class="ov-card">
            <h3 class="ov-card__title">
              资产
            </h3>
            <div class="ov-tiles">
              <div v-for="item in assetTiles" :key="item.id" class="ov-tile">
                <span class="ov-tile__label"><img class="ov-tile__img" :src="item.image" alt="">{{ item.name }}</span>
                <strong class="ov-tile__value" :title="formatCount(item.count)">{{ formatCount(item.count) }}</strong>
              </div>
            </div>
          </section>

          <!-- 库存：牧草、便便与罐头桶 -->
          <section class="ov-card">
            <h3 class="ov-card__title">
              库存
            </h3>
            <div class="ov-tiles">
              <div v-for="item in stockTiles" :key="item.key" class="ov-tile">
                <span class="ov-tile__label"><img class="ov-tile__img" :src="item.image" alt="">{{ item.label }}</span>
                <strong class="ov-tile__value">{{ item.value }}</strong>
              </div>
            </div>
          </section>
        </div>

        <OverviewCareerPanel v-if="state.career" :key="currentAccountId" :career="state.career" title="牧场生涯" />
      </div>

      <div v-if="blocked" class="ranch-alert" role="status">
        <span class="i-carbon-warning-alt" aria-hidden="true" />
        <span>牧草不足，{{ blocked }} 只动物已暂停成长。</span>
        <BaseButton variant="text" size="sm" to="/ranch/personal?tab=facilities">
          去补充牧草
        </BaseButton>
      </div>

      <div class="flex flex-1 flex-col items-stretch gap-6 md:flex-row">
        <!-- 运行日志按账号记录，与农场概览共用 -->
        <RunLogCard />

        <div class="min-w-0 flex flex-col gap-6 md:w-1/4 md:self-start">
          <OverviewActivityCards :online="isOnline" :patrols="patrols" :operations="todayOperations" />

          <!-- 设施 -->
          <section class="farm-card rounded-2xl p-5">
            <h3 class="mb-4 flex items-center gap-2 text-lg font-display font-medium">
              <span class="i-carbon-building" /> <span>牧场设施</span>
            </h3>
            <div class="ranch-facilities">
              <div v-for="f in facilities" :key="f.id" class="ranch-facility" :class="{ 'is-pending': f.state === 2 }">
                <div class="ranch-facility__row">
                  <span class="ranch-facility__name">{{ f.name }}<small>Lv.{{ f.level }}</small></span>
                  <span class="ranch-facility__value">{{ facilityMeter(f).text }}</span>
                </div>
                <div class="ranch-facility__track" aria-hidden="true">
                  <i :style="{ width: `${Math.min(100, facilityMeter(f).percent)}%` }" />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </RanchGate>
  </div>
</template>

<style scoped src="@/styles/overview.css"></style>

<style scoped>
.overview-band {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ov-account__head > :deep(.n-button) {
  align-self: flex-start;
}

.ov-tile__img {
  width: 16px;
  height: 16px;
  flex: none;
  object-fit: contain;
}

.ranch-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 10px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 30%, transparent);
  border-radius: var(--ui-radius-control);
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-size: 13px;
}

.ranch-alert > :last-child {
  margin-left: auto;
}

.ranch-facilities {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ranch-facility__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.ranch-facility__name {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.ranch-facility__name small {
  color: var(--ui-subtle);
  font-size: 11px;
  font-weight: var(--fw-500);
}

.ranch-facility__value {
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.ranch-facility__track {
  height: 6px;
  margin-top: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.ranch-facility__track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #9fd17d, var(--ui-primary));
  transition: width 0.4s ease;
}

.ranch-facility.is-pending {
  opacity: 0.6;
}
</style>
