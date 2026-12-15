import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useUserStore } from '@/stores/user'

export interface PanelNotice {
  id: string
  accountId: string
  type: 'offline' | 'renewal' | 'event'
  title: string
  text: string
  createdAt: number
  readAt: number | null
}
export const useNotificationStore = defineStore('notifications', () => {
  const user = useUserStore()
  const messages = ref<PanelNotice[]>([])
  const error = ref('')
  const hasUnread = computed(() => messages.value.some(message => message.readAt == null))
  const unread = computed(() => messages.value.filter(message => message.readAt == null).length)
  let revision = 0
  let pending: Promise<boolean> | null = null
  function refresh(quiet = false, force = false): Promise<boolean> {
    if (pending && !force)
      return pending
    const owner = user.token
    if (!owner)
      return Promise.resolve(false)
    const request = ++revision
    pending = (async () => {
      try {
        const { data } = await api.get('/api/user/notifications', { headers: { 'x-admin-token': owner }, skipErrorToast: true })
        if (request !== revision || owner !== user.token)
          return false
        if (!data.ok)
          throw new Error(data.error || '读取通知失败')
        messages.value = Array.isArray(data.data?.notifications) ? data.data.notifications : []
        error.value = ''
        return true
      }
      catch (cause) {
        if (!quiet && request === revision && owner === user.token)
          error.value = getApiErrorMessage(cause, '读取通知失败')
        return false
      }
      finally {
        if (request === revision)
          pending = null
      }
    })()
    return pending
  }
  watch(() => user.token, () => {
    revision++
    pending = null
    messages.value = []
    error.value = ''
    if (user.token)
      void refresh(true)
  }, { immediate: true, flush: 'sync' })
  return { messages, error, hasUnread, unread, refresh }
})
