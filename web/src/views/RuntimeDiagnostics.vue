<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const data = ref<any>(null)
const loading = ref(false)
const error = ref('')
async function load() {
  error.value = ''
  loading.value = true
  try {
    const r = await api.get('/api/admin/runtime')
    if (!r.data.ok)
      throw new Error(r.data.error)
    data.value = r.data.data
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}
async function setMode(value: boolean) {
  loading.value = true
  try {
    const r = await api.patch('/api/admin/runtime', { lowMemory: value })
    if (!r.data.ok)
      throw new Error(r.data.error)
    await load()
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}
const mb = (value: number) => `${(value / 1024 / 1024).toFixed(1)} MB`
onMounted(load)
</script>

<template>
  <section class="min-w-0 farm-card rounded-lg p-4 space-y-4">
    <header class="flex items-start justify-between gap-3">
      <div>
        <h3 class="mb-2 text-base font-semibold">
          运行诊断
        </h3><p>查看面板进程与运行负载。</p>
      </div><BaseButton variant="secondary" :loading="loading" @click="load">
        刷新
      </BaseButton>
    </header><p v-if="error" class="feature-error" role="alert">
      {{ error }}
    </p><template v-if="data">
      <BaseSwitch framed :model-value="data.preferences.lowMemory" :disabled="loading" label="低内存模式" @update:model-value="setMode($event === true)" /><p class="feature-muted">
        启用后，每个账号与全局保留最近 200 条内存日志，后台状态推送间隔延长至 30 秒。自动任务和心跳间隔保持配置值。
      </p><div class="feature-grid">
        <article class="feature-item">
          <h4>面板内存</h4><p>常驻 {{ mb(data.memory.rss) }}</p><p>堆内存 {{ mb(data.memory.heapUsed) }} / {{ mb(data.memory.heapTotal) }}</p>
        </article><article class="feature-item">
          <h4>运行状态</h4><p>已运行 {{ Math.floor(data.uptime / 60) }} 分钟</p><p>运行账号 {{ data.runningAccounts }} 个</p><p>Node.js {{ data.nodeVersion }}</p>
        </article>
      </div>
    </template>
  </section>
</template>
