<script setup lang="ts">
import { NSelect } from 'naive-ui'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useAccountStore } from '@/stores/account'

const accountStore = useAccountStore()
const accountIds = ref<string[]>(accountStore.currentAccountId ? [accountStore.currentAccountId] : [])
const code = ref('')
const submitting = ref(false)
const results = ref<{ id: string, name: string, ok: boolean, message: string }[]>([])
const accounts = computed(() => accountStore.accounts.map(account => ({ label: account.name, value: String(account.id) })))
const canRedeem = computed(() => !submitting.value && !!code.value.trim() && accountIds.value.length > 0 && accountIds.value.length <= 20)

async function redeem() {
  if (!canRedeem.value)
    return
  const giftCode = code.value.trim()
  const batch = accounts.value.filter(account => accountIds.value.includes(account.value))
  submitting.value = true
  results.value = []
  try {
    for (const account of batch) {
      const id = account.value
      const name = account.label
      try {
        const config = { headers: { 'x-account-id': id }, skipErrorToast: true }
        const { data } = await api.post('/api/gift-code/redeem', { code: giftCode }, config)
        results.value.push({ id, name, ok: data.ok === true, message: data.ok ? data.data.message : getApiErrorMessage(data, '兑换失败') })
      }
      catch (error) {
        results.value.push({ id, name, ok: false, message: getApiErrorMessage(error, '未收到兑换结果，请先到游戏内核对') })
      }
    }
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="ui-card p-4 sm:p-6">
    <h2 class="mb-4 text-lg font-semibold">口令兑换</h2>
    <form class="max-w-xl space-y-3" @submit.prevent="redeem">
      <BaseInput v-model="code" label="游戏口令码" :maxlength="64" :disabled="submitting" autocomplete="off" />
      <label for="gift-code-accounts" class="block text-sm">兑换账号</label>
      <NSelect
        v-model:value="accountIds" :input-props="{ id: 'gift-code-accounts' }" :options="accounts"
        multiple :max-tag-count="3" :disabled="submitting" placeholder="选择账号（最多 20 个）"
      />
      <BaseButton type="submit" variant="primary" :loading="submitting" :disabled="!canRedeem">兑换口令</BaseButton>
    </form>
    <ul v-if="results.length" class="mt-4 space-y-2 text-sm" aria-live="polite">
      <li v-for="result in results" :key="result.id">
        <strong>{{ result.name }}</strong>
        <span class="ml-2">{{ result.message }}</span>
      </li>
    </ul>
  </section>
</template>
