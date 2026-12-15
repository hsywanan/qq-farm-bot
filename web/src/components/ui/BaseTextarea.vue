<script setup lang="ts">
import { NInput } from 'naive-ui/es/input'
import { computed, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

defineProps<{
  placeholder?: string
  label?: string
  disabled?: boolean
  rows?: number
}>()

const attrs = useAttrs()
const fieldId = useId()
const inputProps = computed(() => ({ ...(attrs['input-props'] as Record<string, unknown> || {}), id: String(attrs.id || fieldId) }))
const model = defineModel<string>()
</script>

<template>
  <div class="base-field">
    <label v-if="label" class="base-field__label" :for="String(attrs.id || fieldId)">
      {{ label }}
    </label>
    <NInput
      v-model:value="model"
      v-bind="attrs"
      :input-props="inputProps"
      type="textarea"
      :rows="rows || 3"
      :placeholder="placeholder"
      :disabled="disabled"
    />
  </div>
</template>
