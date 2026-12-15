import type { SettingsSection } from './settings-tabs'

export interface MenuItem {
  path: string
  name: string
  label: string
  icon: string
  component: () => Promise<any>
  meta?: {
    adminOnly?: boolean
    management?: boolean
    fullBleed?: boolean
    settingsSection?: SettingsSection
    gameSpace?: 'ranch'
    ranchSection?: 'personal' | 'illustrated' | 'mall' | 'friends' | 'activity'
  }
}

const operationsRoutes: MenuItem[] = [
  { path: 'official-resources', name: 'official-resources', label: '官方资源', icon: 'i-carbon-update-now', component: () => import('@/views/OfficialResources.vue'), meta: { adminOnly: true, management: true } },
  { path: 'runtime-diagnostics', name: 'runtime-diagnostics', label: '运行诊断', icon: 'i-carbon-meter', component: () => import('@/views/RuntimeDiagnostics.vue'), meta: { adminOnly: true, management: true } },
  { path: 'task-center', name: 'task-center', label: '任务中心', icon: 'i-carbon-task-complete', component: () => import('@/views/TaskCenter.vue'), meta: { management: true } },
  { path: 'security-audit', name: 'security-audit', label: '安全审计', icon: 'i-carbon-security', component: () => import('@/views/SecurityAudit.vue'), meta: { adminOnly: true, management: true } },
]
export const menuRoutes: MenuItem[] = [
  ...operationsRoutes.filter(route => route.name === 'task-center'),
  { path: 'pets', name: 'pets', label: '宠物中心', icon: 'i-carbon-dog-walker', component: () => import('@/components/PetWorkspace.vue') },
  {
    path: '',
    name: 'dashboard',
    label: '农场概览',
    icon: 'i-carbon-dashboard',
    component: () => import('@/views/Dashboard.vue'),
  },
  {
    path: 'personal',
    name: 'personal',
    label: '我的农场',
    icon: 'i-carbon-sprout',
    component: () => import('@/views/Personal.vue'),
  },
  {
    path: 'illustrated',
    name: 'illustrated',
    label: '作物图鉴',
    icon: 'i-carbon-book',
    component: () => import('@/views/Illustrated.vue'),
  },
  {
    path: 'friends',
    name: 'friends',
    label: '好友互动',
    icon: 'i-carbon-user-multiple',
    component: () => import('@/views/Friends.vue'),
  },
  {
    path: 'analytics',
    name: 'analytics',
    label: '收益分析',
    icon: 'i-carbon-chart-line',
    component: () => import('@/views/Analytics.vue'),
  },
  {
    path: 'activity',
    name: 'activity-center',
    label: '农场活动',
    icon: 'i-carbon-events',
    component: () => import('@/views/ActivityCenter.vue'),
  },
  {
    path: 'solar-calendar',
    name: 'solar-calendar',
    label: '节令日历',
    icon: 'i-carbon-calendar',
    component: () => import('@/views/SolarCalendar.vue'),
  },
  {
    path: 'game-mall',
    name: 'game-mall',
    label: '购物中心',
    icon: 'i-carbon-shopping-cart',
    component: () => import('@/views/GameMall.vue'),
  },
  {
    path: 'farm/config',
    name: 'Configuration',
    label: '农场配置',
    icon: 'i-carbon-settings-adjust',
    component: () => import('@/views/Settings.vue'),
    meta: { settingsSection: 'configuration' },
  },
  {
    path: 'settings',
    name: 'Settings',
    label: '通用设置',
    icon: 'i-carbon-settings',
    component: () => import('@/views/Settings.vue'),
    meta: { settingsSection: 'general' },
  },
]

export const ranchMenuRoutes: MenuItem[] = [
  ...operationsRoutes.filter(route => route.name === 'task-center').map(route => ({ ...route, path: `ranch/${route.path}`, name: `ranch-${route.name}`, meta: { ...route.meta, gameSpace: 'ranch' as const } })),
  { path: 'ranch', name: 'ranch-dashboard', label: '牧场概览', icon: 'i-carbon-dashboard', component: () => import('@/views/RanchOverview.vue'), meta: { gameSpace: 'ranch' } },
  { path: 'ranch/personal', name: 'ranch-personal', label: '我的牧场', icon: 'i-carbon-sprout', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'personal' } },
  { path: 'ranch/illustrated', name: 'ranch-illustrated', label: '动物图鉴', icon: 'i-carbon-book', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'illustrated' } },
  { path: 'ranch/activity', name: 'ranch-activity-center', label: '牧场活动', icon: 'i-carbon-gift', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'activity' } },
  { path: 'ranch/friends', name: 'ranch-friends', label: '好友互动', icon: 'i-carbon-user-multiple', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'friends' } },
  { path: 'ranch/game-mall', name: 'ranch-game-mall', label: '购物中心', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'mall' } },
  { path: 'ranch/config', name: 'ranch-Configuration', label: '牧场配置', icon: 'i-carbon-settings-adjust', component: () => import('@/views/Settings.vue'), meta: { gameSpace: 'ranch', settingsSection: 'configuration' } },
  { path: 'ranch/settings', name: 'ranch-Settings', label: '通用设置', icon: 'i-carbon-settings', component: () => import('@/views/Settings.vue'), meta: { gameSpace: 'ranch', settingsSection: 'general' } },
]

export const legacyManagementRoutes = operationsRoutes.filter(route => route.name !== 'task-center').flatMap(route => [
  { path: route.path, name: route.name, target: 'Settings', tab: route.name },
  { path: `ranch/${route.path}`, name: `ranch-${route.name}`, target: 'ranch-Settings', tab: route.name },
])

export const allMenuRoutes = [...menuRoutes, ...ranchMenuRoutes]
export function getSpaceMenu(inRanch: boolean) {
  const routes = inRanch ? ranchMenuRoutes : menuRoutes
  const order = ['dashboard', 'personal', 'pets', 'friends', 'game-mall', 'activity-center', 'solar-calendar', 'illustrated', 'analytics', 'Configuration', 'task-center', 'Settings']
  const position = (item: MenuItem) => {
    const index = order.indexOf(item.name.replace(/^ranch-/, ''))
    return index < 0 ? order.length : index
  }
  return [...routes].sort((a, b) => position(a) - position(b))
}
