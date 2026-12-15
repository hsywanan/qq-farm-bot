<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import QuietHoursFields from '@/components/ui/QuietHoursFields.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  panel: 'strategy' | 'automation'
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>()

const strategyKeys = new Set([
  'ranch_strategy', 'ranch_bag_fallback', 'ranch_coop_animal', 'ranch_shed_animal',
  'ranch_coop_cub_priority', 'ranch_shed_cub_priority',
  'ranch_coop_rotation', 'ranch_shed_rotation',
  'ranch_check_min_seconds', 'ranch_check_max_seconds',
  'ranch_friend_check_min_seconds', 'ranch_friend_check_max_seconds',
  'ranch_quiet_enabled', 'ranch_quiet_start', 'ranch_quiet_end', 'ranch_quiet_continue_own',
  'ranch_stocking_delay_seconds', 'ranch_steal_delay_seconds',
])

const patrolFields = [
  { key: 'ranch_check_min_seconds', label: '巡查最小（秒）' },
  { key: 'ranch_check_max_seconds', label: '巡查最大（秒）' },
  { key: 'ranch_friend_check_min_seconds', label: '好友巡查最小（秒）' },
  { key: 'ranch_friend_check_max_seconds', label: '好友巡查最大（秒）' },
] as const

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected } = storeToRefs(useStatusStore())
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const model = ref<any>({})
const ranchAnimalOptions = ref<Array<{ value: number, label: string, kind: string }>>([])
const animalOptionsLoading = ref(false)
const animalOptionsError = ref('')
const saving = ref(false)
const error = ref('')

const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value)
const needsAnimalOptions = computed(() => {
  const auto = model.value.automation
  const strategy = auto?.ranch_strategy === 'bag_priority' ? auto.ranch_bag_fallback : auto?.ranch_strategy
  return props.panel === 'strategy' && (strategy === 'preferred' || strategy === 'rotation')
})
const waitingForAnimalOptions = computed(() => needsAnimalOptions.value && !ranchAnimalOptions.value.length)

function ranchSettingsPatch(automation: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(automation).filter(([key]) => key.startsWith('ranch_')
    && key !== 'ranch_check_minutes' && strategyKeys.has(key) === (props.panel === 'strategy')))
}

function syncFromStore() {
  if (!settings.value) {
    model.value = {}
    return
  }
  const next = JSON.parse(JSON.stringify(settings.value))
  next.automation = { ...next.automation }
  model.value = next
}

function showError(cause: unknown, fallback: string) {
  error.value = getApiErrorMessage(cause, fallback)
}

async function load() {
  error.value = ''
  const accountId = currentAccountId.value
  if (!accountId)
    return
  try {
    const loaded = await settingStore.fetchSettings(accountId)
    if (accountId !== currentAccountId.value)
      return
    if (!loaded)
      throw new Error('牧场策略读取失败')
    syncFromStore()
  }
  catch (cause) {
    showError(cause, '牧场策略读取失败')
  }
}

watch([ready, settings], ([loaded]) => {
  if (loaded && !saving.value)
    syncFromStore()
}, { immediate: true })

watch(needsAnimalOptions, (needed) => {
  if (needed && !ranchAnimalOptions.value.length)
    void loadAnimalOptions()
}, { immediate: true })

async function loadAnimalOptions() {
  if (animalOptionsLoading.value)
    return
  animalOptionsLoading.value = true
  animalOptionsError.value = ''
  try {
    const { data } = await api.get('/api/ranch/automation-options', { skipErrorToast: true } as any)
    if (!data?.ok || !Array.isArray(data.data) || !data.data.length)
      throw new Error(getApiErrorMessage(data, '牧场动物选项读取失败'))
    ranchAnimalOptions.value = data.data
  }
  catch (cause) {
    animalOptionsError.value = getApiErrorMessage(cause, '牧场动物选项读取失败')
  }
  finally {
    animalOptionsLoading.value = false
  }
}

