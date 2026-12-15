<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'

const data = ref<any>(null)
const error = ref('')
const kind = ref<string | number>('decorations')
const search = ref('')
const limit = ref(48)
function formatCost(value: string) {
  return value.split(';').filter(Boolean).map((part) => {
    const [id, amount] = part.split(':')
    const name = data.value?.currencies.find((item: any) => String(item.id) === id)?.name || `物品 ${id}`
    return `${name} ${amount && /^\d+$/.test(amount) ? BigInt(amount).toLocaleString() : amount}`
  }).join('、')
}
function formatDuration(seconds: number) {
  if (seconds >= 3600)
    return `${Number((seconds / 3600).toFixed(2))} 小时`
  if (seconds >= 60)
    return `${Number((seconds / 60).toFixed(2))} 分钟`
  return `${seconds || 0} 秒`
}
const filtered = computed<any[]>(() => (data.value?.[kind.value] || []).filter((row: any) => `${row.name} ${row.id}`.includes(search.value)))
onMounted(async () => {
  try {
    const r = await api.get('/api/game-reference')
    if (!r.data.ok)
      throw new Error(r.data.error)
    data.value = r.data.data
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
})
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>装扮与建筑百科</h2><p>展示项目当前游戏配置中的资料，不代表当前账号已拥有或可以购买。</p></div>
    </header>
    <div class="feature-actions">
      <BaseSelect v-model="kind" label="类别" :options="[{ label: '农场装扮', value: 'decorations' }, { label: '牧场建筑', value: 'buildings' }]" /><BaseInput v-model="search" label="搜索名称或编号" />
    </div><p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p><p class="feature-muted">
      共 {{ filtered.length }} 项
    </p>
    <p v-if="data && !filtered.length" class="feature-muted" role="status">
      没有匹配的资料，请更换类别或搜索词。
    </p>
    <div class="feature-grid">
      <article v-for="item in filtered.slice(0, limit)" :key="item.id" class="feature-item">
        <img v-if="item.image" :src="item.image" alt="" width="64" height="64" loading="lazy"><h3>{{ item.name }} <small v-if="item.level">Lv.{{ item.level }}</small></h3><p>{{ item.description || '暂无官方说明' }}</p><p v-if="item.cost" class="feature-muted">
          升至本级需 {{ formatCost(item.cost) }} · {{ formatDuration(item.upgradeSeconds) }}
        </p><p v-if="item.condition" class="feature-muted">
          {{ String(item.condition).replace(/RANCH_LEVEL:(\d+)/g, '牧场等级要求 $1') }}
        </p><p class="feature-muted">
          编号 {{ item.id }}
        </p>
      </article>
    </div>
    <BaseButton v-if="limit < filtered.length" variant="secondary" @click="limit += 48">
      显示更多
    </BaseButton>
  </section>
</template>
