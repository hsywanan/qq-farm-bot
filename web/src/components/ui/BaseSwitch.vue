<script setup lang="ts">
import { NSwitch } from 'naive-ui/es/switch'

import { useId } from 'vue'
const labelId = useId()
const props = defineProps<{
  label?: string
  disabled?: boolean
  framed?: boolean
}>()

const model = defineModel<boolean>()

function toggleFromLabel() {
  if (!props.disabled)
    model.value = !model.value
}
</script>

<template>
  <div class="base-switch" :class="{ 'setting-option': framed }">
    <NSwitch v-model:value="model" :disabled="disabled" :aria-labelledby="label ? labelId : undefined" />
    <button
      v-if="label"
      :id="labelId"
      type="button"
      :disabled="disabled"
      class="base-switch__label"
      @click="toggleFromLabel"
    >
      {{ label }}
    </button>
  </div>
</template>
