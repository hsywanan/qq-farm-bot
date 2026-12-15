<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountResource } from '@/composables/useAccountResource'

const { data, loading, busy, error, load, act } = useAccountResource<any>('/api/friends/rankings')
const kind = ref<string | number>('level')
const columns = [{ label: '等级', value: 'level' }, { label: '金币', value: 'gold' }, { label: '生涯收获', value: 'harvest' }, { label: '生涯偷取', value: 'steal' }]
const isCareer = computed(() => ['harvest', 'steal'].includes(String(kind.value)))
const value = (r: any) => isCareer.value ? r.career?.[kind.value] ?? null : r[kind.value] ?? null
const rows = computed<any[]>(() => [...(data.value?.rows || [])].filter(r => value(r) !== null).sort((a, b) => Number(value(b)) - Number(value(a))))
async function readMore() {
  try {
    await act('/api/friends/rankings/careers')
  } catch { /* Inline error. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>好友排行榜</h2><p>根据当前账号可读取的好友资料排序，范围不包含游戏全服。未读取的资料不按零计算。</p></div><BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
        刷新
      </BaseButton>
    </header><BaseSelect v-model="kind" label="排行指标" :options="columns" /><p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p><div v-if="isCareer" class="feature-actions">
      <p class="feature-muted">
        已读取 {{ data?.careerLoaded || 0 }} / {{ data?.rows?.length || 0 }} 位好友的生涯数据。
      </p><BaseButton variant="secondary" :loading="busy" :disabled="loading || data?.careerLoaded >= data?.rows?.length" @click="readMore">
        读取接下来 5 位
      </BaseButton>
    </div><article v-for="(row, index) in rows" :key="row.gid" class="feature-row">
      <strong class="w-8">{{ index + 1 }}</strong><img v-if="row.avatarUrl" :src="row.avatarUrl" alt="" width="32" height="32" class="rounded-full"><span class="flex-1">{{ row.name }}</span><strong>{{ Number(value(row)).toLocaleString() }}</strong>
    </article><p v-if="!rows.length && !loading" class="feature-muted">
      当前指标暂无已读取的好友数据。
    </p>
  </section>
</template>
