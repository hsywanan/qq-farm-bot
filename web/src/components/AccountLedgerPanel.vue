<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'

interface LedgerItem { id: number, count: string, name?: string }
interface Receipt { time: string, localTime: string, action: string, income: LedgerItem[], expense: LedgerItem[] }
interface DailyLedger { day: string, entries: Receipt[], truncated: boolean, incomplete: boolean }

const accountStore = useAccountStore()
const selectedDay = ref('')
const refresh = ref(0)
const ledger = ref<DailyLedger | null>(null)
const loading = ref(false)
const error = ref('')
const rows = computed(() => ledger.value?.entries.flatMap(entry =>
  [
    ...entry.income.map(item => ({ ...item, direction: '收入' })),
    ...entry.expense.map(item => ({ ...item, direction: '支出' })),
  ].map(item => ({ ...item, time: entry.time, localTime: entry.localTime, action: entry.action })),
) ?? [])

watch([() => accountStore.currentAccountId, selectedDay, refresh], async ([id, day], _, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  ledger.value = null
  error.value = ''
  loading.value = !!id
  if (!id)
    return

  try {
    const { data } = await api.get('/api/account-ledger', {
      headers: { 'x-account-id': id },
      params: day ? { day } : undefined,
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted)
      return
    if (!data.ok)
      throw new Error(getApiErrorMessage(data, '读取收支记录失败'))
    ledger.value = data.data
  }
  catch (cause) {
    if (!controller.signal.aborted)
      error.value = getApiErrorMessage(cause, '读取收支记录失败')
  }
  finally {
    if (!controller.signal.aborted)
      loading.value = false
  }
}, { immediate: true, flush: 'sync' })

function csvCell(value: string | number) {
  const text = String(value)
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

function exportCsv() {
  if (!ledger.value || !rows.value.length)
    return
  const header = ['时间（UTC）', '操作', '方向', '物品 ID', '物品', '数量']
  const contents = [
    header,
    ...rows.value.map(row => [row.time, row.action, row.direction, row.id, row.name ?? '', row.count]),
  ].map(columns => columns.map(csvCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', contents], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `收支记录-${ledger.value.day}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

</script>

<template>
  <section class="ui-card p-4 sm:p-6">
    <header class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-lg font-semibold">收支记录</h2>
      <div class="flex flex-wrap items-center gap-2">
        <label class="text-sm" for="ledger-date">日期</label>
        <input id="ledger-date" class="ledger-date rounded-lg border px-2 py-1 text-sm" type="date" :value="selectedDay || ledger?.day || ''" @change="selectedDay = ($event.target as HTMLInputElement).value">
        <BaseButton variant="secondary" :disabled="!accountStore.currentAccountId || loading" @click="refresh++">刷新</BaseButton>
        <BaseButton variant="secondary" :disabled="!rows.length" @click="exportCsv">导出 CSV</BaseButton>
      </div>
    </header>

    <p v-if="!accountStore.currentAccountId" class="text-sm">请先选择账号。</p>
    <p v-else-if="loading" class="text-sm" role="status">正在读取收支记录…</p>
    <p v-else-if="error" class="text-sm" role="alert">{{ error }}</p>
    <p v-else-if="!rows.length" class="text-sm">当天没有已记录的收支。</p>

    <p v-if="ledger?.truncated" class="mb-2 text-sm">仅显示和导出当天最新记录。</p>
    <p v-if="ledger?.incomplete" class="mb-2 text-sm" role="status">部分记录无法读取。</p>

    <div v-if="rows.length" class="overflow-x-auto">
      <table class="w-full whitespace-nowrap text-left text-sm">
        <thead><tr><th>时间</th><th>操作</th><th>方向</th><th>物品</th><th class="text-right">数量</th></tr></thead>
        <tbody>
          <tr v-for="(row, index) in rows" :key="index">
            <td>{{ row.localTime }}</td>
            <td>{{ row.action }}</td>
            <td>{{ row.direction }}</td>
            <td>{{ row.name || `物品 ${row.id}` }}</td>
            <td class="text-right tabular-nums">{{ row.count }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.ledger-date {
  color: var(--ui-ink);
  background: transparent;
  border-color: var(--ui-border);
}

th, td {
  padding: 8px;
  border-bottom: 1px solid var(--ui-border);
}

th:first-child, td:first-child {
  padding-left: 0;
}

th:last-child, td:last-child {
  padding-right: 0;
}
</style>
