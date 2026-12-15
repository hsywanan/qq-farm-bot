<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useToastStore } from '@/stores/toast'

interface FreePool {
  id: string
  type: 'time' | 'quota'
  amount: number
  total: number
  perUser: number
  remaining: number
  closedAt?: number
}

const toast = useToastStore()
const pools = ref<FreePool[]>([])
const type = ref<string | number>('quota')
const amount = ref<string | number>(1)
const total = ref<string | number>(10)
const perUser = ref<string | number>(1)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const options = { skipErrorToast: true }
const types = [{ label: '时长卡', value: 'time' }, { label: '账号额度卡', value: 'quota' }]

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/admin/free-voucher-pools', options)
    if (!data.ok)
      throw new Error(data.error)
    pools.value = data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取免费领卡失败')
  }
  finally {
    loading.value = false
  }
}

async function submit(poolId?: string) {
  if (busy.value)
    return
  busy.value = true
  try {
    const result = poolId
      ? await api.post(`/api/admin/free-voucher-pools/${encodeURIComponent(poolId)}/close`, {}, options)
      : await api.post('/api/admin/free-voucher-pools', { type: type.value, amount: Number(amount.value), total: Number(total.value), perUser: Number(perUser.value) }, options)
    if (!result.data.ok)
      throw new Error(result.data.error)
    await load()
    toast.success(poolId ? '已结束发放' : '已创建免费领卡批次')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '保存免费领卡设置失败'))
  }
  finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="surface-panel space-y-3 rounded-xl p-4">
    <h3 class="font-semibold"><span class="i-carbon-gift mr-2" aria-hidden="true" />免费领卡</h3>
    <form class="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-5" @submit.prevent="submit()">
      <BaseSelect v-model="type" label="发放类型" :options="types" :disabled="busy" />
      <BaseInput id="free-pool-amount" v-model="amount" type="number" :min="1" :label="type === 'time' ? '每张续期天数' : '每张增加额度'" :disabled="busy" />
      <BaseInput id="free-pool-total" v-model="total" type="number" :min="1" :max="10000" label="发放总量" :disabled="busy" />
      <BaseInput id="free-pool-limit" v-model="perUser" type="number" :min="1" label="每人领取上限" :disabled="busy" />
      <BaseButton type="submit" size="sm" :loading="busy" :disabled="loading">开始发放</BaseButton>
    </form>
    <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error }}</p>
    <p v-else-if="loading" class="text-sm text-gray-500">正在读取发放批次</p>
    <p v-else-if="!pools.length" class="text-sm text-gray-500">暂无发放批次</p>
    <ul v-else class="divide-y divide-[var(--ui-border)] text-sm">
      <li v-for="pool in pools" :key="pool.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
        <div>
          <p class="font-medium">{{ pool.type === 'time' ? `续期 ${pool.amount} 天` : `账号额度 +${pool.amount}` }}</p>
          <p class="text-gray-500">剩余 {{ pool.remaining }} / {{ pool.total }} · 每人 {{ pool.perUser }} 张</p>
        </div>
        <span v-if="pool.closedAt" class="text-gray-500">已结束</span>
        <span v-else-if="!pool.remaining" class="text-gray-500">已领完</span>
        <BaseButton v-else size="sm" variant="secondary" :disabled="busy" @click="submit(pool.id)">结束发放</BaseButton>
      </li>
    </ul>
  </section>
</template>
