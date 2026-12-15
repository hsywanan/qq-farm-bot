import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface AdminInfo {
  username: string
  role: 'admin' | 'user'
  avatar?: string
  mustChangePassword?: boolean
  accountLimit?: number
  expiresAt?: number | null
}

export interface LoginResult {
  ok: boolean
  error?: string
  errorType?: 'rate_limit' | 'locked' | 'invalid_credentials' | 'account_expired' | 'totp_required'
  remainingMs?: number
  data?: {
    token?: string
    role?: 'admin' | 'user'
    user?: { username: string, accountLimit?: number, expiresAt?: number | null }
    mustChangePassword?: boolean
    renewal?: { days: number, expiresAt: number }
  }
}

export const useUserStore = defineStore('user', () => {
  const token = useStorage('admin_token', '')
  const userInfo = useStorage<AdminInfo | null>('user_info', null)
  const isLoggedIn = computed(() => !!token.value)
  const username = computed(() => userInfo.value?.username || '')
  const avatar = computed(() => userInfo.value?.avatar || '')

  async function authenticate(path: string, credentials: Record<string, string | undefined>): Promise<LoginResult> {
    try {
      const res = await api.post(path, credentials, { skipErrorToast: true })
      if (res.data.ok && res.data.data?.token && res.data.data?.user && !res.data.data.mustChangePassword) {
        token.value = res.data.data.token
        userInfo.value = {
          username: res.data.data.user.username,
          accountLimit: res.data.data.user.accountLimit,
          expiresAt: res.data.data.user.expiresAt,
          role: res.data.data.role,
          mustChangePassword: res.data.data.mustChangePassword,
        }
      }
      return res.data
    }
    catch (error: any) {
      const data = error.response?.data
      return data
        ? { ok: false, error: getApiErrorMessage(data, '网络错误'), errorType: data.errorType, remainingMs: data.remainingMs }
        : { ok: false, error: getApiErrorMessage(error, '网络错误') }
    }
  }

  function login(username: string, password: string, renewalCode?: string, totp?: string) {
    return authenticate('/api/login', { username, password, renewalCode, totp })
  }

  function register(username: string, password: string, code: string) {
    return authenticate('/api/register', { username, password, code })
  }

  async function logout() {
    try {
      await api.post('/api/logout')
    }
    finally {
      token.value = ''
      userInfo.value = null
    }
  }

  async function fetchUserInfo() {
    try {
      const res = await api.get('/api/user/me')
      if (res.data.ok)
        userInfo.value = res.data.data
      return res.data
    }
    catch {
      return { ok: false }
    }
  }

  async function changePassword(oldPassword: string, newPassword: string) {
    const res = await api.post('/api/user/change-password', { oldPassword, newPassword })
    return res.data
  }

  async function changeAdminCredentials(oldPassword: string, newPassword: string, newUsername: string) {
    const res = await api.post('/api/admin/credentials', { oldPassword, newPassword, newUsername })
    return res.data
  }

  return {
    token,
    userInfo,
    isLoggedIn,
    username,
    avatar,
    login,
    register,
    logout,
    fetchUserInfo,
    changePassword,
    changeAdminCredentials,
  }
})
