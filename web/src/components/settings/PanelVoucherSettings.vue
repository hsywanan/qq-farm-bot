<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useToastStore } from '@/stores/toast'

interface Voucher {
  id: string
  type: 'registration' | 'time' | 'quota'
  amount: number
  suffix: string
  createdAt: number
  redeemedAt?: number
  redeemedByName?: string
  voidedAt?: number
  poolId?: string
}

const toast = useToastStore()
const type = ref<string | number>('registration')
const amount = ref<string | number>(7)
const count = ref<string | number>(1)
const issued = ref('')
const vouchers = ref<Voucher[]>([])
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const options = { skipErrorToast: true }
const types = [{ label: '注册卡', value: 'registration' }, { label: '时长卡', value: 'time' }, { label: '账号额度卡', value: 'quota' }]

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/admin/vouchers', options)
    if (!data.ok)
      throw new Error(data.error)
    vouchers.value = data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取卡密失败')
  }
  finally {
    loading.value = false
  }
}

async function generate() {
  if (busy.value)
    return
  busy.value = true
  try {
    const { data } = await api.post('/api/admin/vouchers', { type: type.value, amount: Number(amount.value), count: Number(count.value) }, options)
    if (!data.ok)
      throw new Error(data.error)
    issued.value = data.data.map((voucher: { code: string }) => voucher.code).join('\n')
    await load()
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '生成卡密失败'))
  }
  finally {
    busy.value = false
  }
}

function download() {
  const url = URL.createObjectURL(new Blob([issued.value], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'qq-farm-vouchers.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function voidVoucher(id: string) {
  if (busy.value)
    return
  busy.value = true
  try {
    const { data } = await api.post(`/api/admin/vouchers/${encodeURIComponent(id)}/void`, {}, options)
    if (!data.ok)
      throw new Error(data.error)
    await load()
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '作废卡密失败'))
  }
  finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="surface-panel space-y-3 rounded-xl p-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold"><span class="i-carbon-ticket mr-2" aria-hidden="true" />卡密管理</h3>
      <BaseButton size="sm" variant="secondary" :disabled="loading || busy" @click="load">刷新</BaseButton>
    </header>
    <form class="grid items-end gap-3 sm:grid-cols-4" @submit.prevent="generate">
      <BaseSelect v-model="type" label="卡密类型" :options="types" :disabled="busy" />
      <BaseInput id="panel-voucher-amount" v-model="amount" type="number" :min="1" :label="type === 'registration' ? '注册后有效天数' : type === 'time' ? '续期天数' : '增加额度'" :disabled="busy" />
      <BaseInput id="panel-voucher-count" v-model="count" type="number" :min="1" :max="100" label="生成张数" :disabled="busy" />
      <BaseButton size="sm" type="submit" :loading="busy" :disabled="!!issued || loading">生成卡密</BaseButton>
    </form>
    <div v-if="issued" class="space-y-2">
      <label for="issued-panel-vouchers" class="text-sm">本次生成的卡密明文仅在这里显示</label>
      <textarea id="issued-panel-vouchers" :value="issued" class="base-input block w-full font-mono" rows="4" readonly />
      <div class="flex gap-2">
        <BaseButton size="sm" @click="download">下载卡密</BaseButton>
        <BaseButton size="sm" variant="secondary" @click="issued = ''">关闭明文</BaseButton>
      </div>
    </div>
    <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error }}</p>
    <p v-else-if="loading" class="text-sm text-gray-500">正在读取卡密</p>
    <p v-else-if="!vouchers.length" class="text-sm text-gray-500">暂无卡密</p>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead><tr><th class="p-2">末四位</th><th class="p-2">权益</th><th class="p-2">状态</th><th class="p-2">兑换时间</th><th class="p-2">操作</th></tr></thead>
        <tbody>
          <tr v-for="voucher in vouchers" :key="voucher.id" class="border-t border-[var(--ui-border)]">
            <td class="p-2 font-mono">{{ voucher.poolId ? '免费领取' : voucher.suffix }}</td>
            <td class="p-2">{{ voucher.type === 'registration' ? `注册 · ${voucher.amount} 天` : voucher.type === 'time' ? `续期 ${voucher.amount} 天` : `账号额度 +${voucher.amount}` }}</td>
            <td class="p-2">{{ voucher.redeemedAt ? `已兑换 · ${voucher.redeemedByName || '用户'}` : voucher.voidedAt ? '已作废' : '未兑换' }}</td>
            <td class="p-2 whitespace-nowrap">{{ voucher.redeemedAt ? new Date(voucher.redeemedAt).toLocaleString() : '—' }}</td>
            <td class="p-2"><BaseButton v-if="!voucher.redeemedAt && !voucher.voidedAt" size="sm" variant="secondary" :disabled="busy" @click="voidVoucher(voucher.id)">作废</BaseButton></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
