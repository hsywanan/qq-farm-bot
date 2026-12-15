<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  icon: string
  tone?: 'green' | 'blue' | 'violet' | 'amber'
  description?: string
}>(), { tone: 'green' })
</script>

<template>
  <section class="strategy-card farm-card space-y-4 rounded-2xl p-4" :class="`strategy-card--${tone}`">
    <header class="flex items-center gap-3">
      <span class="strategy-card__icon h-9 w-9 flex shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
        <span class="text-xl" :class="icon" />
      </span>
      <div>
        <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
          {{ title }}
        </h4>
        <p v-if="description" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          {{ description }}
        </p>
      </div>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.strategy-card {
  --strategy-accent: #34845c;
  --strategy-icon: #246a47;
  border-color: var(--ui-border) !important;
  padding: 24px;
}

.strategy-card:hover,
.strategy-card:focus-within {
  border-color: var(--ui-border-strong) !important;
}

.strategy-card--blue {
  --strategy-accent: #5081c0;
  --strategy-icon: #315e9c;
}

.strategy-card--violet {
  --strategy-accent: #8a70c0;
  --strategy-icon: #6948a8;
}

.strategy-card--amber {
  --strategy-accent: #b78339;
  --strategy-icon: #85561a;
}

.strategy-card__icon {
  color: var(--strategy-icon);
  background-color: color-mix(in srgb, var(--strategy-accent) 13%, transparent);
}

:global(.dark) .strategy-card__icon {
  color: color-mix(in srgb, var(--strategy-accent) 56%, white);
  background-color: color-mix(in srgb, var(--strategy-accent) 22%, transparent);
}
</style>
