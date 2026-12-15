<script setup lang="ts">
import EmptyState from '@/components/ui/EmptyState.vue'

defineProps<{
  online: boolean
  patrols: Array<{ label: string, icon: string, value: string }>
  operations: Array<{ key: string, label: string, icon?: string, count: number | string }>
}>()
</script>

<template>
  <section class="patrol-panel">
    <h2 class="activity-heading">下次巡查</h2>
    <div class="patrol-list">
      <div v-for="item in patrols" :key="item.label" class="patrol-row">
        <div class="patrol-row__label">
          <span class="i-carbon-time" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </div>
        <strong>{{ item.value }}</strong>
      </div>
    </div>
  </section>

  <section class="operations-panel">
    <h2 class="activity-heading">今日统计</h2>
    <EmptyState
      v-if="!online"
      bare
      title="账号未登录"
      description="启动账号后显示今日收获与互动统计"
      icon="i-carbon-connection-signal-off"
    />
    <div v-else class="operations-grid">
      <div
        v-for="item in operations" :key="item.key"
        class="operation-item"
      >
        <span class="min-w-0 flex items-center gap-2">
          <span v-if="item.icon" :class="item.icon" class="operation-item__icon" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </span>
        <strong>{{ item.count }}</strong>
      </div>
    </div>
  </section>
</template>

<style scoped>
.patrol-panel,.operations-panel { min-width:0; padding:24px; border:1px solid var(--ui-border); border-radius:16px; background:var(--ui-surface-solid); }
.activity-heading { font-size:17px; font-weight:600; letter-spacing:-.3px; margin:0 0 18px; }
.patrol-row { display:flex; justify-content:space-between; align-items:center; min-height:48px; gap:12px; }
.patrol-row + .patrol-row { border-top:1px solid var(--ui-border); }
.patrol-row__label { display:flex; align-items:center; gap:8px; font-size:13px; color:var(--ui-muted); }
.patrol-row strong { font-size:18px; font-weight:500; font-variant-numeric:tabular-nums; white-space:nowrap; }
.operations-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:22px 16px; }
.operation-item { display:flex; flex-direction:column; gap:8px; }
.operation-item > span { color:var(--ui-muted); font-size:11px; }
.operation-item__icon { width:14px; height:14px; }
.operation-item strong { font-size:22px; font-weight:500; line-height:1; font-variant-numeric:tabular-nums; }
.operations-panel :deep(.empty-state) { padding-block:16px; }
@media (max-width:767px) { .operations-grid { grid-template-columns:repeat(4,minmax(0,1fr)); gap:24px 12px; } }
@media (max-width:639px) { .patrol-panel,.operations-panel { padding:20px; } }
@media (max-width:359px) { .operations-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
</style>
