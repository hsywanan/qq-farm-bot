<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'

const entries = ref<any[]>([])
const actor = ref('')
const target = ref('')
const loading = ref(false)
const error = ref('')
const hasMore = ref(false)
async function load(more = false) {
  if (loading.value)
    return
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/admin/audit', { params: { actor: actor.value, target: target.value, before: more ? entries.value[entries.value.length - 1]?.id : undefined }, skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    entries.value = more ? [...entries.value, ...response.data.data] : response.data.data
    hasMore.value = response.data.data.length === 50
  } catch (e) {
    error.value = getApiErrorMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(() => load())
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <p>仅管理员可见。记录管理操作与请求结果，不展示用户密码、游戏凭据或二维码内容。</p>
    </header>
    <div class="feature-actions">
      <BaseInput v-model="actor" label="操作者标识" /><BaseInput v-model="target" label="目标标识" /><BaseButton :loading="loading" @click="load(false)">
        查询
      </BaseButton>
    </div>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="!loading && !entries.length" class="feature-muted">
      没有符合条件的审计记录。
    </p>
    <article v-for="entry in entries" :key="entry.id" class="feature-row">
      <div>
        <strong>{{ entry.action }}</strong><p class="feature-muted">
          {{ new Date(entry.at).toLocaleString() }} · {{ entry.actor }} → {{ entry.target || '系统' }}
        </p><p class="feature-muted break-all">
          {{ entry.details }}
        </p>
      </div>
    </article>
    <BaseButton v-if="hasMore" variant="secondary" :loading="loading" @click="load(true)">
      加载更早记录
    </BaseButton>
  </section>
</template>
