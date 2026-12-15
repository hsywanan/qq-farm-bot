<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'
import DailyOverview from '@/components/DailyOverview.vue'
import GameTaskList from '@/components/GameTaskList.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const props = withDefaults(defineProps<{ mode?: 'gifts' | 'tasks' }>(), { mode: 'gifts' })
const store = useStatusStore()
const { dailyGifts, dailyGiftsLoading, dailyGiftsError, currentAccountConnected: connected } = storeToRefs(store)
const { currentAccountId } = storeToRefs(useAccountStore())
const emptyText = computed(() => !currentAccountId.value ? '请先选择账号' : !connected.value ? '启动账号后读取任务状态' : dailyGiftsLoading.value ? '正在读取…' : '暂无任务数据')
const giftOverview = computed(() => dailyGifts.value ? { ...dailyGifts.value, gifts: dailyGifts.value.gifts.filter(g => g.key !== 'task_claim') } : null)
async function refresh() {
  if (currentAccountId.value && connected.value)
    await store.fetchDailyGifts(currentAccountId.value)
}
watch([currentAccountId, connected], refresh, { immediate: true })
</script>

<template>
  <div class="min-w-0 space-y-4">
    <div class="flex justify-end">
      <BaseButton variant="secondary" :loading="dailyGiftsLoading" :disabled="!connected" @click="refresh">
        刷新{{ props.mode === 'gifts' ? '礼包状态' : '游戏任务' }}
      </BaseButton>
    </div>
    <p v-if="dailyGiftsError" class="feature-error" role="alert">
      {{ dailyGiftsError }}
    </p>
    <template v-if="props.mode === 'tasks'">
      <GameTaskList title="游戏任务" icon="i-carbon-task" :tasks="dailyGifts?.tasks || []" :empty-text="emptyText" />
      <GameTaskList title="成长任务" icon="i-carbon-growth" :tasks="dailyGifts?.growth?.tasks || []" :empty-text="emptyText" />
    </template>
    <DailyOverview v-else title="每日礼包" :daily-gifts="giftOverview" :empty-text="emptyText" />
  </div>
</template>
