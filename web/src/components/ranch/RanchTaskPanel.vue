<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'
import DailyOverview from '@/components/DailyOverview.vue'
import GameTaskList from '@/components/GameTaskList.vue'
import { useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'

const props = withDefaults(defineProps<{ mode?: 'gifts' | 'tasks' }>(), { mode: 'gifts' })

/**
 * 牧场每日礼包与游戏任务：与农场同一套展示，奖励由每日例程自动领取，这里只显示状态。
 * 每日任务、分享礼包是牧场自己的；邮箱、会员、月卡按账号与农场共用。
 */
const SHARED_GIFTS = ['email_rewards', 'vip_daily_gift', 'month_card_gift']

const statusStore = useStatusStore()
const { dailyGifts, dailyGiftsLoading, currentAccountConnected: isConnected } = storeToRefs(statusStore)
const { currentAccountId } = storeToRefs(useAccountStore())
const { state, loading } = storeToRefs(useRanchStore())
const { refresh: refreshRanch } = useRanchLoader('tasks')

const tasks = computed<any[]>(() => state.value?.tasks || [])
const dailyTasks = computed(() => tasks.value.filter(task => task.category === 'daily'))
const growthTasks = computed(() => tasks.value.filter(task => task.category === 'growth'))

const overview = computed(() => {
  const auto = (key: string): Record<string, any> => dailyGifts.value?.ranch?.gifts?.find(gift => gift.key === key) || {}
  const shared = (key: string) => dailyGifts.value?.gifts?.find((gift: any) => gift.key === key)
  const shareAuto = auto('daily_share')
  const shareGift = {
    enabled: true,
    mode: 'auto_claim',
    ...shareAuto,
    key: 'daily_share',
    label: '分享礼包',
    doneToday: !!state.value?.dailyShare?.claimed || !!shareAuto.doneToday,
  }
  const [email, vip, month] = SHARED_GIFTS.map(shared)
  const benefitAuto = auto('mall_free_gifts')
  const benefitState = state.value?.dailyBenefit
  const benefit = {
    enabled: true,
    ...benefitAuto,
    key: 'mall_free_gifts',
    label: '每日福利',
    doneToday: !!benefitState?.claimed || !!benefitAuto.doneToday,
  }
  const adAuto = dailyGifts.value?.ranch?.gifts?.find(gift => gift.key === 'ranch_ad_benefit')
  const ad = benefitState?.adBenefit
  const adGift = ad && Number(ad.checkedAt) >= Number(adAuto?.lastAt || 0)
    ? {
        key: 'ranch_ad_benefit',
        label: '看广告领福利',
        doneToday: ad.claimed,
        lastAt: ad.checkedAt,
        result: ad.available ? 'ad_required' : ad.claimed ? '' : 'ad_unavailable',
      }
    : adAuto
  return {
    timeZone: dailyGifts.value?.timeZone,
    adReady: adGift?.result === 'ad_required',
    gifts: [benefit, adGift, email, shareGift, vip, month].filter(Boolean),
  }
})

async function refreshGifts() {
  const id = String(currentAccountId.value || '')
  if (id && isConnected.value)
    await statusStore.fetchDailyGifts(id)
}
function refresh() {
  void refreshRanch()
  void refreshGifts()
}

watch([currentAccountId, isConnected], refreshGifts, { immediate: true })
</script>

<template>
  <div class="min-w-0 space-y-4">
    <div class="flex justify-end">
      <NButton :loading="loading || dailyGiftsLoading" :disabled="!isConnected" @click="refresh">
        刷新{{ props.mode === 'gifts' ? '礼包状态' : '游戏任务' }}
      </NButton>
    </div>
    <RanchGate @retry="refreshRanch">
      <div v-if="props.mode === 'tasks'" class="space-y-4">
        <GameTaskList title="游戏任务" icon="i-carbon-task" :tasks="dailyTasks" empty-text="暂无牧场每日任务" />
        <GameTaskList title="成长任务" icon="i-carbon-growth" :tasks="growthTasks" empty-text="暂无牧场成长任务" />
      </div>
      <template v-else>
        <p v-if="overview.adReady" class="feature-muted">
          在官方游戏牧场观看广告并领取后，可刷新核对领取状态。
        </p>
        <DailyOverview title="每日礼包" :daily-gifts="overview" empty-text="暂无牧场每日礼包数据" />
      </template>
    </RanchGate>
  </div>
</template>
