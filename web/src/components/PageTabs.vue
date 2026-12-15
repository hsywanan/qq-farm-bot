<script setup lang="ts">
import type { Ref, VNode } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { defineComponent, Fragment, h, inject, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, useAttrs, useSlots, watch } from 'vue'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{ inline?: boolean, compact?: boolean }>(), { inline: false, compact: false })
const attrs = useAttrs()
const slots = useSlots()
const scrollHost = ref<HTMLElement | null>(null)
function revealActiveTab() {
  const host = scrollHost.value
  const active = host?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (!host || !active)
    return
  const viewport = host.getBoundingClientRect()
  const item = active.getBoundingClientRect()
  if (item.left < viewport.left + 4)
    host.scrollTo({ left: Math.max(0, host.scrollLeft + item.left - viewport.left - 4), behavior: 'auto' })
  else if (item.right > viewport.right - 4)
    host.scrollTo({ left: host.scrollLeft + item.right - viewport.right + 4, behavior: 'auto' })
}
let revealFrame = 0
function scheduleReveal() {
  cancelAnimationFrame(revealFrame)
  revealFrame = requestAnimationFrame(revealActiveTab)
}
useResizeObserver(scrollHost, scheduleReveal)
onBeforeUnmount(() => cancelAnimationFrame(revealFrame))

function onTabKeydown(event: KeyboardEvent) {
  const current = event.currentTarget as HTMLElement
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    current.click()
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
    return
  const tabs = [...(current.closest('.page-tabs')?.querySelectorAll<HTMLElement>('[role="tab"]:not([aria-disabled="true"])') || [])]
  const index = tabs.indexOf(current)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  event.preventDefault()
  tabs[next]?.focus({ preventScroll: true })
  tabs[next]?.click()
}

function accessibleTabs(nodes: VNode[]): VNode[] {
  return nodes.flatMap((node) => {
    if (node.type === Fragment && Array.isArray(node.children))
      return accessibleTabs(node.children as VNode[])
    if (!(node.type as { __TAB__?: boolean })?.__TAB__)
      return [node]
    const active = node.props?.name === attrs.value
    const disabled = !!node.props?.disabled
    const label = (node.children as { default?: () => VNode[] })?.default?.() || node.children
    return [h('button', {
      'key': node.key ?? node.props?.name,
      'type': 'button',
      'role': 'tab',
      'disabled': disabled,
      'class': ['page-tab', { 'is-active': active }],
      'tabindex': active ? 0 : -1,
      'aria-selected': active,
      'aria-disabled': disabled,
      'onKeydown': onTabKeydown,
      'onClick': () => {
        const handlers = attrs['onUpdate:value']
        for (const handler of Array.isArray(handlers) ? handlers : [handlers]) {
          if (typeof handler === 'function')
            handler(node.props?.name)
        }
      },
    }, label as any)]
  })
}
const AccessibleTabs = defineComponent({
  setup() {
    onMounted(() => {
      void nextTick(scheduleReveal)
    })
    onUpdated(() => {
      void nextTick(scheduleReveal)
    })
    return () => h('div', { 'class': ['page-tabs', attrs.class], 'role': 'tablist', 'aria-label': attrs['aria-label'] || '页面分类' }, accessibleTabs(slots.default?.() || []))
  },
})

const target = inject<Ref<HTMLElement | null>>('page-tabs-target', ref(null))
watch(target, () => {
  void nextTick(scheduleReveal)
}, { flush: 'post' })
</script>

<template>
  <Teleport :to="target || 'body'" :disabled="props.inline || !target">
    <div ref="scrollHost" class="page-tabs-scroll" :class="{ 'is-compact': props.compact }">
      <AccessibleTabs />
    </div>
  </Teleport>
</template>

<style scoped>
.page-tabs-scroll.is-compact {
  width: fit-content;
  max-width: 100%;
}
.page-tabs-scroll.is-compact .page-tabs {
  min-width: 0;
  margin-top: 0;
}
.page-tabs-scroll {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border) transparent;
}
.page-tabs {
  display: flex;
  align-items: stretch;
  gap: 4px;
  width: max-content;
  min-width: 100%;
  margin-top: 14px;
  padding: 4px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-bg-soft);
}
.page-tabs-scroll::-webkit-scrollbar {
  height: 4px;
}
.page-tabs-scroll::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border-radius: 4px;
}
.page-tabs :deep(.page-tab) {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 0 auto;
  min-height: 36px;
  padding: 7px 16px;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--ui-muted);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}
.page-tabs :deep(.page-tab:hover:not(:disabled)) {
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-segment-selected) 55%, transparent);
}
.page-tabs :deep(.page-tab.is-active) {
  color: var(--ui-ink);
  background: var(--ui-segment-selected);
  box-shadow: var(--ui-segment-shadow);
  font-weight: 600;
}
.page-tabs :deep(.page-tab:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: -2px;
}
.page-tabs :deep(.page-tab:disabled) {
  cursor: not-allowed;
  opacity: 0.5;
}
@media (max-width: 639px) {
  .page-tabs :deep(.page-tab) {
    min-height: 40px;
    padding-inline: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .page-tabs :deep(.page-tab) {
    transition: none;
  }
}
</style>
