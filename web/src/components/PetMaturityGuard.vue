<script setup lang="ts">
import type { PetInfo } from '@/stores/pet'
import type { AutomationConfig } from '@/stores/setting'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ accountId: string, dogs: PetInfo[], connected: boolean }>()
const emit = defineEmits<{ fed: [] }>()
const toast = useToastStore()
const enabled = ref(false)
const dogId = ref(0)
const leadSeconds = ref<number | string>(10)
const maxSeconds = ref<number | string>(120)
const recallSeconds = ref<number | string>(5)
const autoFeed = ref(false)
const keepDays = ref<number | string>(10)
const buyFood = ref(false)
const buyFoodItem = ref(90004)
const buyMinCount = ref<number | string>(1)
const buyCount = ref<number | string>(1)
const savedFoodSettings = ref('')
const foodOptions = [
  { value: 90004, label: '1 天狗粮' },
  { value: 90005, label: '3 天狗粮' },
  { value: 90006, label: '5 天狗粮' },
]
const feeding = ref(false)
const feedResult = ref('')
const ready = ref(false)
const loadError = ref('')
const saving = ref(false)
const reload = ref(0)
let revision = 0

const dogOptions = computed(() => {
  const options = props.dogs.filter(dog => dog.owned).map(dog => ({ value: dog.id, label: dog.name }))
  if (dogId.value && !options.some(dog => dog.value === dogId.value))
    options.push({ value: dogId.value, label: `已保存的宠物 #${dogId.value}` })
  return options
})

function inRange(value: number | string, min: number, max: number) {
  const number = Number(value)
  return value !== '' && Number.isInteger(number) && number >= min && number <= max
}

const foodSettings = computed(() => ({
  pet_auto_feed: autoFeed.value,
  pet_feed_keep_days: Number(keepDays.value) || 10,
  pet_auto_buy_food: buyFood.value,
  pet_buy_food_item_id: buyFoodItem.value,
  pet_buy_food_min_count: Number(buyMinCount.value) || 1,
  pet_buy_food_count: Number(buyCount.value) || 1,
}))
const canRunFeed = computed(() => props.connected && (autoFeed.value || buyFood.value)
  && savedFoodSettings.value === JSON.stringify(foodSettings.value))
const valid = computed(() => (!enabled.value || (dogId.value > 0
  && inRange(leadSeconds.value, 5, 300) && inRange(maxSeconds.value, 1, 3600) && inRange(recallSeconds.value, 0, 300)))
  && (!autoFeed.value || inRange(keepDays.value, 1, 30))
  && (!buyFood.value || (inRange(buyMinCount.value, 1, 100) && inRange(buyCount.value, 1, 100))))

function readConfig(automation: AutomationConfig) {
  enabled.value = automation.pet_maturity_guard === true
  dogId.value = automation.pet_guard_dog_id || 0
  leadSeconds.value = automation.pet_guard_lead_seconds ?? 10
  maxSeconds.value = automation.pet_guard_max_seconds ?? 120
  recallSeconds.value = automation.pet_guard_recall_seconds ?? 5
  autoFeed.value = automation.pet_auto_feed === true
  keepDays.value = automation.pet_feed_keep_days ?? 10
  buyFood.value = automation.pet_auto_buy_food === true
  buyFoodItem.value = automation.pet_buy_food_item_id ?? 90004
  buyMinCount.value = automation.pet_buy_food_min_count ?? 1
  buyCount.value = automation.pet_buy_food_count ?? 1
  savedFoodSettings.value = JSON.stringify(foodSettings.value)
}

watch([() => props.accountId, reload], async ([accountId], _, onCleanup) => {
  revision++
  ready.value = false
  saving.value = false
  feeding.value = false
  feedResult.value = ''
  loadError.value = ''
  readConfig({})
  if (!accountId)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': accountId },
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (controller.signal.aborted)
      return
    if (!data?.ok)
      throw new Error(data?.error || '读取守护设置失败')
    readConfig(data.data?.automation || {})
    ready.value = true
  }
  catch (error) {
    if (!controller.signal.aborted)
      loadError.value = getApiErrorMessage(error, '读取守护设置失败')
  }
}, { immediate: true })

