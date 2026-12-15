<script setup lang="ts">
import type { Account } from '@/stores/account'
import { NModal } from 'naive-ui/es/modal'
import { NSelect } from 'naive-ui/es/select'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ sourceAccountId: string, accounts: Account[] }>()
const emit = defineEmits<{ applied: [accountIds: string[]] }>()
const show = ref(false)
const busy = ref(false)
const template = ref<{ kind: string, version: number, settings: Record<string, unknown> } | null>(null)
const sourceLabel = ref('')
const targets = ref<string[]>([])
const error = ref('')
const results = ref<{ accountId: string, status: 'saved' | 'unconfirmed' | 'failed', error?: string }[]>([])
const options = computed(() => props.accounts.map(account => ({ label: account.name || account.id, value: String(account.id) })))
const names = computed(() => new Map(options.value.map(option => [option.value, option.label])))
const resultLabels = { saved: '已保存', unconfirmed: '已保存，运行进程待确认', failed: '未保存' }

async function loadCurrent() {
  busy.value = true
  error.value = ''
  const accountId = props.sourceAccountId
  try {
    const { data } = await api.get('/api/settings/strategy-template', { headers: { 'x-account-id': accountId }, skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error)
    template.value = data.data
    sourceLabel.value = names.value.get(accountId) || accountId
    results.value = []
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取当前策略失败')
  }
  finally {
    busy.value = false
  }
}

async function readFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file)
    return
  error.value = ''
  busy.value = true
  try {
    if (file.size > 128 * 1024)
      throw new Error('策略文件超过 128 KB')
    const parsed = JSON.parse(await file.text())
    if (parsed?.kind !== 'qq-farm-strategy' || parsed.version !== 1 || !parsed.settings
      || typeof parsed.settings !== 'object' || Array.isArray(parsed.settings)) {
      throw new Error('不是有效的经典农场助手策略模板')
    }
    template.value = parsed
    sourceLabel.value = file.name
    results.value = []
  }
  catch (cause) {
    template.value = null
    sourceLabel.value = ''
    error.value = getApiErrorMessage(cause, '读取策略文件失败')
  }
  finally {
    busy.value = false
  }
}

function download() {
  if (!template.value)
    return
  const url = URL.createObjectURL(new Blob([JSON.stringify(template.value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'qq-farm-strategy.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function apply() {
  if (busy.value || !template.value || !targets.value.length)
    return
  busy.value = true
  error.value = ''
  results.value = []
  try {
    const { data } = await api.post('/api/settings/strategy-template/apply', {
      template: template.value,
      accountIds: targets.value,
    }, { skipErrorToast: true, timeout: 0 })
    if (!data.ok)
      throw new Error(data.error)
    results.value = data.data
    emit('applied', results.value.filter(result => result.status !== 'failed').map(result => result.accountId))
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '应用策略失败')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <BaseButton size="sm" variant="secondary" @click="show = true">
    <span class="i-carbon-document-import mr-2" aria-hidden="true" />策略模板
  </BaseButton>
  <NModal v-model:show="show" preset="card" title="策略模板" class="max-w-[min(92vw,36rem)]" :mask-closable="!busy" :closable="!busy">
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <BaseButton size="sm" :disabled="busy || !sourceAccountId" @click="loadCurrent">载入当前账号的已保存策略</BaseButton>
        <BaseButton size="sm" variant="secondary" :disabled="busy || !template" @click="download">下载模板</BaseButton>
      </div>
      <label class="flex flex-wrap items-center gap-2 text-sm">
        导入模板文件
        <input type="file" accept=".json,application/json" :disabled="busy" @change="readFile">
      </label>
      <p v-if="sourceLabel" class="truncate text-sm text-gray-500">模板来源 {{ sourceLabel }}</p>
      <form class="space-y-2 border-t border-[var(--ui-border)] pt-3" @submit.prevent="apply">
        <label for="strategy-template-accounts" class="text-sm font-medium">应用到账号</label>
        <NSelect id="strategy-template-accounts" v-model:value="targets" :options="options" :disabled="busy" :max-tag-count="4" multiple filterable placeholder="请选择账号" />
        <p class="text-sm text-gray-500">应用会覆盖所选账号的同名策略和自动控制设置。</p>
        <BaseButton type="submit" size="sm" :loading="busy" :disabled="!template || !targets.length || targets.length > 50">应用策略</BaseButton>
      </form>
      <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error }}</p>
      <ul v-if="results.length" class="max-h-56 divide-y divide-[var(--ui-border)] overflow-auto text-sm">
        <li v-for="result in results" :key="result.accountId" class="flex flex-wrap justify-between gap-2 py-2">
          <span>{{ names.get(result.accountId) || result.accountId }}</span>
          <span>{{ resultLabels[result.status] }}<span v-if="result.error"> · {{ result.error }}</span></span>
        </li>
      </ul>
    </div>
  </NModal>
</template>
