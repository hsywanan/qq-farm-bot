<script setup lang="ts">
import BaseButton from '@/components/ui/BaseButton.vue'

defineProps<{ name: string, image: string, subtitle: string, description?: string, status: string, actionLabel?: string, disabled?: boolean }>()
defineEmits<{ activate: [] }>()
</script>

<template>
  <article class="memory-card">
    <div class="memory-card__image">
      <img v-if="image" :src="image" :alt="name" width="64" height="80" loading="lazy"><span v-else class="i-carbon-image" aria-hidden="true" />
    </div>
    <div class="memory-card__heading">
      <h4 :title="name">
        {{ name }}
      </h4><span class="memory-card__status">{{ status }}</span>
    </div>
    <p class="memory-card__subtitle">
      {{ subtitle }}
    </p>
    <p class="memory-card__description">
      {{ description }}
    </p>
    <footer v-if="actionLabel" class="memory-card__footer">
      <BaseButton block size="sm" variant="secondary" :disabled="disabled" @click="$emit('activate')">
        {{ actionLabel }}
      </BaseButton>
    </footer>
  </article>
</template>

<style scoped>
.memory-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}
.memory-card__image {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88px;
  margin-bottom: 4px;
}
.memory-card__image img {
  width: 64px;
  height: 80px;
  object-fit: contain;
}
.memory-card__image > span {
  color: var(--ui-muted);
  font-size: 24px;
}
.memory-card__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.memory-card h4 {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.6;
}
.memory-card__status {
  flex: none;
  font-size: 11px;
  color: var(--ui-muted);
}
.memory-card__subtitle {
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted);
}
.memory-card__description {
  flex: 1;
  min-height: 3.2em;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  color: var(--ui-ink);
}
.memory-card__footer {
  margin-top: auto;
  padding-top: 6px;
}
@media (max-width: 480px) {
  .memory-card {
    padding: 12px;
    gap: 6px;
  }
  .memory-card__heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
  }
  .memory-card h4 {
    max-width: 100%;
  }
  .memory-card__image {
    min-height: 80px;
  }
  .memory-card__image img {
    height: 72px;
  }
}
</style>
