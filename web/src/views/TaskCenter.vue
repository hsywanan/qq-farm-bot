<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import RanchTaskPanel from '@/components/ranch/RanchTaskPanel.vue'
import TaskPanel from '@/components/TaskPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { describeScheduledTask, scheduledTaskTime, taskMatchesSpace } from '@/utils/task-presentation'

const { accountId, data, error, loading, busy, load, act } = useAccountResource<{ history: any[], schedules: any, routines: any, ranchPending: any[] }>('/api/task-center')
const route = useRoute()
const router = useRouter()
const space = computed(() => route.meta.gameSpace === 'ranch' ? 'ranch' : 'farm')
const activeTab = computed({
  get: () => route.query.tab === 'records' ? 'records' : 'tasks',
  set: (tab: string) => { void router.replace({ query: { ...route.query, tab }, hash: route.hash }) },
})
const history = computed(() => (data.value?.history || []).filter((row: any) => row.task.startsWith('ranch:') ? space.value === 'ranch' : space.value === 'farm'))
const schedules = computed<any[]>(() => (data.value?.schedules?.worker?.schedulers || []).filter((s: any) => !['network', 'ace'].includes(s.namespace)).flatMap((s: any) => s.tasks.map((t: any) => ({ ...t, namespace: s.namespace, ...describeScheduledTask(s.namespace, t.name) }))).filter((task: any) => taskMatchesSpace(task.namespace, task.name, space.value)))
const scheduleGroups = computed(() => [
  { key: 'game', label: '巡查与自动处理' },
  { key: 'maintenance', label: '面板运行' },
].map(group => ({ ...group, tasks: schedules.value.filter(task => task.category === group.key) })).filter(group => group.tasks.length))
const taskNames: Record<string, string> = { 'commerce:purchase': '商城与商店购买', 'placeTravelItem': '派遣宠物旅行', 'sendTravelInvite': '邀请好友同游', 'unlockTravelPass': '解锁川蜀纪行进阶奖励', 'claimTravelPass': '领取川蜀纪行奖励', 'claimTravelInitialItem': '领取旅行初始道具', 'claimTravelLetter': '领取旅行信件', 'claimTravelSettle': '领取旅行结算', 'buyTravelFood': '购买旅行食物', 'unlockTravelCard': '解锁旅行明信片', 'withdrawTravelDog': '收回守护宠物', 'deployTravelDog': '派遣守护宠物', 'purchaseRareShop': '稀有商店购买', 'applyCloseFriend': '申请密友', 'acceptCloseFriend': '接受密友申请', 'rejectCloseFriend': '拒绝密友申请', 'dissolveCloseFriend': '解除密友', 'setCloseFriendRemark': '修改密友称谓', 'claimCloseFriendReward': '领取密友奖励' }
const reviewing = ref<any>(null)
watch(accountId, () => {
  reviewing.value = null
})
const labels: Record<string, string> = { running: '执行中', confirmed: '已确认', rejected: '已拒绝', uncertain: '待核验', reviewed: '已人工核对' }
async function review() {
  try {
    await act('/api/task-center/review', { id: reviewing.value.id })
    reviewing.value = null
  }
  catch { /* Error remains visible. */ }
}
</script>

