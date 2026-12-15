<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NSelect } from 'naive-ui/es/select'
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import HourInput from '@/components/ui/HourInput.vue'
import RanchCubPriority from './RanchCubPriority.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

export type AutomationSettingsFormModel = Pick<
  SettingsState,
  | 'automation'
  | 'fertilizerBuyOrganicCount'
  | 'fertilizerBuyOrganicThresholdHours'
  | 'fertilizerBuyNormalCount'
  | 'fertilizerBuyNormalThresholdHours'
  | 'fertilizerBuyCheckIntervalMinutes'
  | 'autoAcceptFriendMinLevel'
  | 'autoAcceptRequireOwnLevel'
  | 'autoAcceptHarvestStealEnabled'
  | 'autoAcceptHarvestStealHarvest'
  | 'autoAcceptHarvestStealSteal'
> & { emailClaimHour: number | string }

withDefaults(defineProps<{
  inRanch?: boolean
  panel?: 'automation' | 'strategy'
  /** 页面级统一保存时隐藏表单自带的底部按钮。 */
  hideSave?: boolean
  ranchAnimalOptions?: Array<{ value: number, label: string, kind: string }>
  ranchAnimalOptionsLoading?: boolean
  ranchAnimalOptionsError?: string
  accountId?: string
  connected?: boolean
  saving: boolean
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false })

const emit = defineEmits<{
  save: []
  reloadAnimals: []
}>()

const settings = defineModel<AutomationSettingsFormModel>({ required: true })
const ripeningOnly = computed(() => ['normal_ripen', 'organic_ripen'].includes(settings.value.automation.fertilizer ?? 'none'))
const ripeningEnabled = computed(() => ripeningOnly.value || settings.value.automation.fertilizer === 'smart')
const ripeningFertilizerLabel = computed(() => settings.value.automation.fertilizer === 'normal_ripen' ? '普通化肥' : '有机化肥')
const ranchSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_produce', '自动生产'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_prefer_giant_cubs', '优先放养背包巨大幼崽'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_market_organic_poop', '集市粑粑兑换有机化肥'],
  ['ranch_market_organic_pinecone', '集市松果兑换有机化肥'],
  ['ranch_clean', '自动清理'],
  ['ranch_grass', '自动补充牧草'],
  ['ranch_grass_buy', '牧草不足时购买（金券）'],
  ['ranch_fill_cans', '自动填充库存罐头'],
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_feed_normal', '普通罐头', 'ranch_feed_normal_stage'],
  ['ranch_feed_organic', '有机罐头', 'ranch_feed_organic_stage'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
] as const
const ranchFriendSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const
const ranchStrategies = [
  { label: '按已解锁等级', value: 'level' },
  { label: '指定动物', value: 'preferred' },
  { label: '按顺序轮养', value: 'rotation' },
  { label: '优先背包幼崽', value: 'bag_priority' },
]
const ranchFeedStages = [
  { label: '可喂养时就用', value: 'any' },
  { label: '仅最长阶段', value: 'longest' },
  { label: '成长期 · 加速到生产期', value: 'to_production' },
  { label: '成熟期 · 距收获 10 分钟内', value: 'near_harvest' },
]
</script>

