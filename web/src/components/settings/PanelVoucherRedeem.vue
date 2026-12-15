<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const show = defineModel<boolean>({ default: false })
const userStore = useUserStore()
const toast = useToastStore()
const code = ref('')
const busy = ref(false)
const error = ref('')
const history = ref<{ id: string, type: 'registration' | 'time' | 'quota', amount: number, suffix: string, redeemedAt: number, poolId?: string }[]>([])
const freePools = ref<{ id: string, type: 'time' | 'quota', amount: number, remaining: number, claimed: number, perUser: number }[]>([])

async function fetchHistory() {
  try {
    const [historyResult, poolsResult] = await Promise.all([
      api.get('/api/user/vouchers', { skipErrorToast: true }),
      api.get('/api/user/vouchers/free', { skipErrorToast: true }),
    ])
    if (!historyResult.data.ok || !poolsResult.data.ok)
      throw new Error(historyResult.data.error || poolsResult.data.error)
    history.value = historyResult.data.data
    freePools.value = poolsResult.data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取兑换记录失败')
  }
}

watch(show, (visible) => {
  code.value = ''
  error.value = ''
  if (visible)
    void fetchHistory()
})

async function redeem(poolId?: string) {
  if (busy.value || (!poolId && !code.value.trim()))
    return
  busy.value = true
  error.value = ''
  try {
    const url = poolId ? `/api/user/vouchers/free/${encodeURIComponent(poolId)}/claim` : '/api/user/vouchers/redeem'
    const body = poolId ? {} : { code: code.value.trim() }
    const { data } = await api.post(url, body, { skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error)
    code.value = ''
    userStore.userInfo = { ...data.data.user, role: 'user' }
    toast.success(data.data.voucher.type === 'time'
      ? `已续期 ${data.data.voucher.amount} 天`
      : `已增加 ${data.data.voucher.amount} 个账号额度`)
    await fetchHistory()
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '兑换失败')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <NModal v-model:show="show" preset="card" title="兑换卡密" class="max-w-[min(90vw,28rem)]" :mask-closable="!busy" :closable="!busy">
    <form class="space-y-3" @submit.prevent="redeem()">
      <p class="text-sm text-gray-500">
        有效期 {{ userStore.userInfo?.expiresAt ? new Date(userStore.userInfo.expiresAt).toLocaleString() : '长期有效' }}
        <span v-if="userStore.userInfo?.accountLimit != null" class="ml-2">账号额度 {{ userStore.userInfo.accountLimit }}</span>
      </p>
      <BaseInput id="redeem-panel-voucher" v-model="code" label="卡密" type="password" autocomplete="off" :disabled="busy" />
      <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error }}</p>
      <BaseButton type="submit" size="sm" :loading="busy" :disabled="!code.trim()">兑换</BaseButton>
    </form>
    <section v-if="freePools.length" class="mt-4 border-t border-[var(--ui-border)] pt-3">
      <h3 class="mb-2 text-sm font-medium">免费领卡</h3>
      <ul class="space-y-2 text-sm">
        <li v-for="pool in freePools" :key="pool.id" class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p>{{ pool.type === 'time' ? `续期 ${pool.amount} 天` : `账号额度 +${pool.amount}` }}</p>
            <p class="text-gray-500">剩余 {{ pool.remaining }} · 你已领取 {{ pool.claimed }} / {{ pool.perUser }}</p>
          </div>
          <BaseButton size="sm" variant="secondary" :disabled="busy || !pool.remaining || pool.claimed >= pool.perUser" @click="redeem(pool.id)">领取</BaseButton>
        </li>
      </ul>
    </section>
    <section class="mt-4 border-t border-[var(--ui-border)] pt-3">
      <h3 class="mb-2 text-sm font-medium">兑换记录</h3>
      <p v-if="!history.length" class="text-sm text-gray-500">暂无兑换记录</p>
      <ul v-else class="max-h-52 space-y-2 overflow-y-auto text-sm">
        <li v-for="entry in history" :key="entry.id" class="flex flex-wrap justify-between gap-2">
          <span>{{ entry.type === 'registration' ? `注册 · ${entry.amount} 天` : entry.type === 'time' ? `续期 ${entry.amount} 天` : `账号额度 +${entry.amount}` }} · {{ entry.poolId ? '免费领取' : entry.suffix }}</span>
          <time class="text-gray-500">{{ new Date(entry.redeemedAt).toLocaleString() }}</time>
        </li>
      </ul>
    </section>
  </NModal>
</template>
