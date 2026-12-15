import { usePreferredDark, useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { paletteVariables, resolveThemeAccent } from '@/ui/theme-palette'

export type ThemeMode = 'system' | 'light' | 'dark'

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  const notificationsOpen = ref(false)
  // 活动详情有自己的标题栏，打开时布局隐藏通用页头并让活动外壳撑满内容区。
  const activityDetailOpen = ref(false)
  const spaceSwitching = ref(false)
  const sidebarCollapsed = useStorage('sidebar_collapsed', false)
  // 首次使用默认浅色；已保存的选择继续生效。首屏脚本读取同一个键，避免闪烁。
  const themeMode = useStorage<ThemeMode>('theme_mode', 'light')
  const storedAccent = useStorage('theme_accent', 'green')
  const themeAccent = computed(() => resolveThemeAccent(storedAccent.value))
  function setThemeAccent(value: unknown) {
    storedAccent.value = resolveThemeAccent(value)
  }
  const preferredDark = usePreferredDark()
  const isDark = computed(() => themeMode.value === 'dark' || (themeMode.value === 'system' && preferredDark.value))

  watch(isDark, (dark) => {
    const root = document.documentElement
    root.classList.toggle('dark', dark)
    root.style.colorScheme = dark ? 'dark' : 'light'
    const favicon = document.querySelector<HTMLLinkElement>('#app-favicon')
    if (favicon)
      favicon.href = dark ? '/favicon-dark.png?v=radish-20261212' : '/favicon.png?v=radish-20261212'
  }, { immediate: true })

  watch([themeAccent, isDark], ([accent, dark]) => {
    for (const [name, value] of Object.entries(paletteVariables(accent, dark))) document.documentElement.style.setProperty(name, value)
  }, { immediate: true })

  function setThemeMode(mode: ThemeMode) {
    themeMode.value = mode
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  function toggleSidebarCollapsed() {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    themeMode,
    themeAccent,
    setThemeAccent,
    isDark,
    setThemeMode,
    sidebarOpen,
    notificationsOpen,
    sidebarCollapsed,
    activityDetailOpen,
    spaceSwitching,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    toggleSidebarCollapsed,
  }
})
