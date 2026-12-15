import { computed, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

/** Discard stale responses when the selected account changes, including writes. */
export function useAccountResource<T>(url: string) {
  const accounts = useAccountStore()
  const accountId = computed(() => String(accounts.currentAccountId || ''))
  const data = shallowRef<T | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  let revision = 0
  async function load() {
    const id = accountId.value
    const request = ++revision
    if (!id) {
      data.value = null
      return
    }
    loading.value = true
    error.value = ''
    try {
      const response = await api.get(url, { headers: { 'x-account-id': id }, timeout: 90000, skipErrorToast: true })
      if (request !== revision || id !== accountId.value)
        return
      if (!response.data.ok)
        throw new Error(response.data.error || '读取失败')
      data.value = response.data.data
    } catch (e) {
      if (request === revision)
        error.value = getApiErrorMessage(e)
    } finally {
      if (request === revision)
        loading.value = false
    }
  }
  async function act(path: string, body: unknown = {}) {
    if (!accountId.value || busy.value)
      return
    const id = accountId.value
    busy.value = true
    error.value = ''
    try {
      const response = await api.post(path, body, { headers: { 'x-account-id': id }, timeout: 90000 })
      if (!response.data.ok)
        throw new Error(response.data.error || '操作失败')
      if (id === accountId.value)
        await load()
      return response.data.data
    } catch (e) {
      if (id === accountId.value)
        error.value = getApiErrorMessage(e)
      throw e
    } finally {
      busy.value = false
    }
  }
  watch(accountId, () => {
    data.value = null
    void load()
  }, { immediate: true })
  return { accountId, data, loading, busy, error, load, act }
}
