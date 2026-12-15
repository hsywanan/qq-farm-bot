<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PanelAuditSettings from '@/components/settings/PanelAuditSettings.vue'
import PanelFreeVoucherSettings from '@/components/settings/PanelFreeVoucherSettings.vue'
import PanelVoucherSettings from '@/components/settings/PanelVoucherSettings.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

interface PanelUser {
  id: string
  username: string
  enabled: boolean
  expiresAt: number | null
  accountLimit: number
  accountCount: number
}

const users = ref<PanelUser[]>([])
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const showEditor = ref(false)
const editingUserId = ref('')
const username = ref('')
const accountLimit = ref<string | number>(1)
const expiry = ref<number | null>(null)
const enabled = ref(true)
const search = ref('')
const statusFilter = ref('all')
const page = ref(1)
const selectedUsers = ref<string[]>([])
const confirmDisable = ref(false)
const options = { skipErrorToast: true }
const pageSize = 30
const statusOptions = [
  { label: '全部状态', value: 'all' },
  { label: '已启用', value: 'active' },
  { label: '七天内到期', value: 'expiring' },
  { label: '已到期', value: 'expired' },
  { label: '已停用', value: 'disabled' },
]

const filteredUsers = computed(() => {
  const term = search.value.trim().toLowerCase()
  const now = Date.now()
  return users.value.filter((user) => {
    if (term && !user.username.includes(term))
      return false
    if (statusFilter.value === 'all')
      return true
    if (!user.enabled)
      return statusFilter.value === 'disabled'
    if (user.expiresAt !== null && user.expiresAt <= now)
      return statusFilter.value === 'expired'
    return statusFilter.value === 'active'
      || (statusFilter.value === 'expiring' && user.expiresAt !== null && user.expiresAt - now <= 7 * 86_400_000)
  })
})
const pageCount = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / pageSize)))
const pageUsers = computed(() => filteredUsers.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, statusFilter], () => { page.value = 1 })
watch(pageCount, (count) => { page.value = Math.min(page.value, count) })

async function loadUsers() {
  loading.value = true
  error.value = ''
  try {
    const userResponse = await api.get('/api/admin/users', options)
    if (!userResponse.data.ok)
      throw new Error('读取用户失败')
    users.value = userResponse.data.data
    selectedUsers.value = selectedUsers.value.filter(id => users.value.some(user => user.id === id && user.enabled))
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取用户管理失败')
  }
  finally {
    loading.value = false
  }
}

function editUser(user: PanelUser) {
  editingUserId.value = user.id
  username.value = user.username
  accountLimit.value = user.accountLimit
  enabled.value = user.enabled
  expiry.value = user.expiresAt
  showEditor.value = true
}

async function submit(action: () => Promise<{ data: { ok?: boolean, error?: string } }>, message: string, onSuccess?: () => void) {
  if (saving.value)
    return
  saving.value = true
  try {
    const { data } = await action()
    if (!data.ok)
      throw new Error(data.error || '保存失败')
    onSuccess?.()
    toast.success(message)
    await loadUsers()
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '保存失败'))
  }
  finally {
    saving.value = false
  }
}

function saveUser() {
  const id = editingUserId.value
  const limit = Number(accountLimit.value)
  const expiresAt = expiry.value
  if (accountLimit.value === '' || !Number.isSafeInteger(limit) || limit < 0 || (expiresAt !== null && !Number.isFinite(expiresAt))) {
    toast.error('请填写有效的账号额度和到期时间')
    return
  }
  const data = { enabled: enabled.value, accountLimit: limit, expiresAt }
  void submit(
    () => api.patch('/api/admin/users/' + encodeURIComponent(id), data, options),
    '已更新用户',
    () => { showEditor.value = false },
  )
}

