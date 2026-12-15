<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'

const state = ref<any>(null)
const checked = ref<any>(null)
const bundleVersion = ref('')
const loading = ref(false)
const error = ref('')
const notice = ref('')
const pending = ref<'install' | 'rollback' | null>(null)
async function load() {
  error.value = ''
  try {
    const r = await api.get('/api/admin/resources')
    if (!r.data.ok)
      throw new Error(r.data.error)
    state.value = r.data.data
    if (!bundleVersion.value)
      bundleVersion.value = r.data.data.bundleVersion || ''
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
}
async function check() {
  loading.value = true
  error.value = ''
  checked.value = null
  try {
    const r = await api.post('/api/admin/resources/check', { bundleVersion: bundleVersion.value }, { timeout: 60000 })
    if (!r.data.ok)
      throw new Error(r.data.error)
    checked.value = r.data.data
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}
async function execute() {
  if (!pending.value)
    return
  loading.value = true
  error.value = ''
  try {
    const r = await api.post(`/api/admin/resources/${pending.value}`, { bundleVersion: checked.value?.bundleVersion, version: checked.value?.version }, { timeout: 300000 })
    if (!r.data.ok)
      throw new Error(r.data.error)
    state.value = r.data.data
    checked.value = null
    pending.value = null
    notice.value = '资源版本已切换。请重启面板进程，再启动游戏账号，使所有配置与缓存使用同一版本。'
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}
onMounted(load)
</script>

<template>
  <section class="min-w-0 farm-card rounded-lg p-4 space-y-4">
    <header class="flex items-start justify-between gap-3">
      <div>
        <h3 class="mb-2 text-base font-semibold">
          官方资源
        </h3><p>从官方 CDN 读取配置清单，完整校验后安装。每次保留上一个版本供回滚，不改写项目内置资源。</p>
      </div>
    </header><p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p><p v-if="notice" role="status">
      {{ notice }}
    </p><p class="feature-muted break-all">
      当前版本：{{ state?.active === 'builtin' ? '项目内置配置' : state?.active || '读取中' }}
    </p><div class="feature-actions">
      <BaseInput v-model="bundleVersion" label="官方 mainscene 版本号" placeholder="从官方客户端 settings 中读取" :disabled="loading" /><BaseButton :loading="loading" :disabled="!bundleVersion" @click="check">
        在线检查
      </BaseButton>
    </div><p class="feature-muted">
      版本号应来自官方客户端资源清单，不从活动编号推算。当前安装范围为配置表，保留现有图片资源；图片补齐另行检查。
    </p><article v-if="checked" class="feature-item">
      <h4>{{ checked.available ? '发现不同的配置版本' : '当前已是该配置版本' }}</h4><p>{{ checked.count }} 份配置 · mainscene {{ checked.bundleVersion }}</p><p class="feature-muted break-all">
        校验标识 {{ checked.version }}
      </p><BaseButton v-if="checked.available" :disabled="loading" @click="pending = 'install'">
        安装此版本
      </BaseButton>
    </article><BaseButton v-if="state?.previous" variant="secondary" :disabled="loading" @click="pending = 'rollback'">
      回滚到上一个版本
    </BaseButton><ConfirmModal :show="!!pending" :title="pending === 'install' ? '安装官方配置' : '回滚官方配置'" message="请先停止全部游戏账号。完成后需要重启面板进程，以确保配置版本一致。" :loading="loading" @cancel="pending = null" @confirm="execute" />
  </section>
</template>
