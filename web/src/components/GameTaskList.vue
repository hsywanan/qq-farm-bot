<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ title: string, icon: string, tasks: any[], emptyText?: string }>(), { emptyText: '暂无任务数据' })
const completed = computed(() => props.tasks.filter(t => t.isClaimed || t.claimed).length)
function state(task: any) {
  if (task.isClaimed || task.claimed)
    return '已领取'
  if (task.isUnlocked === false || task.unlocked === false)
    return '未解锁'
  if (task.canClaim || task.isCompleted)
    return '待领取'
  return '进行中'
}
function target(task: any) {
  return task.totalProgress ?? task.total ?? 0
}
function percent(task: any) {
  const total = Number(target(task))
  return total > 0 ? Math.min(100, Math.max(0, Number(task.progress) / total * 100)) : 0
}
</script>

<template>
  <section class="min-w-0 farm-card rounded-xl p-4" :aria-label="title">
    <header class="mb-4 flex items-center justify-between gap-3">
      <h2 class="flex items-center gap-2 text-base font-semibold">
        <span :class="icon" class="text-[var(--ui-primary)]" aria-hidden="true" />{{ title }}
      </h2>
      <span v-if="tasks.length" class="text-sm text-[var(--ui-muted)]">已领取 {{ completed }}/{{ tasks.length }}</span>
    </header>
    <p v-if="!tasks.length" class="rounded-xl bg-[var(--ui-bg-soft)] p-6 text-center text-sm text-[var(--ui-muted)]">
      {{ emptyText }}
    </p>
    <div v-else class="grid grid-cols-1 gap-3" :class="{ 'xl:grid-cols-2': tasks.length > 1 }">
      <article v-for="task in tasks" :key="task.id" class="min-w-0 border border-[var(--ui-border)] rounded-xl p-4">
        <div class="flex items-start justify-between gap-3">
          <h3 class="min-w-0 break-words text-sm font-medium">
            {{ task.desc || task.name }}
          </h3><span class="shrink-0 rounded-md bg-[var(--ui-bg-soft)] px-2 py-1 text-xs text-[var(--ui-muted)]">{{ state(task) }}</span>
        </div>
        <div class="my-3 h-1.5 overflow-hidden rounded-full bg-[var(--ui-bg-soft)]" role="progressbar" :aria-label="task.desc || task.name" :aria-valuenow="percent(task)" :aria-valuemin="0" :aria-valuemax="100">
          <div class="h-full rounded-full bg-[var(--ui-primary)]" :style="{ width: `${percent(task)}%` }" />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ui-muted)]">
          <span>进度 {{ task.progress ?? 0 }}/{{ target(task) }}</span><div class="flex flex-wrap gap-2">
            <span v-for="(reward, index) in task.rewards || []" :key="index" class="inline-flex items-center gap-1"><img v-if="reward.image" :src="reward.image" :alt="reward.name || ''" width="24" height="24" class="h-6 w-6 object-contain" loading="lazy" @error="($event.target as HTMLImageElement).style.display = 'none'">{{ reward.name || (`道具${reward.id}`) }} × {{ reward.count }}</span>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>
