<script setup lang="ts">
import type { ThemeMode } from '@/stores/app'
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { shallowRef } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAppStore } from '@/stores/app'
import { themePalettes } from '@/ui/theme-palette'

const app = useAppStore()
const show = shallowRef(false)
const modes: Array<{ key: ThemeMode, label: string, icon: string }> = [
  { key: 'light', label: '浅色', icon: 'i-carbon-sun' },
  { key: 'dark', label: '深色', icon: 'i-carbon-moon' },
  { key: 'system', label: '跟随系统', icon: 'i-carbon-screen' },
]
function reset() {
  app.setThemeMode('light')
  app.setThemeAccent('green')
}
</script>

<template>
  <NButton quaternary circle aria-label="主题设置" title="主题设置" :aria-expanded="show" @click="show = true">
    <span class="i-carbon-color-palette text-xl" aria-hidden="true" />
  </NButton>
  <NModal v-model:show="show" preset="card" title="主题设置" class="theme-dialog">
    <div class="theme-settings">
      <section aria-labelledby="appearance-title">
        <h3 id="appearance-title">
          外观模式
        </h3><div class="appearance-options" role="group" aria-label="外观模式">
          <button v-for="mode in modes" :key="mode.key" type="button" :aria-pressed="app.themeMode === mode.key" class="appearance-option" :class="{ 'is-selected': app.themeMode === mode.key }" @click="app.setThemeMode(mode.key)">
            <span :class="mode.icon" aria-hidden="true" /><span>{{ mode.label }}</span>
          </button>
        </div>
      </section>
      <section aria-labelledby="accent-title">
        <h3 id="accent-title">
          主题色
        </h3><div class="accent-options" role="group" aria-label="主题色">
          <button v-for="(palette, key) in themePalettes" :key="key" type="button" class="accent-option" :aria-pressed="app.themeAccent === key" @click="app.setThemeAccent(key)">
            <span class="accent-swatch" :style="{ background: palette.fill }"><span v-if="app.themeAccent === key" class="i-carbon-checkmark" aria-hidden="true" /></span><span>{{ palette.name }}</span>
          </button>
        </div>
      </section>
      <footer class="theme-settings__footer">
        <p>选择后立即生效，仅保存在当前浏览器。</p><BaseButton size="sm" variant="text" @click="reset">
          恢复默认
        </BaseButton>
      </footer>
    </div>
  </NModal>
</template>

<style scoped>
.theme-settings {
  display: flex;
  flex-direction: column;
  gap: 26px;
}
.theme-settings h3 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-ink);
}
.appearance-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.appearance-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 13px;
}
.appearance-option > span:first-child {
  font-size: 24px;
}
.appearance-option.is-selected {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.accent-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px 10px;
}
.accent-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  border-radius: 10px;
  color: var(--ui-muted);
  font-size: 12px;
}
.accent-swatch {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  color: white;
  font-size: 20px;
}
.accent-option[aria-pressed='true'] {
  color: var(--ui-ink);
  font-weight: 600;
}
.accent-option[aria-pressed='true'] .accent-swatch {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.appearance-option:hover,
.accent-option:hover {
  filter: brightness(0.96);
}
.appearance-option:focus-visible,
.accent-option:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.theme-settings__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  border-top: 1px solid var(--ui-border);
  padding-top: 16px;
}
.theme-settings__footer p {
  max-width: 230px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted);
}
</style>

<style>
.theme-dialog.n-card {
  width: min(440px, calc(100vw - 32px));
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  border-radius: 18px;
}
</style>