function revokeSessions(id: string) {
  void submit(() => api.post(`/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {}, options), '已注销该用户的面板会话')
}

function disableSelectedUsers() {
  void submit(() => api.post('/api/admin/users/disable-batch', { ids: selectedUsers.value }, options), '已停用所选用户', () => {
    selectedUsers.value = []
    confirmDisable.value = false
  })
}

onMounted(loadUsers)
</script>

<template>
  <div class="space-y-4">
    <section class="surface-panel rounded-xl p-4">
      <header class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-lg font-semibold"><span class="i-carbon-user-multiple mr-2" aria-hidden="true" />用户管理</h3>
        <div class="flex gap-2">
          <BaseButton size="sm" variant="secondary" :disabled="loading || saving" @click="loadUsers">刷新</BaseButton>
        </div>
      </header>
      <div class="mt-3 flex flex-wrap items-end gap-2">
        <BaseInput v-model="search" label="搜索用户" />
        <BaseSelect v-model="statusFilter" label="状态" :options="statusOptions" />
        <BaseButton size="sm" variant="secondary" :disabled="!selectedUsers.length || saving" @click="confirmDisable = true">
          停用所选（{{ selectedUsers.length }}）
        </BaseButton>
      </div>
      <p v-if="error" role="alert" class="mt-3 text-sm text-red-600 dark:text-red-400">{{ error }}</p>
      <p v-else-if="loading" class="mt-3 text-sm text-gray-500">正在读取用户</p>
      <p v-else-if="!users.length" class="mt-3 text-sm text-gray-500">暂无普通用户</p>
      <p v-else-if="!filteredUsers.length" class="mt-3 text-sm text-gray-500">没有符合条件的用户</p>
      <div v-else class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead><tr><th class="p-2">选择</th><th class="p-2">用户名</th><th class="p-2">状态</th><th class="p-2">到期时间</th><th class="p-2">游戏账号</th><th class="p-2">操作</th></tr></thead>
          <tbody>
            <tr v-for="user in pageUsers" :key="user.id" class="border-t border-[var(--ui-border)]">
              <td class="p-2">
                <input v-model="selectedUsers" type="checkbox" :value="user.id" :aria-label="`选择 ${user.username}`"
                  :disabled="!user.enabled || saving || (selectedUsers.length >= 50 && !selectedUsers.includes(user.id))">
              </td>
              <td class="p-2 font-medium">{{ user.username }}</td>
              <td class="p-2">{{ !user.enabled ? '已停用' : user.expiresAt && user.expiresAt <= Date.now() ? '已到期' : '已启用' }}</td>
              <td class="p-2 whitespace-nowrap">{{ user.expiresAt ? new Date(user.expiresAt).toLocaleString() : '长期有效' }}</td>
              <td class="p-2">{{ user.accountCount }} / {{ user.accountLimit }}</td>
              <td class="p-2">
                <div class="flex flex-wrap gap-2">
                  <BaseButton size="sm" variant="secondary" :disabled="saving" @click="editUser(user)">编辑</BaseButton>
                  <BaseButton size="sm" variant="secondary" :disabled="saving" @click="revokeSessions(user.id)">注销会话</BaseButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="pageCount > 1" class="mt-3 flex items-center justify-end gap-2 text-sm">
          <BaseButton size="sm" variant="secondary" :disabled="page <= 1" @click="page--">上一页</BaseButton>
          <span>{{ page }} / {{ pageCount }}</span>
          <BaseButton size="sm" variant="secondary" :disabled="page >= pageCount" @click="page++">下一页</BaseButton>
        </div>
      </div>
    </section>

    <form v-if="showEditor" class="surface-panel space-y-3 rounded-xl p-4" @submit.prevent="saveUser">
      <h3 class="font-semibold">编辑 {{ username }}</h3>
      <div class="grid gap-3 sm:grid-cols-2">
        <BaseInput id="panel-quota" v-model="accountLimit" type="number" :min="0" label="游戏账号额度" />
        <BaseDateTimeInput v-model="expiry" label="到期时间（可留空，使用浏览器时区）" :disabled="saving" />
      </div>
      <BaseSwitch v-model="enabled" label="启用用户" framed />
      <div class="flex gap-2">
        <BaseButton type="submit" size="sm" :loading="saving">保存</BaseButton>
        <BaseButton size="sm" variant="secondary" :disabled="saving" @click="showEditor = false">取消</BaseButton>
      </div>
    </form>

    <PanelVoucherSettings />
    <PanelFreeVoucherSettings />
    <PanelAuditSettings :users="users" />
    <ConfirmModal :show="confirmDisable" title="停用选中的用户"
      :message="`将停用 ${selectedUsers.length} 个用户，注销面板会话并停止其挂机。`"
      confirm-text="停用" type="danger" :loading="saving" @confirm="disableSelectedUsers" @cancel="confirmDisable = false" />
  </div>
</template>
