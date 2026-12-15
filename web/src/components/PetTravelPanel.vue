<script setup lang="ts">
import { NTab } from 'naive-ui'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import TravelAlbum from '@/components/TravelAlbum.vue'
import TravelFoodShop from '@/components/TravelFoodShop.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { travelAsset } from '@/utils/travel-assets'

const { accountId, data, loading, error, busy, load, act } = useAccountResource<Record<string, any>>('/api/activity-center/travel')
const route = useRoute()
const router = useRouter()
const travelMenus = [
  { key: 'trip', label: '行程行囊' },
  { key: 'shop', label: '食物商店' },
  { key: 'map', label: '游历地图' },
  { key: 'memories', label: '旅行纪念' },
  { key: 'companions', label: '好友同游' },
  { key: 'diaries', label: '游历日记' },
  { key: 'levels', label: '探险等级' },
]
const travelTab = computed({
  get: () => travelMenus.some(menu => menu.key === route.query.travelTab) ? String(route.query.travelTab) : 'trip',
  set: (value) => { void router.replace({ query: { ...route.query, travelTab: value } }) },
})
const companionTab = ref('sent')
const companionRows = computed(() => data.value?.invites?.[companionTab.value] || [])
const dogId = ref<string | number>('')
const foodId = ref<string | number>('')
const toyId = ref<string | number>('0')
const count = ref<string | number>(1)
const inviteUid = ref('')
const pending = ref<{ action: string, label: string, body?: any } | null>(null)
watch(accountId, () => {
  pending.value = null
})
const availableDogs = computed(() => (data.value?.dogs || []).filter((d: any) => d.unlocked && !d.busy && !d.resting && !d.fatigued && !d.guarding).map((d: any) => ({ label: d.name, value: d.id })))
const foods = computed(() => (data.value?.foods || []).map((f: any) => ({ label: `${f.name} · 库存 ${f.owned ?? f.count ?? 0}`, value: f.id })))
const toys = computed(() => [{ label: '不带玩具', value: '0' }, ...(data.value?.toys || []).map((t: any) => ({ label: `${t.name} × ${t.count}`, value: t.id }))])
async function execute() {
  if (!pending.value)
    return
  try {
    const request = pending.value
    await act(`/api/activity-center/travel/${request.action}`, request.body || {})
    if (pending.value !== request)
      return
    useToastStore().success(`${pending.value.label}已完成`)
    pending.value = null
  }
  catch { /* Keep error visible. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>宠物旅行</h2><p>行程、宠物状态、信件和奖励以游戏接口为准。</p></div><BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
        刷新
      </BaseButton>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <PageTabs v-model:value="travelTab" inline aria-label="宠物旅行功能">
      <NTab v-for="menu in travelMenus" :key="menu.key" :name="menu.key">
        {{ menu.label }}
      </NTab>
    </PageTabs>
    <template v-if="data">
      <template v-if="travelTab === 'trip'">
        <p class="feature-muted">
          旅行等级 {{ data.level }} · 经验 {{ data.exp }} / {{ data.nextLevelExp }}
        </p>
        <div class="feature-actions">
          <BaseButton :disabled="busy || !data.available" @click="pending = { action: 'initial/claim', label: '领取初始道具' }">
            领取初始道具
          </BaseButton><BaseButton :disabled="busy || !data.settlePending" @click="pending = { action: 'settle/claim', label: '领取旅行结算' }">
            领取旅行结算
          </BaseButton><BaseButton :disabled="busy || !(data.letters || []).some((l: any) => l.state === 1)" @click="pending = { action: 'letter/claim', label: '领取信件奖励' }">
            领取信件奖励
          </BaseButton>
        </div>
        <div class="feature-grid">
          <article v-for="dog in data.dogs" :key="dog.id" class="feature-item">
            <img v-if="travelAsset(dog.image)" :src="travelAsset(dog.image)" alt="" width="64" height="64"><h3>{{ dog.name }}</h3><p>{{ !dog.unlocked ? '尚未解锁' : dog.busy ? '旅行中' : dog.resting ? '休息中' : dog.guarding ? '守护中' : '空闲' }}</p><p class="feature-muted">
              {{ dog.skillDesc }}
            </p><BaseButton v-if="dog.guarding" variant="secondary" :disabled="busy" @click="pending = { action: 'dog/withdraw', label: '收回守护宠物' }">
              收回守护
            </BaseButton>
          </article>
        </div>
        <p v-if="data.trip?.beginTime" class="feature-muted">
          {{ data.trip.dogName }} · 出发 {{ new Date(data.trip.beginTime * 1000).toLocaleString() }} · 预计归来 {{ data.trip.endTime ? new Date(data.trip.endTime * 1000).toLocaleString() : '等待游戏同步' }}
        </p>
        <h3>准备行囊</h3>
        <div class="feature-grid">
          <BaseSelect v-model="dogId" label="旅行宠物" :options="availableDogs" /><BaseSelect v-model="foodId" label="旅行食物" :options="foods" /><BaseInput v-model="count" type="number" :min="1" :max="99" label="食物份数" /><BaseSelect v-model="toyId" label="旅行玩具" :options="toys" />
        </div>
        <BaseButton :disabled="busy || !data.available || !dogId || !foodId" @click="pending = { action: 'place', label: '派遣宠物旅行', body: { dogId, foodId, toyId, foodCount: Number(count) } }">
          出发旅行
        </BaseButton>
      </template>
      <TravelFoodShop v-else-if="travelTab === 'shop'" :foods="data.foods || []" :busy="busy" @action="pending = $event" />
      <template v-else-if="travelTab === 'companions'">
        <h3>好友同游</h3><div class="feature-actions">
          <BaseInput v-model="inviteUid" label="好友 UID" /><BaseButton :disabled="busy || !inviteUid || !data.invites?.inviteOpen" @click="pending = { action: 'invite/send', label: '邀请好友同游', body: { uid: inviteUid } }">
            发送邀请
          </BaseButton>
        </div>
        <p class="feature-muted">
          接受、拒绝邀请请在游戏内操作，当前尚无经验证的对应协议。
        </p>
        <PageTabs v-model:value="companionTab" inline aria-label="同游邀请">
          <NTab name="sent">
            邀请好友
          </NTab><NTab name="received">
            收到邀请
          </NTab>
        </PageTabs>
        <p v-if="!companionRows.length" class="feature-muted">
          {{ companionTab === 'received' ? '暂未收到同游邀请。' : data.invites?.inviteOpen ? '当前可以邀请好友同游。' : '宠物出门旅行 1 小时之内才能邀请好友。' }}
        </p>
        <article v-for="(invite, index) in companionRows" :key="invite.uid || index" class="feature-item">
          <h3>{{ invite.nickname || invite.uid || '同游邀请' }}</h3><p>{{ invite.statusText || '邀请状态以游戏内为准' }}</p>
        </article>
      </template>
      <template v-else-if="travelTab === 'diaries'">
        <h3>游历日记</h3><p v-if="!data.diaries?.length" class="feature-muted">
          还没有旅行日记。
        </p>
        <article v-for="(diary, index) in data.diaries" :key="index" class="feature-item">
          <p>{{ diary.city }} · {{ new Date(diary.createdAt * 1000).toLocaleString() }}</p><span v-for="(segment, n) in diary.segments" :key="n" :class="{ 'font-semibold': segment.bold }">{{ segment.text }}</span>
        </article>
      </template>
      <template v-else-if="travelTab === 'levels'">
        <h3>探险等级 {{ data.level }}</h3>
        <p>旅行经验 {{ data.exp }} / {{ data.nextLevelExp }}</p>
        <progress class="travel-progress" :value="data.exp" :max="data.nextLevelExp || 1" aria-label="探险经验" />
        <div class="feature-grid">
          <article v-for="benefit in data.levelBenefits || []" :key="benefit.level" class="feature-item" :class="{ 'travel-locked': !benefit.unlocked }">
            <h3>{{ benefit.level }} 级 · {{ benefit.unlocked ? '已解锁' : '待解锁' }}</h3>
            <p v-for="skill in benefit.skills" :key="skill.id">
              {{ skill.desc || skill.name }}
            </p>
          </article>
        </div>
      </template>
      <TravelAlbum v-else :view="travelTab === 'map' ? 'map' : 'memories'" :travel="data" :busy="busy" @action="pending = $event" />
    </template>
    <ConfirmModal :show="!!pending" :title="pending?.label" message="执行前会核对游戏状态，成功后重新读取结果。" :loading="busy" @cancel="pending = null" @confirm="execute" />
  </section>
</template>

<style scoped>
.travel-progress {
  width: 100%;
  height: 10px;
  accent-color: var(--ui-primary);
}
.travel-locked {
  color: var(--ui-muted);
  background: var(--ui-surface-strong);
}
</style>