<template>
  <div class="space-y-4">
    <div class="automation-card-layout" :class="{ 'automation-card-layout--single': inRanch }">
      <div v-if="inRanch" class="automation-card-column">
        <StrategySettingsCard
          :title="panel === 'strategy' ? '养殖策略' : '日常牧场'"
          :description="panel === 'strategy' ? '按窝和棚的空位补栏' : '管理生产、收获、补栏与每日奖励'"
          icon="i-fa-solid-paw"
        >
          <div v-if="panel === 'automation'" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="[key, label, stageKey] in ranchSwitches"
              :key="key"
              class="setting-option"
              :class="{ 'ranch-feed-setting': stageKey }"
            >
              <BaseSwitch v-model="settings.automation[key]" :label="stageKey ? `${label}喂养` : label" :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass" />
              <BaseSelect
                v-if="stageKey"
                v-model="settings.automation[stageKey]"
                :label="`${label}使用时机`"
                :aria-label="`${label}使用时机`"
                size="small"
                :options="ranchFeedStages"
                :disabled="!settings.automation[key]"
              />
            </div>
            <div class="col-span-full text-xs text-gray-500 dark:text-gray-400">
              两种兑换可独立开启；松果按 8 小时、4 小时、1 小时兑换，粑粑按 4 小时、1 小时兑换。到访或货币到账后排队，登录、重连和日常巡查时核对集市状态。
            </div>
            <div class="setting-option">
              <BaseInput v-model.number="settings.automation.ranch_grass_threshold_percent" class="w-full" label="牧草余量不超过（%）时补充" type="number" min="1" max="100" step="1" :disabled="!settings.automation.ranch_grass" />
            </div>
          </div>
          <div v-if="panel === 'automation'" class="mt-4">
            <h4 class="mb-2 text-sm font-bold">
              好友互动
            </h4>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="setting-option">
                <BaseSwitch v-model="settings.automation[key]" :label="label" />
              </div>
            </div>
          </div>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BaseSelect v-model="settings.automation.ranch_strategy" label="养殖策略" :options="ranchStrategies" />
            <BaseSelect v-if="settings.automation.ranch_strategy === 'bag_priority'" v-model="settings.automation.ranch_bag_fallback" label="第二优先策略" :options="ranchStrategies.filter(item => item.value !== 'bag_priority')" />
            <template v-if="['preferred', 'rotation'].includes((settings.automation.ranch_strategy === 'bag_priority' ? settings.automation.ranch_bag_fallback : settings.automation.ranch_strategy) || '')">
              <p v-if="ranchAnimalOptionsLoading" class="col-span-full text-sm text-gray-500 dark:text-gray-400" role="status">
                正在读取牧场动物选项…
              </p>
              <div v-else-if="ranchAnimalOptionsError" class="col-span-full flex flex-wrap items-center gap-2">
                <p class="text-sm text-red-600 dark:text-red-400" role="alert">
                  {{ ranchAnimalOptionsError }}
                </p>
                <BaseButton variant="secondary" size="sm" @click="emit('reloadAnimals')">
                  重试
                </BaseButton>
              </div>
              <template v-else-if="settings.automation.ranch_strategy === 'rotation' || (settings.automation.ranch_strategy === 'bag_priority' && settings.automation.ranch_bag_fallback === 'rotation')">
                <label class="base-field">
                  <span class="base-field__label">窝 · 轮养顺序</span>
                  <NSelect v-model:value="settings.automation.ranch_coop_rotation" :options="ranchAnimalOptions.filter(animal => animal.kind === '窝')" multiple filterable placeholder="按顺序选择动物" />
                </label>
                <label class="base-field">
                  <span class="base-field__label">棚 · 轮养顺序</span>
                  <NSelect v-model:value="settings.automation.ranch_shed_rotation" :options="ranchAnimalOptions.filter(animal => animal.kind === '棚')" multiple filterable placeholder="按顺序选择动物" />
                </label>
                <p class="col-span-full text-sm text-gray-500">按选定顺序补栏，跳过当前未解锁或无货的动物。留空时暂停该设施的轮养补栏。</p>
              </template>
              <template v-else>
                <BaseSelect v-model="settings.automation.ranch_coop_animal" label="窝 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '窝')]" />
                <BaseSelect v-model="settings.automation.ranch_shed_animal" label="棚 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '棚')]" />
              </template>
            </template>
          </div>
          <RanchCubPriority
            v-if="panel === 'strategy' && settings.automation.ranch_strategy === 'bag_priority'"
            v-model="settings.automation"
            :account-id="accountId"
            :connected="connected"
            class="mt-4"
          />
        </StrategySettingsCard>
      </div>

      <div v-if="!inRanch" class="automation-card-column">
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600 dark:bg-green-900/25 dark:text-green-400">
              <span class="i-carbon-sprout text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                日常农场
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                管理巡田、种植、任务和产出处理
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm" label="自动种植收获" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_keep_activity_seeds" label="保留活动种子" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_activity_seed_deadline" label="活动作物来不及成熟时跳过" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_growth_task_planting" label="成长任务优先种植" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.skip_own_weed_bug" label="巡田时跳过一键务农" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
            </div>
            <div class="setting-option"><BaseSwitch v-model="settings.automation.activity_deadline_notify" label="活动截止前一天提醒" /></div>
            <div class="setting-option"><BaseSwitch v-model="settings.automation.daily_report" label="发送运行日报" /><BaseInput v-if="settings.automation.daily_report" v-model="settings.automation.daily_report_hour" type="number" :min="0" :max="23" label="日报发送时间（时）" /></div>
            <div class="setting-option"><BaseSwitch v-model="settings.automation.solar_auto_claim" label="自动领取节令与季度奖励" /></div>
            <div class="setting-option"><BaseSwitch v-model="settings.automation.solar_auto_answer" label="节令自动答题" /></div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_auto_illustrated" label="自动领取图鉴奖励" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.farm_auto_collection_rewards" label="自动领取藏品奖励" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
            </div>
            <div v-if="settings.automation.sell" class="setting-option">
              <BaseSwitch v-model="settings.automation.sell_gold_fruits" label="同时出售黄金果实" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
            </div>
            <div class="setting-option">
              <HourInput
                v-model="settings.emailClaimHour"
                class="w-full"
                label="自动邮箱领取（时）"
                help="默认 10 时，每天检查一次；0 时为午夜。加减到边界会循环。"
              />
            </div>
          </div>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/25 dark:text-amber-400">
              <span class="i-carbon-chemistry text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                施肥管理
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                设置施肥策略、范围和化肥补充
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
            </div>
          </div>

          <div
            v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
            class="mt-3 rounded-lg bg-green-50 p-3 text-sm space-y-3 dark:bg-green-900/20"
          >
            <div v-if="settings.automation.fertilizer_buy_organic" class="space-y-2">
              <div class="text-green-700 font-medium dark:text-green-400">
                有机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <div v-if="settings.automation.fertilizer_buy_normal" class="space-y-2">
              <div class="text-green-700 font-medium dark:text-green-400">
                无机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="检测间隔 (分钟)" type="number" min="1" max="1440" />
            <p class="text-xs text-gray-500 dark:text-gray-400">
              系统会按检测间隔检查化肥余量，低于阈值时自动购买。两种化肥同时开启时优先购买有机化肥。
            </p>
          </div>

          <div class="mt-3 border border-amber-200 rounded-lg bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-900/10">
            <div class="mb-2 text-sm text-amber-800 font-medium dark:text-amber-300">
              施肥范围
            </div>
            <NCheckboxGroup v-model:value="settings.automation.fertilizer_land_types">
              <div class="grid grid-cols-2 gap-2 md:grid-cols-3">
                <NCheckbox
                  v-for="option in fertilizerLandTypeOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </NCheckbox>
              </div>
            </NCheckboxGroup>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              仅对选中土地类型的地块执行施肥策略。
            </p>
          </div>

          <div class="mt-3 space-y-3">
            <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
            <div
              v-if="ripeningEnabled"
              class="flex flex-wrap gap-4 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-900/20"
            >
              <BaseInput
                v-model.number="settings.automation.fertilizer_smart_seconds"
                label="快成熟判定秒数"
                type="number"
                min="30"
                max="3600"
                class="w-40"
              />
              <span class="flex items-end pb-2 text-xs text-gray-500 dark:text-gray-400">
                距离成熟时间 ≤ 此秒数时施{{ ripeningFertilizerLabel }}（默认 300 秒）
              </span>
              <p v-if="ripeningOnly" class="w-full text-xs text-gray-500 dark:text-gray-400">
                只在巡田时催熟，不在播种后提前施肥；每季独立判断，不受「多季补肥」开关影响。
              </p>
            </div>
          </div>
        </section>
      </div>

      <div v-if="!inRanch" class="automation-card-column">
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/25 dark:text-blue-400">
              <span class="i-carbon-user-multiple text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                好友互动
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                管理好友农场互动和好友申请
              </p>
            </div>
          </div>

          <div class="rounded-lg bg-blue-50 p-3 dark:bg-blue-900/20">
            <div class="mb-2 text-xs text-blue-700 font-medium dark:text-blue-300">
              互动行为
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_help_protect_dog_only" label="只帮护主犬好友" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="经验满不帮忙" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
              </div>
            </div>
          </div>

          <div class="mt-3 rounded-lg bg-blue-50 p-3 space-y-3 dark:bg-blue-900/20">
            <BaseSwitch v-model="settings.automation.friend_auto_accept" framed label="自动通过好友申请" />
            <template v-if="settings.automation.friend_auto_accept">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div class="setting-option">
                  <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" class="w-full" label="最低等级" type="number" min="0" max="200" />
                </div>
                <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" framed label="不低于自己等级" />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                最低等级设为 0 表示不限制固定等级；开启等级条件时需同时满足所有条件。
              </p>
              <div class="flex flex-wrap items-end gap-3">
                <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" framed label="收偷比过滤" />
                <BaseInput
                  v-model.number="settings.autoAcceptHarvestStealHarvest"
                  label="收获"
                  type="number"
                  min="0"
                  max="9999"
                  class="w-28"
                  :disabled="!settings.autoAcceptHarvestStealEnabled"
                />
                <span class="pb-2 text-xs text-gray-500 dark:text-gray-400">:</span>
                <BaseInput
                  v-model.number="settings.autoAcceptHarvestStealSteal"
                  label="偷菜"
                  type="number"
                  min="1"
                  max="9999"
                  class="w-28"
                  :disabled="!settings.autoAcceptHarvestStealEnabled"
                />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                默认按 8:1 比较收获/偷菜数量，不合格的申请会直接拒绝。
              </p>
            </template>
          </div>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-900/25 dark:text-violet-400">
              <span class="i-carbon-store text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                神秘商人
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                自动购买商品并接收相关提醒
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
            </div>
            <div class="setting-option">
              <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
            </div>
            <div class="setting-option sm:col-span-2">
              <BaseSwitch
                v-model="settings.automation.mystery_shop_purchase_notify"
                label="购买提醒"
                :disabled="!settings.automation.mystery_shop_auto_buy"
              />
            </div>
          </div>

          <div v-if="settings.automation.mystery_shop_auto_buy" class="mt-3 rounded-lg bg-gray-50 p-3 space-y-3 dark:bg-gray-800/60">
            <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
              允许使用的货币
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" label="金币" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" label="点券" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" label="金豆豆" />
              </div>
              <div class="setting-option">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_diamond" label="钻石" />
              </div>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              自动购买会先按标价币种筛选，再检查余额是否足够。提醒使用「系统设置 → 通知设置」中启用的类型和渠道。
            </p>
          </div>
          <p v-else class="mt-3 text-xs text-gray-500 dark:text-gray-400">
            到货提醒可单独开启；购买提醒需先打开自动购买。
          </p>
        </section>
      </div>
    </div>

    <div v-if="!hideSave" class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
      <BaseButton variant="primary" size="sm" :loading="saving" @click="emit('save')">
        保存自动控制
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.automation-card-layout {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 24px;
}

.automation-card-column {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 24px;
}

.automation-card-column > section { padding:24px; }
.automation-card-layout :deep(.base-switch) { width:100%; flex-direction:row-reverse; justify-content:space-between; }
.automation-card-layout :deep(.base-switch__label) { margin-right:auto; text-align:left; }
.automation-card-layout :deep(.setting-option) { min-height:54px; }
.automation-card-layout :deep(.setting-option:has(.base-field)) { align-items:stretch; }
@media (max-width:639px) { .automation-card-column > section { padding:18px; } }

.ranch-feed-setting {
  flex-direction: column;
  align-items: stretch;
  gap: 0.5rem;
}

@media (min-width: 1280px) {
  .automation-card-layout:not(.automation-card-layout--single) > .automation-card-column {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
    align-self: stretch;
  }

  .automation-card-layout:not(.automation-card-layout--single) > .automation-card-column > section + section {
    align-self: start;
  }
}

@media (max-width: 1279px) {
  .automation-card-layout {
    display: block;
  }

  .automation-card-column {
    display: contents;
  }

  .automation-card-layout section {
    margin-bottom: 1rem;
  }
}
.automation-card-layout--single {
  display: block;
}
</style>
