<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const rows = ref<any[]>([])
const loading = ref(false)
const ready = ref(false)
const error = ref('')
const labels: Record<string, string> = { pushplus: 'PushPlus', serverchan: 'Server 酱', bark: 'Bark', telegram: 'Telegram', wecombot: '企业微信机器人', dingtalk: '钉钉', feishu: '飞书' }
const available = Object.entries(labels).map(([value, label]) => ({ value, label }))
async function load() {
  try {
    const r = await api.get('/api/user/notifications/channels')
    if (!r.data.ok)
      throw new Error(r.data.error)
    rows.value = r.data.data.map((row: any) => ({ ...row, token: '', endpoint: '', secret: '' }))
    ready.value = true
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
}
async function save() {
  if (!ready.value || loading.value)
    return
  loading.value = true
  error.value = ''
  try {
    const r = await api.patch('/api/user/notifications/channels', { channels: rows.value })
    if (!r.data.ok)
      throw new Error(r.data.error)
    await load()
    useToastStore().success('个人推送渠道已保存')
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
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h3>我的推送渠道</h3><p>仅向当前用户配置的渠道发送，保存后不回显凭据；留空保留已有值。</p></div><BaseButton size="sm" :loading="loading" :disabled="!ready" @click="save">
        保存
      </BaseButton>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <article v-for="(row, index) in rows" :key="index" class="feature-item w-full">
      <div class="feature-actions w-full">
        <BaseSelect v-model="row.channel" label="推送渠道" :options="available.map(o => ({ ...o, disabled: rows.some((r, i) => i !== index && r.channel === o.value) }))" /><BaseSwitch v-model="row.enabled" framed label="启用" />
      </div><BaseInput v-if="['dingtalk', 'wecombot', 'feishu'].includes(row.channel)" v-model="row.endpoint" type="password" label="Webhook 地址" :placeholder="row.configured ? '已配置，留空保留' : '服务商 HTTPS 地址'" autocomplete="off" /><BaseInput v-else v-model="row.token" type="password" label="Token" :placeholder="row.configured ? '已配置，留空保留' : '填写个人 Token'" autocomplete="off" /><BaseSwitch v-if="['telegram', 'wecombot'].includes(row.channel)" v-model="row.qrImages" framed label="直接推送重新登录二维码图片" /><BaseInput v-if="['dingtalk', 'feishu'].includes(row.channel)" v-model="row.secret" type="password" label="签名密钥（可选）" autocomplete="off" /><BaseButton variant="secondary" size="sm" @click="rows.splice(index, 1)">
        移除渠道
      </BaseButton>
    </article>
    <BaseButton v-if="rows.length < available.length" :disabled="!ready || loading" variant="secondary" @click="rows.push({ channel: available.find(o => !rows.some(r => r.channel === o.value))?.value, enabled: true, token: '', endpoint: '', secret: '' })">
      添加推送渠道
    </BaseButton>
  </section>
</template>
