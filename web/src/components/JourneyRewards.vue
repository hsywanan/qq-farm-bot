<script setup lang="ts">
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import { travelAsset } from '@/utils/travel-assets'

defineProps<{ rewards: any[], state: string }>()
</script>

<template>
  <div class="journey-rewards">
    <CommerceItemImage v-if="rewards.length" :src="rewards[0].image || travelAsset(rewards[0].travelIcon)" :alt="rewards[0].name" size="sm" />
    <div class="journey-rewards__text">
      <p v-for="(reward, index) in rewards" :key="reward.id || index">
        {{ reward.name || `道具 ${reward.id}` }} × {{ reward.count }}
      </p><span>{{ state }}</span>
    </div>
  </div>
</template>

<style scoped>
.journey-rewards {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.journey-rewards__text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.journey-rewards p {
  font-size: 13px;
  line-height: 1.6;
}
.journey-rewards span {
  color: var(--ui-muted);
  font-size: 12px;
}
@media (max-width: 520px) {
  .journey-rewards {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
}
</style>