<template>
  <div class="page-stack min-w-0">
    <PageTabs v-model:value="activeTab" aria-label="任务中心分类">
      <NTab name="tasks">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-task" aria-hidden="true" />任务</span>
      </NTab>
      <NTab name="records">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-document" aria-hidden="true" />操作记录</span>
      </NTab>
    </PageTabs>
    <div v-if="activeTab === 'tasks'" class="min-w-0 space-y-4">
      <RanchTaskPanel v-if="space === 'ranch'" mode="tasks" />
      <TaskPanel v-else mode="tasks" />
      <section class="min-w-0 farm-card rounded-xl p-4">
        <header class="mb-4 flex items-center justify-between gap-3">
          <h2 class="text-base font-semibold">
            自动任务
          </h2><BaseButton variant="secondary" :loading="loading" @click="load">
            刷新运行状态
          </BaseButton>
        </header>
        <p v-if="error" class="feature-error" role="alert">
          {{ error }}
        </p>
        <p v-if="!schedules.length" class="feature-muted">
          当前空间暂无自动任务，或账号尚未运行。
        </p>
        <section v-for="group in scheduleGroups" :key="group.key" class="scheduled-group" :aria-label="group.label">
          <h3>{{ group.label }}</h3>
          <div class="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <article v-for="task in group.tasks" :key="`${task.namespace}:${task.name}`" class="min-w-0 border border-[var(--ui-border)] rounded-xl p-4">
              <div class="flex items-start justify-between gap-3">
                <strong class="text-sm">{{ task.label }}</strong><span class="shrink-0 text-xs text-[var(--ui-muted)]">{{ task.running ? '正在执行' : '等待执行' }}</span>
              </div>
              <p class="feature-muted mt-2">
                {{ task.description }}
              </p>
              <p class="feature-muted mt-2">
                已运行 {{ task.runCount }} 次 · 下次执行 {{ scheduledTaskTime(task.nextRunAt) }}
              </p>
            </article>
          </div>
        </section>
      </section>
    </div>
    <section v-else class="feature-surface">
      <header class="feature-heading">
        <p>记录操作回执；进程中断留下的结果不会自动重试。</p><BaseButton variant="secondary" :loading="loading" @click="load">
          刷新
        </BaseButton>
      </header>
      <p v-if="error" class="feature-error" role="alert">
        {{ error }}
      </p>
      <h2 class="text-lg font-semibold">
        操作记录
      </h2>
      <p v-if="!history.length" class="feature-muted">
        暂无操作记录。账号离线时也能查看已保存的记录。
      </p>
      <article v-for="task in history" :key="task.id" class="feature-row">
        <div class="flex-1">
          <strong>{{ taskNames[task.task] || (task.task.startsWith('solar:') ? '节令自动任务' : '其他游戏操作') }}</strong><p class="feature-muted">
            {{ new Date(task.started).toLocaleString() }} · {{ labels[task.state] || task.state }}
          </p><p v-if="task.note">
            {{ task.note }}
          </p>
        </div><BaseButton v-if="task.state === 'uncertain'" variant="secondary" :disabled="busy" @click="reviewing = task">
          已核对游戏结果
        </BaseButton>
      </article>
      <template v-if="space === 'ranch'">
        <h2>牧场待核验</h2>
        <p v-if="!data?.ranchPending?.length" class="feature-muted">
          暂无待核验操作。
        </p>
        <article v-for="row in data?.ranchPending || []" :key="row.id" class="feature-row">
          <div class="min-w-0 flex-1">
            <strong>{{ row.label }}</strong><p class="feature-muted">
              {{ new Date(row.createdAt).toLocaleString() }} · 结果待核对，相关资源仍受保护。
            </p>
          </div>
          <BaseButton to="/ranch/personal" variant="secondary">
            前往牧场核对
          </BaseButton>
        </article>
      </template>
    </section>
    <ConfirmModal :show="!!reviewing" title="确认已核对" message="请先到游戏中核对本次操作是否已生效。确认后将解除同类操作保护；这不会再次执行原操作。" :loading="busy" @cancel="reviewing = null" @confirm="review" />
  </div>
</template>

<style scoped>
.scheduled-group {
  min-width: 0;
}
.scheduled-group h3 {
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-muted);
}
.scheduled-task {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 0;
  border-bottom: 1px solid var(--ui-border);
}
.scheduled-task__summary {
  min-width: 0;
}
.scheduled-task__summary strong {
  font-size: 14px;
  font-weight: 600;
}
.scheduled-task__summary p {
  margin-top: 4px;
}
.scheduled-task__status {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  flex-shrink: 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.scheduled-task__running {
  color: var(--ui-primary);
}
@media (max-width: 640px) {
  .scheduled-task {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .scheduled-task__status {
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
    column-gap: 12px;
  }
}
</style>