async function save() {
  if (!props.accountId || !ready.value || !valid.value || saving.value || feeding.value)
    return
  const request = revision
  saving.value = true
  try {
    const automation = {
      pet_maturity_guard: enabled.value,
      pet_guard_dog_id: dogId.value,
      pet_guard_lead_seconds: Number(leadSeconds.value) || 10,
      pet_guard_max_seconds: Number(maxSeconds.value) || 120,
      pet_guard_recall_seconds: recallSeconds.value === '' ? 5 : Number(recallSeconds.value),
      ...foodSettings.value,
    }
    const { data } = await api.post('/api/settings/save', { automation }, {
      headers: { 'x-account-id': props.accountId },
      timeout: 15000,
      skipErrorToast: true,
    } as any)
    if (request !== revision)
      return
    if (!data?.ok && !data?.saved)
      throw new Error(data?.error || '保存守护设置失败')
    readConfig(data.data?.automation || automation)
    if (data.ok)
      toast.success('宠物自动化设置已保存')
    else
      toast.warning(data.error || '设置已保存，等待账号确认')
  }
  catch (error) {
    if (request === revision)
      toast.error(getApiErrorMessage(error, '保存守护设置失败'))
  }
  finally {
    if (request === revision)
      saving.value = false
  }
}
async function runFeed() {
  if (!canRunFeed.value || feeding.value || saving.value)
    return
  const request = revision
  feeding.value = true
  feedResult.value = ''
  try {
    const { data } = await api.post('/api/pets/auto-feed/run', {}, {
      headers: { 'x-account-id': props.accountId },
      timeout: 30000,
      skipErrorToast: true,
    } as any)
    if (revision !== request)
      return
    if (!data?.ok)
      throw new Error(data?.error || '自动喂食检查失败')
    feedResult.value = data.data?.message || '已检查狗粮'
    if (data.data?.fed || data.data?.bought)
      emit('fed')
  }
  catch (error) {
    if (revision === request)
      feedResult.value = getApiErrorMessage(error, '自动喂食检查失败')
  }
  finally {
    if (revision === request)
      feeding.value = false
  }
}
</script>

<template>
  <StrategySettingsCard
    title="宠物自动化"
    icon="i-carbon-security"
  >
    <div v-if="loadError" class="flex flex-wrap items-center gap-3" role="alert">
      <span class="text-sm text-gray-500">{{ loadError }}</span>
      <BaseButton variant="secondary" size="sm" @click="reload++">
        重试
      </BaseButton>
    </div>
    <p v-else-if="!ready" class="text-sm text-gray-500" role="status">
      正在读取守护设置…
    </p>
    <template v-else>
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section class="pet-automation-card space-y-3">
          <BaseSwitch v-model="enabled" label="资本模式" :disabled="saving || feeding" />
          <p class="text-xs text-gray-500">
            作物快成熟时自动上场，按设置在收获后或达到最长守护时间时收回。
          </p>
          <template v-if="enabled">
            <BaseSelect
              :model-value="dogId || undefined"
              label="守护宠物"
              placeholder="选择已获得的宠物"
              :options="dogOptions"
              :disabled="saving || feeding"
              @update:model-value="dogId = Number($event)"
            />
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput v-model="leadSeconds" label="成熟前提前上场（秒）" type="number" :min="5" :max="300" :step="1" :disabled="saving || feeding" />
              <BaseInput v-model="maxSeconds" label="最长守护时间（秒）" type="number" :min="1" :max="3600" :step="1" :disabled="saving || feeding" />
              <BaseInput v-model="recallSeconds" label="收获后延迟收回（秒）" type="number" :min="0" :max="300" :step="1" :disabled="saving || feeding" />
            </div>
          </template>
        </section>

        <section class="pet-automation-card space-y-3">
          <BaseSwitch v-model="autoFeed" label="自动喂食" :disabled="saving || feeding" />
          <p class="text-xs text-gray-500">
            登录后和每 15 分钟检查狗粮。资本模式上场前，剩余不足 60 秒也会检查是否能补粮。
          </p>
          <template v-if="autoFeed">
            <BaseInput
              v-model="keepDays"
              label="保持守护时长（天）"
              type="number"
              :min="1"
              :max="30"
              :step="1"
              :disabled="saving || feeding"
            />
          </template>

          <div class="border-t border-[var(--ui-border)] pt-3 space-y-3">
            <BaseSwitch v-model="buyFood" label="自动购买狗粮" :disabled="saving || feeding" />
            <template v-if="buyFood">
              <BaseSelect
                :model-value="buyFoodItem"
                label="购买规格"
                :options="foodOptions"
                :disabled="saving || feeding"
                @update:model-value="buyFoodItem = Number($event)"
              />
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model="buyMinCount" label="库存低于（份）" type="number" :min="1" :max="100" :step="1" :disabled="saving || feeding" />
                <BaseInput v-model="buyCount" label="每次最多购买（份）" type="number" :min="1" :max="100" :step="1" :disabled="saving || feeding" />
              </div>
              <p class="text-xs text-gray-500">
                按商城实时价格花费钻石，受余额和限购约束。
              </p>
            </template>
          </div>
          <BaseButton
            v-if="autoFeed || buyFood"
            variant="secondary"
            size="sm"
            :loading="feeding"
            :disabled="!canRunFeed || saving"
            @click="runFeed"
          >
            立即检查
          </BaseButton>
          <p v-if="feedResult" class="text-xs text-gray-500" role="status">{{ feedResult }}</p>
        </section>
      </div>
      <div class="flex justify-end">
        <BaseButton size="sm" :loading="saving" :disabled="!valid || feeding" @click="save">
          保存宠物自动化设置
        </BaseButton>
      </div>
    </template>
  </StrategySettingsCard>
</template>

<style scoped>
.pet-automation-card {
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface);
}

.pet-automation-card {
  padding: 12px;
}

</style>
