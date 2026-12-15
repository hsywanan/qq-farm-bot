import { useStorage } from '@vueuse/core'
import axios from 'axios'
import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { useAppUpdateStore } from '@/stores/app-update'
import { allMenuRoutes, legacyManagementRoutes } from './menu'
import { legacyConfigurationRoute } from './settings-tabs'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

type TokenCheckResult = 'valid' | 'unauthorized' | 'unavailable'

const adminToken = useStorage('admin_token', '')
let validatedToken = ''
let validatingPromise: Promise<TokenCheckResult> | null = null

async function ensureTokenValid(): Promise<TokenCheckResult> {
  const token = String(adminToken.value || '').trim()
  if (!token)
    return 'unauthorized'

  if (validatedToken && validatedToken === token)
    return 'valid'

  if (validatingPromise)
    return validatingPromise

  validatingPromise = axios.get('/api/auth/validate', {
    headers: { 'x-admin-token': token },
    timeout: 6000,
  }).then((res): TokenCheckResult => {
    const ok = !!(res.data && res.data.ok)
    if (ok) {
      validatedToken = token
      useAppUpdateStore().notifyBackendReachable()
      return 'valid'
    }
    return 'unauthorized'
  }).catch((err: any): TokenCheckResult => {
    const status = Number(err?.response?.status || 0)
    if (status === 401 || status === 403)
      return 'unauthorized'
    useAppUpdateStore().notifyBackendUnavailable()
    return 'unavailable'
  }).finally(() => {
    validatingPromise = null
  })

  return validatingPromise
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: [...allMenuRoutes.map(route => ({
        path: route.path,
        name: route.name,
        component: route.component,
        meta: route.meta,
      })), ...legacyManagementRoutes.map(route => ({
        path: route.path,
        name: route.name,
        redirect: (to: any) => ({ name: route.target, query: { ...to.query, tab: route.tab }, hash: to.hash }),
      }))],
    },
    {
      path: '/ranch/strategy',
      redirect: to => ({ name: 'ranch-Configuration', query: { ...to.query, tab: 'strategy' }, hash: to.hash }),
    },
    {
      path: '/mystery-shop',
      name: 'mystery-shop',
      redirect: to => ({ name: 'game-mall', query: { ...to.query, tab: 'mystery' }, hash: to.hash }),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/Login.vue'),
    },
  ],
})

router.beforeEach(async (to, _from) => {
  NProgress.start()
  const notice = to.query.renewalNotice
  const renewalQuery = typeof notice === 'string' && /^[a-f0-9-]{36}$/.test(notice) ? { renewalNotice: notice } : {}

  const configurationRoute = legacyConfigurationRoute(to.name, to.query.tab)
  if (configurationRoute)
    return { name: configurationRoute, query: to.query, hash: to.hash, replace: true }

  if (to.name === 'login') {
    if (!adminToken.value) {
      validatedToken = ''
      return true
    }
    const result = await ensureTokenValid()
    if (result === 'valid')
      return { name: 'dashboard', query: renewalQuery }
    if (result === 'unauthorized') {
      adminToken.value = ''
      validatedToken = ''
    }
    return true
  }

  if (!adminToken.value) {
    validatedToken = ''
    return { name: 'login', query: renewalQuery }
  }

  const result = await ensureTokenValid()
  if (result === 'unauthorized') {
    adminToken.value = ''
    validatedToken = ''
    return { name: 'login', query: renewalQuery }
  }

  if (to.meta.adminOnly) {
    try {
      const response = await axios.get('/api/user/me', { headers: { 'x-admin-token': adminToken.value } })
      if (!response.data.ok || response.data.data?.role !== 'admin')
        return { name: 'dashboard' }
    }
    catch { return { name: 'dashboard' } }
  }
  return true
})

router.afterEach(() => {
  NProgress.done()
})

export default router
