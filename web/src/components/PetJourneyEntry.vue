<script setup lang="ts">
import { computed, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'

const emit = defineEmits<{ available: [value: boolean] }>()
const { data: pass, loading, error, load } = useAccountResource<any>('/api/activity-center/travel/pass')
const visible = computed(() => !!pass.value?.tiers?.length)
watch(visible, value => emit('available', value), { immediate: true })
</script>

<template>
  <section v-if="visible" class="farm-card rounded-xl p-4" aria-labelledby="pet-journey-entry-title">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="min-w-0 flex items-center gap-3">
        <img src="/activity-assets/chuanshu/journey-icon.png" alt="" width="44" height="44" style="object-fit:contain">
        <div>
          <h2 id="pet-journey-entry-title" class="font-semibold">
            川蜀纪行
          </h2><p class="feature-muted">
            宠物主题活动 · 当前进度 {{ pass.progress }}
          </p>
          <p v-if="pass.endTime" class="feature-muted">
            结束时间 {{ new Date(pass.endTime * 1000).toLocaleString() }}
          </p>
        </div>
      </div>
      <BaseButton to="/activity?activity=pet-journey">
        查看活动
      </BaseButton>
    </div>
  </section>
  <p v-else-if="error" class="feature-muted" role="status">
    川蜀纪行状态暂未获取。<BaseButton variant="text" :loading="loading" @click="load">
      重试
    </BaseButton>
  </p>
</template>
