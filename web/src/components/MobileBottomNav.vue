<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { getSpaceMenu } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const app = useAppStore()

// 与侧栏使用同一份名称和图标，只在底栏放最常用的页面。
const MOBILE_ITEMS: Array<[string, string?]> = [['dashboard', '概览'], ['personal', '我的'], ['friends', '好友']]
const items = computed(() => MOBILE_ITEMS.flatMap(([name, shortLabel]) => {
  const inRanch = route.meta.gameSpace === 'ranch'
  const item = getSpaceMenu(inRanch).find(item => item.name === `${inRanch ? 'ranch-' : ''}${name}`)
  return item ? [{ path: `/${item.path}`, label: shortLabel || item.label, icon: item.icon }] : []
}))
</script>

<template>
  <nav class="mobile-bottom-nav lg:hidden" aria-label="主要导航">
    <RouterLink
      v-for="item in items"
      :key="item.path"
      :to="item.path"
      class="mobile-bottom-nav__item"
      exact-active-class="mobile-bottom-nav__item--active"
    >
      <span :class="item.icon" class="mobile-bottom-nav__icon" aria-hidden="true" />
      <span>{{ item.label }}</span>
    </RouterLink>
    <button type="button" class="mobile-bottom-nav__item" :aria-expanded="app.sidebarOpen" aria-controls="app-sidebar" @click="app.openSidebar">
      <span class="mobile-bottom-nav__icon i-carbon-menu" aria-hidden="true" /><span>导航</span>
    </button>
  </nav>
</template>

<style scoped>
.mobile-bottom-nav {
  position: fixed;
  z-index: 35;
  right: 0;
  bottom: 0;
  left: 0;
  display: none;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  min-height: 66px;
  padding: 6px max(8px, env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom));
  border: 1px solid rgba(58, 86, 68, 0.12);
  border-radius: 0;
  background: var(--ui-surface-solid);
  box-shadow: none;
}

@media (max-width: 1023px) {
  .mobile-bottom-nav {
    display: grid;
  }
}

.mobile-bottom-nav__item {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 3px;
  border-radius: 8px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.1;
  text-decoration: none;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;
}

.mobile-bottom-nav__icon {
  width: 22px;
  height: 22px;
}

.mobile-bottom-nav__item--active {
  color: var(--ui-primary);
  background: transparent;
  box-shadow: none !important;
}
</style>
