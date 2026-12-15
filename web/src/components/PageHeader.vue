<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { allMenuRoutes } from '@/router/menu'
import { useAppStore } from '@/stores/app'
import { useNotificationStore } from '@/stores/notifications'

const route = useRoute()
const appStore = useAppStore()
const notificationStore = useNotificationStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <div class="page-heading min-w-0">
      <p class="page-heading__context">
        {{ route.meta.settingsSection === 'general' ? '管理' : route.meta.gameSpace === 'ranch' ? '牧场工作空间' : '农场工作空间' }}
      </p>
      <h1 class="page-heading__title" tabindex="-1">
        {{ currentPage?.label || '经典农场助手' }}
      </h1>
    </div>
    <div class="page-context">
      <GameSpaceSwitch />
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <NButton v-if="!isDesktop" id="app-navigation-toggle" quaternary circle aria-controls="app-sidebar" :aria-expanded="navigationExpanded" :aria-label="navigationToggleLabel" :title="navigationToggleLabel" @click="toggleNavigation">
        <div class="text-xl" :class="navigationIcon" />
      </NButton>
      <NButton quaternary circle aria-label="通知中心" title="通知中心" :aria-expanded="appStore.notificationsOpen" @click="appStore.notificationsOpen = true">
        <span class="notification-trigger"><span class="i-carbon-notification text-xl" aria-hidden="true" /><span v-if="notificationStore.hasUnread" class="notification-unread-dot" aria-hidden="true" /><span v-if="notificationStore.hasUnread" class="sr-only">有未读通知</span></span>
      </NButton>
      <ThemeSwitcher />
    </div>
  </header>
</template>

<style scoped>
.notification-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}
.notification-unread-dot {
  position: absolute;
  top: 0;
  right: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-danger, #dc2626);
  box-shadow: 0 0 0 2px var(--ui-bg);
}
.page-header {
  min-height: 78px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
}

.page-context {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
.page-heading {
  display: grid;
  gap: 4px;
}
.page-heading__context {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.page-heading__title {
  overflow: hidden;
  margin: 0;
  color: var(--ui-ink);
  font-size: 32px;
  letter-spacing: -1px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 639px) {
  .page-header {
    flex-wrap: wrap;
    padding-bottom: 4px;
  }
  .page-context {
    order: 3;
    width: 100%;
    justify-content: space-between;
    margin: 0;
    padding-top: 4px;
  }
  .page-heading__title {
    font-size: 28px;
  }
}
</style>
