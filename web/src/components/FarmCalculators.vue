<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { buildingUpgradeRows, landUpgradeRows } from '@/utils/farm-calculations'

const data = ref<any>(null)
const error = ref('')
const totalExp = ref<string | number>(0)
const targetLevel = ref<string | number>(2)
const expPerHour = ref<string | number>(1000)
const landId = ref<string | number>(1)
const landFrom = ref<string | number>(1)
const landTo = ref<string | number>(2)
const animalId = ref<string | number>(60002)
const animalCount = ref<string | number>(1)
const buildingFrom = ref<string | number>('')
const buildingTo = ref<string | number>(2)
const buildingOptions = computed(() => {
  const rows = data.value?.buildings || []
  return rows.filter((b: any) => rows.some((next: any) => next.id === b.nextId && next.level === b.level + 1 && next.cost))
    .map((b: any) => ({ label: `${b.name} Lv.${b.level}`, value: b.id }))
})
const levelResult = computed(() => {
  const target = data.value?.levels.find((l: any) => l.level === Number(targetLevel.value))
  if (!target || !Number.isFinite(Number(totalExp.value)) || Number(totalExp.value) < 0)
    return null
  const needed = Math.max(0, target.exp - Number(totalExp.value))
  return { needed, hours: Number(expPerHour.value) > 0 ? needed / Number(expPerHour.value) : null }
})
function costs(rows: any[], field: string) {
  const result = new Map<string, bigint>()
  for (const row of rows) {
    for (const part of String(row[field] || '').split(';').filter(Boolean)) {
      const [id, amount] = part.split(':')
      if (id && amount && /^\d+$/.test(amount))
        result.set(id, (result.get(id) || 0n) + BigInt(amount))
    }
  }
  return [...result].map(([id, amount]) => `${data.value?.currencies.find((c: any) => String(c.id) === id)?.name || `物品 ${id}`} ${amount.toLocaleString()}`).join('、') || '无消耗'
}
const landResult = computed(() => {
  const rows = landUpgradeRows(data.value?.landCosts || [], Number(landId.value), Number(landFrom.value), Number(landTo.value))
  return rows?.length ? { cost: costs(rows, 'items_need'), level: Math.max(...rows.map((r: any) => r.level_need)) } : null
})
const animalResult = computed(() => {
  const a = data.value?.animals.find((v: any) => v.id === Number(animalId.value))
  if (!a || !Number.isSafeInteger(Number(animalCount.value)) || Number(animalCount.value) < 1 || Number(animalCount.value) > 100)
    return null
  const seconds = Number(a.infant_sec) + Number(a.grow_sec) + Number(a.product_round_sec) * Number(a.max_produce_count) + Number(a.mature_sec)
  return { seconds, grass: a.grassSecondsPerItem > 0 ? Math.ceil(seconds / a.grassSecondsPerItem) * Number(animalCount.value) : null, exp: (Number(a.produce_exp) * Number(a.max_produce_count) + Number(a.harvest_exp)) * Number(animalCount.value) }
})
const buildingResult = computed(() => {
  const first = data.value?.buildings.find((b: any) => b.id === Number(buildingFrom.value))
  if (!first || Number(buildingTo.value) <= first.level)
    return null
  const rows = buildingUpgradeRows(data.value.buildings, first.id, Number(buildingTo.value))
  return rows ? { cost: costs(rows, 'cost'), seconds: rows.reduce((n: number, b: any) => n + Number(b.upgradeSeconds || 0), 0) } : null
})
onMounted(async () => {
  try {
    const r = await api.get('/api/game-reference')
    if (!r.data.ok)
      throw new Error(r.data.error)
    data.value = r.data.data
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
})
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>农牧计算器</h2><p>按当前配置估算基础数值；不包含随机变异、装扮、宠物和临时活动加成。</p></div>
    </header><p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <div class="feature-grid">
      <article class="feature-item">
        <h3>升级所需经验</h3><BaseInput v-model="totalExp" type="number" :min="0" label="当前累计经验" /><BaseInput v-model="targetLevel" type="number" :min="1" :max="data?.levels.length || 280" label="目标等级" /><BaseInput v-model="expPerHour" type="number" :min="0" label="平均每小时经验" /><p v-if="levelResult">
          还需 {{ levelResult.needed.toLocaleString() }} 经验<span v-if="levelResult.hours !== null"> · 约 {{ levelResult.hours.toFixed(1) }} 小时</span>
        </p>
      </article>
      <article class="feature-item">
        <h3>土地升级</h3><BaseInput v-model="landId" type="number" :min="1" :max="24" label="地块编号" /><BaseInput v-model="landFrom" type="number" :min="1" :max="10" label="当前土地等级" /><BaseInput v-model="landTo" type="number" :min="2" :max="10" label="目标土地等级" /><p v-if="landResult">
          {{ landResult.cost }} · 农场等级要求 {{ landResult.level }}
        </p><p v-else class="feature-muted">
          当前范围没有可计算的升级配置。
        </p>
      </article>
      <article class="feature-item">
        <h3>牧场基础投入</h3><BaseSelect v-model="animalId" label="动物" :options="(data?.animals || []).map((a: any) => ({ label: a.name, value: a.id }))" /><BaseInput v-model="animalCount" type="number" :min="1" :max="100" label="动物数量" /><p v-if="animalResult">
          完整养殖基础时长 {{ (animalResult.seconds / 3600).toFixed(2) }} 小时 · 约 {{ animalResult.grass ?? '未知' }} 份牧草 · {{ animalResult.exp }} 基础经验
        </p>
      </article>
      <article class="feature-item">
        <h3>建筑升级</h3><BaseSelect v-model="buildingFrom" label="当前建筑" :options="buildingOptions" filterable /><BaseInput v-model="buildingTo" type="number" :min="2" :max="100" label="目标等级" /><p v-if="buildingResult">
          {{ buildingResult.cost }} · 共 {{ (buildingResult.seconds / 3600).toFixed(2) }} 小时
        </p>
        <p v-if="!buildingResult" class="feature-muted">
          选择可升级的建筑和更高的目标等级；配置不完整时不估算费用。
        </p>
      </article>
    </div>
  </section>
</template>
