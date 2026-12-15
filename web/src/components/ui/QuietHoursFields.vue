<script setup lang="ts">
import { NTimePicker } from 'naive-ui/es/time-picker'

defineProps<{ disabled?: boolean }>()
const start = defineModel<string>('start', { required: true })
const end = defineModel<string>('end', { required: true })
</script>

<template>
  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
    <label class="base-field">
      <span class="base-field__label">开始时间</span>
      <NTimePicker v-model:formatted-value="start" class="w-full" format="HH:mm" value-format="HH:mm" :clearable="false" :disabled="disabled" />
    </label>
    <label class="base-field">
      <span class="base-field__label">结束时间</span>
      <NTimePicker v-model:formatted-value="end" class="w-full" format="HH:mm" value-format="HH:mm" :clearable="false" :disabled="disabled" />
    </label>
  </div>
</template>
