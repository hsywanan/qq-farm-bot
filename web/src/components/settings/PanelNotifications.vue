<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import YybScanLogin from '@/components/YybScanLogin.vue'
import { useNotificationStore } from '@/stores/notifications'

const props = defineProps<{ renewalNotice?: string }>()
const emit = defineEmits<{ noticeHandled: [] }>()
const route = useRoute()
const notificationSettingsPath = computed(() => `${route.meta.gameSpace === 'ranch' ? '/ranch/settings' : '/settings'}?tab=notifications`)
const show = defineModel<boolean>({ default: false })
const renewalAccount = ref('')
const openedRenewalNotice = ref('')
const renewalRemark = ref('')
const notificationStore = useNotificationStore()
const { messages, unread } = storeToRefs(notificationStore)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const options = { skipErrorToast: true }

async function load(force = false) {
  loading.value = true
  error.value = ''
  try {
    if (!await notificationStore.refresh(false, force))
      throw new Error(notificationStore.error || '读取通知失败')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取通知失败')
  }
  finally {
    loading.value = false
  }
}

async function markRead(id?: string) {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.post('/api/user/notifications/read', id ? { id } : {}, options)
    if (!data.ok)
      throw new Error(data.error)
    await load(true)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '标记通知失败')
  }
  finally {
    busy.value = false
  }
}

async function openRenewal(id: string) {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get(`/api/user/notifications/${encodeURIComponent(id)}/renewal`, options)
    if (!data.ok)
      throw new Error(data.error)
    if (show.value) {
      openedRenewalNotice.value = id
      renewalAccount.value = data.data.accountId
    }
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '重新授权链接已失效')
  }
  finally {
    loading.value = false
  }
}

watch(() => [show.value, props.renewalNotice] as const, async ([visible, notice]) => {
  renewalAccount.value = ''
  if (!visible)
    return
  await load()
  if (show.value && notice && props.renewalNotice === notice)
    await openRenewal(notice)
}, { immediate: true })
watch(show, (visible) => {
  if (!visible && props.renewalNotice)
    emit('noticeHandled')
})
</script>

<template>
  <NModal v-model:show="show" preset="card" title="通知中心" class="max-w-[min(92vw,34rem)]">
    <YybScanLogin
      v-if="renewalAccount" :key="renewalAccount" v-model:remark="renewalRemark"
      :account-id="renewalAccount" :renewal-notice-id="openedRenewalNotice" renewal-only @close="renewalAccount = ''"
    />
    <template v-else>
      <div class="flex justify-end border-b border-[var(--ui-border)] pb-3">
        <BaseButton :to="notificationSettingsPath" size="sm" variant="secondary" @click="show = false">
          通知设置
        </BaseButton>
      </div>
      <div class="my-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{{ unread }} 条未读</span>
        <div class="flex gap-2">
          <BaseButton size="sm" variant="secondary" :disabled="loading || busy" @click="load()">
            刷新
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="!unread || loading || busy" @click="markRead()">
            全部已读
          </BaseButton>
        </div>
      </div>
      <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">
        {{ error }}
      </p>
      <p v-else-if="loading" class="text-sm text-gray-500">
        正在读取通知
      </p>
      <p v-else-if="!messages.length" class="text-sm text-gray-500">
        暂无通知
      </p>
      <ul v-else class="max-h-[50vh] overflow-y-auto divide-y divide-[var(--ui-border)]">
        <li v-for="message in messages" :key="message.id" class="py-3 space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-medium">
              {{ message.title }}
            </h3>
            <BaseButton v-if="message.readAt === null" size="sm" variant="text" :disabled="busy" @click="markRead(message.id)">
              标为已读
            </BaseButton>
          </div>
          <p class="whitespace-pre-line text-sm">
            {{ message.text }}
          </p>
          <BaseButton v-if="message.type === 'renewal' && message.accountId" size="sm" variant="secondary" :disabled="loading" @click="openRenewal(message.id)">
            重新授权
          </BaseButton>
          <time class="text-xs text-gray-500">{{ new Date(message.createdAt).toLocaleString() }}</time>
        </li>
      </ul>
    </template>
  </NModal>
</template>
