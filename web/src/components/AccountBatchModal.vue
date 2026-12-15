<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NSelect } from 'naive-ui/es/select'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'

type Action = 'start' | 'stop'
interface AccountResult { accountId: string, status: 'accepted' | 'unchanged' | 'failed', error?: string }

const show = defineModel<boolean>({ required: true })
const accounts = useAccountStore()
const selected = ref<string[]>([])
const pending = ref<Action | null>(null)
const error = ref('')
const results = ref<(AccountResult & { name: string })[]>([])
const options = computed(() => accounts.accounts.map(account => ({
  value: String(account.id),
  label: account.name || account.nick || String(account.id),
})))
const canSubmit = computed(() => !pending.value && selected.value.length > 0 && selected.value.length <= 50)
const labels = { accepted: '操作已提交', unchanged: '已启动或等待重连', failed: '操作失败' }

watch(show, (open) => {
  if (!open)
    return
  selected.value = accounts.currentAccountId ? [accounts.currentAccountId] : []
  results.value = []
  error.value = ''
})

async function submit(action: Action) {
  if (!canSubmit.value)
    return
  const ids = [...selected.value]
  const names = new Map(options.value.map(option => [option.value, option.label]))
  pending.value = action
  results.value = []
  error.value = ''
  try {
    const { data } = await api.post<{ ok: boolean, data?: AccountResult[], error?: string }>(
      '/api/accounts/batch', { action, accountIds: ids }, { timeout: 180000, skipErrorToast: true },
    )
    if (!data.ok || !data.data)
      throw new Error(getApiErrorMessage(data, '批量操作失败'))
    results.value = data.data.map(row => ({ ...row, name: names.get(row.accountId) || row.accountId }))
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '未能获取批量操作结果，请刷新账号状态')
  }
  finally {
    await accounts.fetchAccounts().catch(() => {})
    pending.value = null
  }
}
</script>

<template>
  <NModal v-model:show="show" :mask-closable="!pending" :close-on-esc="!pending">
    <NCard title="批量操作账号" class="account-batch-modal" :bordered="false" :closable="!pending" @close="show = false">
      <label for="batch-account-select" class="mb-2 block text-sm">选择账号（最多 50 个）</label>
      <NSelect
        v-model:value="selected" :options="options" :disabled="!!pending"
        :input-props="{ id: 'batch-account-select' }" filterable multiple :max-tag-count="4"
      />
      <div class="mt-4 flex justify-end gap-2">
        <BaseButton variant="secondary" :loading="pending === 'stop'" :disabled="!canSubmit" @click="submit('stop')">
          停止所选账号
        </BaseButton>
        <BaseButton variant="primary" :loading="pending === 'start'" :disabled="!canSubmit" @click="submit('start')">
          启动所选账号
        </BaseButton>
      </div>
      <p v-if="error" role="alert" class="mt-3 text-sm text-red-600 dark:text-red-400">{{ error }}</p>
      <ul v-if="results.length" class="mt-4 max-h-64 overflow-y-auto text-sm" aria-live="polite">
        <li v-for="row in results" :key="row.accountId" class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <strong class="break-all">{{ row.name }}</strong>
          <span>{{ row.error || labels[row.status] }}</span>
        </li>
      </ul>
    </NCard>
  </NModal>
</template>

<style scoped>
.account-batch-modal {
  width: min(480px, calc(100vw - 32px));
}
</style>
