<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUserStore } from '@/stores/user'
import PersonalChannels from './PersonalChannels.vue'

const AdminNotificationSettings = defineAsyncComponent(() => import('./AdminNotificationSettings.vue'))
const user = useUserStore()
const isAdmin = computed(() => user.userInfo?.role === 'admin')
const preferences = ref({ offline: true, event: true })
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const ready = ref(false)
async function load() {
  try {
    const response = await api.get('/api/user/notifications', { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data.preferences
    ready.value = true
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { loading.value = false }
}
async function savePreference(key: 'offline' | 'event', value: boolean) {
  if (!ready.value || busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const response = await api.patch('/api/user/notifications/preferences', { [key]: value }, { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <section class="feature-surface" aria-label="我的通知">
      <header class="feature-heading">
        <div><h3>我的通知</h3><p>仅调整当前登录用户的接收偏好。修改开关后自动保存。</p></div>
      </header>
      <p v-if="error" role="alert" class="feature-error">
        {{ error }}
      </p>
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <BaseSwitch :model-value="preferences.offline" :disabled="loading || busy || !ready" framed label="下线与重新授权提醒" @update:model-value="savePreference('offline', $event === true)" />
        <BaseSwitch :model-value="preferences.event" :disabled="loading || busy || !ready" framed label="账号事件通知" @update:model-value="savePreference('event', $event === true)" />
      </div>
    </section>
    <PersonalChannels />
    <AdminNotificationSettings v-if="isAdmin" />
  </div>
</template>
