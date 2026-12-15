<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'

const { accountId, data, error, loading, busy, load, act } = useAccountResource<Record<string, any>>('/api/close-friend')
const options = ref<any>(null)
void api.get('/api/close-friend/options').then((r) => {
  if (r.data.ok)
    options.value = r.data.data
}).catch(() => {})
const relation = ref<string | number>(1)
const gid = ref('')
const remarks = ref<Record<string, string>>({})
const pending = ref<{ action: string, gid: string, name: string, eventType?: number, remark?: string, relationType?: number } | null>(null)
watch(accountId, () => {
  pending.value = null
  remarks.value = {}
})
watch(data, (value) => {
  remarks.value = Object.fromEntries((value?.friends?.friends || []).map((friend: any) => [friend.gid, friend.remark || '']))
})
const remarkOptions = (friend: any) => [{ label: '清除称谓', value: '' }, ...(options.value?.remarks.find((r: any) => r.relationType === friend.relationType)?.options || []).map((value: string) => ({ label: value, value }))]
const friends = computed<any[]>(() => data.value?.friends?.friends || [])
const candidates = computed<any[]>(() => data.value?.candidates?.candidates || [])
const candidateOptions = computed(() => candidates.value.map(friend => ({ label: `${friend.name || friend.gid} · 亲密度 ${friend.intimacy}`, value: friend.gid })))
const weeklyByGid = computed(() => new Map<string, any>((data.value?.weeklies || []).map((row: any) => [String(row.gid), row])))
const applications = computed<any[]>(() => data.value?.applications?.applications || [])
const relationOptions = computed(() => (options.value?.relations || options.value?.relationTypes || []).map((r: any) => ({ label: r.name || r.label, value: r.type ?? r.value })))
async function execute() {
  if (!pending.value)
    return
  const item = pending.value
  try {
    await act(`/api/close-friend/${item.action}`, { gid: item.gid, relationType: item.relationType, remark: item.remark, eventType: item.eventType })
    if (pending.value !== item)
      return
    useToastStore().success('密友操作已完成')
    pending.value = null
  }
  catch { /* Keep the confirmation open on failure. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>密友</h2><p>关系、亲密进度与申请均来自当前游戏账号。</p></div><BaseButton variant="secondary" :loading="loading" @click="load">
        刷新
      </BaseButton>
    </header>
    <p v-if="error || data?.friendsError" class="feature-error" role="alert">
      {{ error || data?.friendsError }}
    </p>
    <p v-if="data?.candidatesError" class="feature-error" role="alert">
      {{ data.candidatesError }}
    </p>
    <BaseSelect v-if="candidateOptions.length" v-model="gid" filterable label="选择游戏好友" :options="candidateOptions" />
    <div class="feature-actions">
      <BaseInput v-model="gid" label="好友 GID" /><BaseSelect v-model="relation" label="密友关系" :options="relationOptions" /><BaseButton :disabled="busy || !gid || !relationOptions.length" @click="pending = { action: 'apply', gid, relationType: Number(relation), name: '申请建立密友关系' }">
        发送申请
      </BaseButton>
    </div>
    <div class="feature-grid">
      <article v-for="friend in friends" :key="friend.gid" class="feature-item">
        <h3>{{ friend.name || friend.nickname || friend.gid }}</h3><p>{{ friend.relationName || friend.relationTypeName }} · 亲密度 {{ friend.intimacy }} · 密友 {{ friend.stats?.days ?? '—' }} 天</p><p v-if="weeklyByGid.has(String(friend.gid))" class="feature-muted">
          本周亲密度剩余 {{ weeklyByGid.get(String(friend.gid)).remaining }} / {{ weeklyByGid.get(String(friend.gid)).limit }}
        </p><BaseSelect v-model="remarks[friend.gid]" label="称谓" :options="remarkOptions(friend)" /><div class="feature-actions">
          <BaseButton variant="secondary" :disabled="busy" @click="pending = { action: 'remark', gid: friend.gid, remark: remarks[friend.gid] || '', name: '修改称谓' }">
            修改称谓
          </BaseButton><BaseButton variant="secondary" :disabled="busy" @click="pending = { action: 'dissolve', gid: friend.gid, name: '解除密友关系' }">
            解除关系
          </BaseButton>
        </div>
      </article>
    </div>
    <h3>收到的申请</h3>
    <p v-if="data?.applicationsError" role="alert">
      {{ data.applicationsError }}
    </p>
    <p v-if="!loading && !applications.length && !data?.applicationsError" class="feature-muted">
      暂无收到的申请。
    </p>
    <div v-for="entry in applications" :key="entry.gid" class="feature-row">
      <span>{{ entry.name || entry.nickname || entry.gid }}</span><BaseButton :disabled="busy" @click="pending = { action: 'accept', gid: entry.gid, name: '接受密友申请' }">
        接受
      </BaseButton><BaseButton variant="secondary" :disabled="busy" @click="pending = { action: 'reject', gid: entry.gid, name: '拒绝密友申请' }">
        拒绝
      </BaseButton>
    </div>
    <p v-if="!loading && !friends.length && !error && !data?.friendsError" class="feature-muted">
      当前没有密友，可向游戏好友发送申请。
    </p>
    <h3>密友互动记录</h3><p v-if="data?.interactionsError" role="alert">
      {{ data.interactionsError }}
    </p><div v-for="entry in data?.interactions?.interactions || []" :key="`${entry.gid}:${entry.createdAt}:${entry.eventType}`" class="feature-row">
      <div class="flex-1">
        <strong>{{ entry.name }}</strong><p class="feature-muted">
          {{ entry.eventLabel || '互动记录' }} · {{ new Date(entry.createdAt * 1000).toLocaleString() }}
        </p>
      </div><BaseButton v-if="entry.eventType === 1" variant="secondary" :disabled="busy" @click="pending = { action: 'claim', gid: entry.gid, name: '领取密友互动奖励', eventType: entry.eventType }">
        领取奖励
      </BaseButton>
    </div>
    <ConfirmModal :show="!!pending" :title="pending?.name" :message="pending ? `对好友 ${pending.gid} 执行${pending.name}？` : ''" :loading="busy" @cancel="pending = null" @confirm="execute" />
  </section>
</template>
