<script setup lang="ts">
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PanelNotifications from '@/components/settings/PanelNotifications.vue'
import { useAppStore } from '@/stores/app'
import { useNotificationStore } from '@/stores/notifications'

const { notificationsOpen } = storeToRefs(useAppStore())
const route = useRoute()
const router = useRouter()
const renewalNotice = shallowRef('')
const notificationStore = useNotificationStore()
const visibility = useDocumentVisibility()
useIntervalFn(() => {
  if (visibility.value === 'visible')
    void notificationStore.refresh(true)
}, 30000)
watch(visibility, (value) => {
  if (value === 'visible')
    void notificationStore.refresh(true)
})

watch(() => route.query.renewalNotice, (value) => {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value))
    return
  renewalNotice.value = value
  notificationsOpen.value = true
  const { renewalNotice: _notice, ...query } = route.query
  void router.replace({ query })
}, { immediate: true })
</script>

<template>
  <PanelNotifications v-model="notificationsOpen" :renewal-notice="renewalNotice" @notice-handled="renewalNotice = ''" />
</template>
