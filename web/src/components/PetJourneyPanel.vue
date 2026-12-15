<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import JourneyRewards from '@/components/JourneyRewards.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'

const { accountId, data: pass, loading, error, busy, load, act } = useAccountResource<any>('/api/activity-center/travel/pass')
const pending = ref<{ account: string, action: 'claim' | 'unlock', costs?: any[] } | null>(null)
watch(accountId, () => {
  pending.value = null
})
const nextTarget = computed(() => (pass.value?.tiers || []).flatMap((tier: any) => tier.conditions || []).map((condition: any) => Number(condition.target)).filter((value: number) => value > Number(pass.value?.progress || 0)).sort((a: number, b: number) => a - b)[0] || Number(pass.value?.progress || 0))
const unlockPrice = computed(() => (pass.value?.costs || []).map((cost: any) => `${cost.count} ${cost.name}`).join('、'))
function rewardState(tier: any, premium: boolean) {
  if (premium && !pass.value?.unlocked)
    return '解锁进阶后可领取'
  if (premium ? tier.state === 3 : tier.freeClaimed)
    return '已领取'
  return (tier.conditions || []).every((condition: any) => condition.reached) ? '可领取' : '未达成'
}
function canClaimTier(tier: any) {
  return !busy.value && !loading.value && pass.value?.claimable?.length === 1 && pass.value.claimable[0] === tier.id
}
function claimTier(tier: any) {
  if (canClaimTier(tier))
    pending.value = { account: accountId.value, action: 'claim' }
}
async function execute() {
  const request = pending.value
  if (!request || request.account !== accountId.value)
    return
  try {
    await act(`/api/activity-center/travel/pass/${request.action}`, request.action === 'unlock' ? { costs: request.costs } : {})
    if (pending.value !== request)
      return
    pending.value = null
    useToastStore().success(request.action === 'unlock' ? '川蜀纪行进阶奖励已解锁' : '川蜀纪行奖励已领取')
  }
  catch { /* Inline request error remains visible. */ }
}
</script>

<template>
  <section class="feature-surface" aria-label="川蜀纪行">
    <header class="feature-heading">
      <div class="journey-title">
        <img src="/activity-assets/chuanshu/journey-icon.png" alt="" width="52" height="52"><div>
          <h2>川蜀纪行</h2><p v-if="pass?.endTime" class="feature-muted">
            结束时间 {{ new Date(pass.endTime * 1000).toLocaleString() }}
          </p>
        </div>
      </div>
      <BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
        刷新
      </BaseButton>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <template v-if="pass">
      <div class="journey-progress">
        <strong>{{ pass.level }} 级</strong><span>进度 {{ pass.progress }} / {{ nextTarget }}</span><progress :value="pass.progress" :max="nextTarget || 1" aria-label="川蜀纪行成长进度" />
      </div>
      <div class="feature-actions">
        <BaseButton :disabled="busy || loading || !pass.claimable?.length" @click="pending = { account: accountId, action: 'claim' }">
          一键领取
        </BaseButton>
        <BaseButton v-if="!pass.unlocked" variant="secondary" :disabled="busy || loading || !pass.costs?.length || pass.canUnlock === false" @click="pending = { account: accountId, action: 'unlock', costs: pass.costs.map((cost: any) => ({ id: cost.id, count: cost.count })) }">
          解锁进阶 · {{ unlockPrice || '价格待同步' }}
        </BaseButton>
        <span v-else class="feature-muted">进阶奖励已解锁</span>
      </div>
      <p v-if="!pass.tiers?.length" class="feature-muted">
        当前账号暂无活动档位，请刷新或在游戏内确认开放条件。
      </p>
      <div v-else class="journey-table" role="table" aria-label="川蜀纪行等级奖励">
        <div class="journey-row journey-row--head" role="row">
          <span role="columnheader">等级</span><span role="columnheader">免费奖励</span><span role="columnheader">进阶奖励</span><span role="columnheader">领取</span>
        </div>
        <div v-for="tier in pass.tiers" :key="tier.id" class="journey-row" role="row">
          <strong class="journey-level" role="cell">{{ tier.id }}</strong>
          <div role="cell">
            <JourneyRewards :rewards="tier.freeRewards || []" :state="rewardState(tier, false)" />
          </div>
          <div role="cell">
            <JourneyRewards :rewards="tier.premiumRewards || []" :state="rewardState(tier, true)" />
          </div>
          <div role="cell">
            <BaseButton size="sm" :disabled="!canClaimTier(tier)" :title="pass.claimable?.length > 1 ? '当前接口会领取全部可领等级，请使用一键领取' : undefined" @click="claimTier(tier)">
              领取
            </BaseButton>
          </div>
        </div>
      </div>
    </template>
    <ConfirmModal :show="!!pending" :title="pending?.action === 'unlock' ? '解锁川蜀纪行进阶奖励' : '领取川蜀纪行奖励'" :message="pending?.action === 'unlock' ? `确认消耗 ${unlockPrice} 解锁进阶奖励？` : '领取当前账号所有已达成的奖励。'" :loading="busy" @cancel="pending = null" @confirm="execute" />
  </section>
</template>

<style scoped>
.journey-title {
  display: flex;
  gap: 14px;
  align-items: center;
  min-width: 0;
}
.journey-title img {
  object-fit: contain;
}
.journey-title h2 {
  font-size: 18px;
  font-weight: 600;
}
.journey-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  font-variant-numeric: tabular-nums;
}
.journey-progress progress {
  flex-basis: 100%;
  height: 8px;
  accent-color: var(--ui-primary);
  width: 100%;
}
.journey-table {
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  overflow: hidden;
}
.journey-row {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) minmax(0, 1fr) 64px;
  gap: 12px;
  padding: 14px 18px;
  align-items: center;
}
.journey-row + .journey-row {
  border-top: 1px solid var(--ui-border);
}
.journey-row--head {
  background: var(--ui-surface-strong);
  font-size: 13px;
  font-weight: 600;
}
.journey-level {
  text-align: left;
  color: var(--ui-primary);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 520px) {
  .journey-row {
    padding: 12px;
    gap: 8px;
    grid-template-columns: 28px minmax(0, 1fr) minmax(0, 1fr) 56px;
  }
  .journey-title {
    gap: 8px;
  }
}
</style>
