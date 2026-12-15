<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SPACE_ENTER_MS, SPACE_LEAVE_MS, spaceTransition } from '@/components/space-transition'
import { getSpaceMenu } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'

defineProps<{ compact?: boolean; collapsed?: boolean }>()

const spaces = [
  { id: 'farm', label: '农场', icon: 'i-carbon-sprout' },
  { id: 'ranch', label: '牧场', icon: 'i-fa-solid-paw' },
] as const

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MIN_HOLD_MS = 320
const MAX_HOLD_MS = 1200

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const currentSpace = computed<GameSpace>(() => inRanch.value ? 'ranch' : 'farm')
const otherSpace = computed(() => inRanch.value ? spaces[0] : spaces[1])
const label = computed(() => {
  const destination = inRanch.value ? '去农场' : '去牧场'
  return route.name === 'activity-center' || route.name === 'ranch-activity-center'
    ? `${destination}活动`
    : destination
})

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))
const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

function waitUntil(ready: () => boolean, timeout: number) {
  return new Promise<void>((resolve) => {
    if (ready())
      return resolve()
    const timer = window.setTimeout(done, timeout)
    const stop = watch(ready, ok => ok && done())
    function done() {
      window.clearTimeout(timer)
      stop()
      resolve()
    }
  })
}

/** 牧场页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可。 */
async function waitForDestination(target: GameSpace) {
  if (target === 'ranch') {
    await waitUntil(() => !ranch.loading && !ranch.busy && (!!ranch.state || !!ranch.error || !currentAccountId.value), MAX_HOLD_MS)
    return
  }
  await frame()
  await frame()
}

function destinationOf(target: GameSpace) {
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target === 'ranch').find(entry => entry.name === targetName)
  if (item && route.meta.settingsSection)
    return { name: item.name, query: route.query, hash: route.hash }
  return `/${item?.path ?? (target === 'ranch' ? 'ranch' : '')}`
}

async function switchSpace(target: GameSpace) {
  if (app.spaceSwitching || ranch.busy || target === currentSpace.value)
    return
  const destination = destinationOf(target)
  app.spaceSwitching = true
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await router.push(destination)
      await nextTick()
    }
    else {
      spaceTransition.value = { target, phase: 'leave' }
      await sleep(SPACE_LEAVE_MS)
      spaceTransition.value = { target, phase: 'hold' }
      const holdStart = performance.now()
      // 路由失败时照常恢复显示，页面停在原处。
      await router.push(destination).catch(() => undefined)
      await nextTick()
      await waitForDestination(target)
      await sleep(Math.max(0, MIN_HOLD_MS - (performance.now() - holdStart)))
      spaceTransition.value = { target, phase: 'enter' }
      await sleep(SPACE_ENTER_MS)
    }
  }
  finally {
    spaceTransition.value = null
    app.spaceSwitching = false
  }
  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <NButton
    v-if="compact || collapsed"
    secondary type="primary"
    class="game-space-switch"
    :class="{ 'game-space-switch--collapsed': collapsed }"
    :disabled="app.spaceSwitching || ranch.busy"
    :title="label" :aria-label="label"
    @click="switchSpace(otherSpace.id)"
  >
    <template #icon>
      <span class="text-base" :class="otherSpace.icon" aria-hidden="true" />
    </template>
    <span v-if="!collapsed">{{ label }}</span>
  </NButton>
  <div v-else class="space-picker" role="group" aria-label="切换农场或牧场">
    <button
      v-for="space in spaces" :key="space.id"
      type="button" class="space-picker__button"
      :aria-pressed="currentSpace === space.id"
      :disabled="app.spaceSwitching || ranch.busy"
      @click="switchSpace(space.id)"
    >
      <span :class="space.icon" class="shrink-0 text-base" aria-hidden="true" />
      {{ space.label }}
    </button>
  </div>
</template>

<style scoped>
.space-picker {
  display: grid;
  min-width: 164px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border: 0;
  border-radius: 10px;
  background: var(--ui-bg-soft);
}

.space-picker__button {
  display: flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 7px;
  color: var(--theme-text);
  font-size: 13px;
  font-weight: 600;
  transition: background-color 150ms ease, color 150ms ease;
}

.space-picker__button[aria-pressed='true'] {
  color: var(--ui-ink);
  background: var(--ui-segment-selected);
  box-shadow: var(--ui-segment-shadow);
}

.space-picker__button:not(:disabled):not([aria-pressed='true']):hover {
  background: color-mix(in srgb, var(--theme-primary) 25%, var(--glass-card));
}

.space-picker__button:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}

.space-picker__button:disabled {
  cursor: not-allowed;
}

.game-space-switch--collapsed {
  width: 100%;
}
@media (prefers-reduced-motion: reduce) {
  .space-picker__button { transition:none; }
}
</style>