async function save() {
  const accountId = currentAccountId.value
  if (!accountId || saving.value || !ready.value || waitingForAnimalOptions.value)
    return
  saving.value = true
  error.value = ''
  try {
    const result = await settingStore.saveSettings(accountId, { automation: ranchSettingsPatch(model.value.automation) })
    if (accountId !== currentAccountId.value)
      return
    if (result.ok || result.saved)
      syncFromStore()
    if (result.unconfirmed && result.saved)
      toast.warning(result.error || '设置已保存，等待运行中的账号确认')
    else if (result.ok)
      toast.success(props.panel === 'strategy' ? '牧场策略设置已保存' : '牧场自动控制已保存')
    else
      throw new Error(result.error || '保存失败')
  }
  catch (cause) {
    showError(cause, '牧场设置保存失败')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后配置牧场自动化与养殖策略" icon="i-carbon-user-avatar" />
    <template v-else>
      <p v-if="error" class="text-sm text-red-600 dark:text-red-400" role="alert">
        {{ error }}
      </p>
      <p v-if="settingsLoading && !ready" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400" role="status">
        <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
        加载中...
      </p>
      <BaseButton v-else-if="!ready" variant="secondary" size="sm" @click="load">
        重新读取牧场设置
      </BaseButton>
      <template v-else>
        <AutomationSettingsForm
          v-model="model"
          in-ranch
          :panel="props.panel"
          hide-save
          :ranch-animal-options="ranchAnimalOptions"
          :ranch-animal-options-loading="animalOptionsLoading"
          :ranch-animal-options-error="animalOptionsError"
          :account-id="currentAccountId"
          :connected="currentAccountConnected"
          :saving="saving"
          :fertilizer-land-type-options="props.fertilizerLandTypeOptions"
          :fertilizer-options="props.fertilizerOptions"
          @reload-animals="loadAnimalOptions"
        />
        <template v-if="props.panel === 'strategy'">
          <StrategySettingsCard title="巡查间隔" icon="i-carbon-time" tone="blue">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput
                v-for="field in patrolFields" :key="field.key"
                v-model.number="model.automation[field.key]"
                :label="field.label" type="number" min="20" max="3600" step="1"
              />
            </div>
          </StrategySettingsCard>

          <StrategySettingsCard title="静默时段" icon="i-carbon-moon" tone="violet">
            <BaseSwitch v-model="model.automation.ranch_quiet_enabled" framed label="启用静默时段" />
            <QuietHoursFields
              v-model:start="model.automation.ranch_quiet_start"
              v-model:end="model.automation.ranch_quiet_end"
              :disabled="!model.automation.ranch_quiet_enabled"
            />
            <BaseSwitch v-model="model.automation.ranch_quiet_continue_own" framed label="静默时继续自家巡查" :disabled="!model.automation.ranch_quiet_enabled" />
            <p class="text-xs text-gray-500">静默时暂停好友巡查。起止时间相同表示全天静默，以面板系统时区为准。</p>
          </StrategySettingsCard>

          <StrategySettingsCard title="操作延迟" icon="i-carbon-timer" tone="amber">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput v-model.number="model.automation.ranch_stocking_delay_seconds" label="补栏间隔（秒）" type="number" min="0" max="60" step="1" />
              <BaseInput v-model.number="model.automation.ranch_steal_delay_seconds" label="偷取产物间隔（秒）" type="number" min="0" max="300" step="1" />
            </div>
            <p class="text-xs text-gray-500">操作间隔用于两次连续的自动补栏或偷取产物，设为 0 时关闭额外间隔。</p>
          </StrategySettingsCard>
        </template>
        <div class="flex justify-end">
          <BaseButton variant="primary" size="sm" :loading="saving" :disabled="waitingForAnimalOptions" @click="save">
            {{ props.panel === 'strategy' ? '保存策略设置' : '保存自动控制' }}
          </BaseButton>
        </div>
      </template>
    </template>
  </div>
</template>
