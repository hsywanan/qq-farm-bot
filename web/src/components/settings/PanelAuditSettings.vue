<script setup lang="ts">
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'

interface AuditEntry {
  id: number
  actor: string
  action: string
  target: string | null
  details: string | null
  at: number
}

const props = defineProps<{ users: { id: string, username: string }[] }>()
const entries = ref<AuditEntry[]>([])
const actor = ref('')
const target = ref<string | number>('')
const from = ref<number | null>(null)
const until = ref<number | null>(null)
const loading = ref(false)
const opened = ref(false)
const hasMore = ref(false)
const error = ref('')
const usersById = computed(() => new Map(props.users.map(user => [user.id, user.username])))
const userOptions = computed(() => [
  { label: '所有对象', value: '' },
  { label: '超级管理员', value: 'admin' },
  ...props.users.map(user => ({ label: user.username, value: user.id })),
])
let filters: { actor?: string, target?: string | number, from?: number, until?: number } = {}

async function loadAudit(append = false) {
  if (loading.value)
    return
  if (!append)
    filters = { actor: actor.value || undefined, target: target.value || undefined, from: from.value ?? undefined, until: until.value ?? undefined }
  const before = append ? entries.value[entries.value.length - 1]?.id : undefined
  opened.value = true
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/admin/audit', { params: { ...filters, before }, skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '审计记录读取失败')
    entries.value = append ? [...entries.value, ...data.data] : data.data
    hasMore.value = data.data.length === 50
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '审计记录读取失败')
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <section class="surface-panel space-y-3 rounded-xl p-4">
    <h3 class="font-semibold">
      <span class="i-carbon-document mr-2" aria-hidden="true" />管理审计
    </h3>
    <form class="flex flex-wrap items-end gap-2" @submit.prevent="loadAudit()">
      <BaseInput v-model="actor" label="操作人" />
      <BaseSelect v-model="target" label="对象" :options="userOptions" filterable />
      <BaseDateTimeInput v-model="from" label="开始时间" :disabled="loading" />
      <BaseDateTimeInput v-model="until" label="结束时间" :disabled="loading" />
      <BaseButton type="submit" size="sm" :loading="loading">查询</BaseButton>
    </form>
    <p v-if="error" role="alert" class="text-sm text-red-600">{{ error }}</p>
    <p v-else-if="opened && !loading && !entries.length" class="text-sm text-gray-500">没有符合条件的记录</p>
    <div v-if="entries.length" class="overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead><tr><th class="p-2">时间</th><th class="p-2">操作人</th><th class="p-2">操作</th><th class="p-2">对象</th><th class="p-2">详情</th></tr></thead>
        <tbody>
          <tr v-for="entry in entries" :key="entry.id" class="border-t border-[var(--ui-border)]">
            <td class="whitespace-nowrap p-2">{{ new Date(entry.at).toLocaleString() }}</td>
            <td class="p-2">{{ entry.actor }}</td>
            <td class="p-2">{{ entry.action }}</td>
            <td class="p-2">{{ entry.target ? (usersById.get(entry.target) || entry.target) : '—' }}</td>
            <td class="p-2">{{ entry.details || '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <BaseButton v-if="hasMore" size="sm" variant="secondary" :loading="loading" @click="loadAudit(true)">
      加载更早记录
    </BaseButton>
  </section>
</template>
