<script setup lang="ts">
import { ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'

interface Goods { index: number, itemId: number, remaining: number, totalLimit: number, priceId: number, price: number, name?: string, image?: string }
const { accountId, data, error, loading, busy, load, act } = useAccountResource<{ goods: Goods[], nextRefreshTime: number }>('/api/rare-shop')
const toast = useToastStore()
const quantities = ref<Record<number, number>>({})
const chosen = ref<Goods | null>(null)
watch(accountId, () => {
  chosen.value = null
})
async function purchase() {
  const item = chosen.value
  if (!item)
    return
  try {
    const result = await act('/api/rare-shop/purchase', { index: item.index, count: quantities.value[item.index] || 1, expected: item })
    if (chosen.value !== item)
      return
    toast.success(`获得 ${item.name || `物品 ${result.itemId}`} × ${result.itemCount}`)
    chosen.value = null
  } catch { /* Error is shown inline. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div><h2>稀有商店</h2><p>读取游戏实时货架，购买前核对商品与价格。</p></div><BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
        刷新
      </BaseButton>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="data?.nextRefreshTime" class="feature-muted">
      下次轮换：{{ new Date(data.nextRefreshTime * 1000).toLocaleString() }}
    </p>
    <div class="feature-grid">
      <article v-for="item in data?.goods || []" :key="item.index" class="feature-item">
        <img v-if="item.image" :src="item.image" :alt="item.name || ''" width="64" height="64">
        <h3>{{ item.name || `物品 ${item.itemId}` }}</h3>
        <p>剩余 {{ item.remaining }} / {{ item.totalLimit }} · 单价 {{ item.price }} {{ item.priceId === 1001 ? '金币' : item.priceId === 1004 ? '钻石' : `货币 ${item.priceId}` }}</p>
        <div class="feature-actions">
          <BaseInput v-model="quantities[item.index]" type="number" label="购买数量" :min="1" :max="item.remaining" :disabled="busy || !item.remaining" /><BaseButton :disabled="busy || !item.remaining || (quantities[item.index] || 1) > item.remaining" @click="chosen = item">
            购买
          </BaseButton>
        </div>
      </article>
    </div>
    <p class="feature-muted">
      广告刷新需在游戏内完成，完成后点击刷新同步。
    </p>
    <ConfirmModal :show="!!chosen" title="购买稀有商品" :message="chosen ? `购买 ${chosen.name || chosen.itemId} × ${quantities[chosen.index] || 1}，预计消耗 ${chosen.price * (quantities[chosen.index] || 1)}。` : ''" :loading="busy" @cancel="chosen = null" @confirm="purchase" />
  </section>
</template>
