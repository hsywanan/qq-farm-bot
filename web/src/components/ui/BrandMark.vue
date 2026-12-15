<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@/stores/app'

withDefaults(defineProps<{ size?: number | string }>(), { size: 28 })
const appStore = useAppStore()
const source = computed(() => appStore.isDark ? '/icon-dark.png?v=radish-20261212' : '/icon.png?v=radish-20261212')
</script>

<template>
  <img class="brand-mark-image" :src="source" :width="size" :height="size" alt="" aria-hidden="true">
</template>

<style scoped>
.brand-mark-image {
  display: block;
  flex: none;
}
</style>
