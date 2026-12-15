<script setup lang="ts">
import { computed } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { travelAsset } from '@/utils/travel-assets'

const props = defineProps<{ foods: any[], busy: boolean }>()
const emit = defineEmits<{ action: [value: { action: string, label: string, body: any }] }>()
const goods = computed(() => props.foods.filter(food => food.shop))
</script>

<template>
  <section aria-label="旅行食物商店">
    <p v-if="!goods.length" class="feature-muted">
      当前暂无旅行食物出售。
    </p>
    <div class="travel-shop-grid">
      <article v-for="food in goods" :key="food.id" class="travel-goods">
        <CommerceItemImage :src="travelAsset(food.image)" :alt="food.name" />
        <div class="travel-goods__info">
          <h3>{{ food.name }}</h3><p>{{ food.desc }}</p><span class="feature-muted">库存 {{ food.owned ?? 0 }} · {{ food.shop.price }} {{ food.shop.currency }} / 份</span>
        </div>
        <BaseButton class="travel-goods__buy" :disabled="busy || !food.unlocked" @click="emit('action', { action: 'food/buy', label: `购买 1 份${food.name}，消耗 ${food.shop.price} ${food.shop.currency}`, body: { goodsId: food.shop.goodsId, count: 1 } })">
          {{ food.unlocked ? '购买' : '未解锁' }}
        </BaseButton>
      </article>
    </div>
  </section>
</template>

<style scoped>
.travel-goods__buy {
  width: 72px;
  min-width: 72px;
  height: 40px;
  flex: none;
}
.travel-shop-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: 16px;
}
.travel-goods {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-solid);
}
.travel-goods__info {
  flex: 1;
  min-width: 0;
}
.travel-goods h3 {
  font-weight: 600;
}
.travel-goods p {
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-muted);
  margin: 6px 0;
}
@media (max-width: 480px) {
  .travel-goods {
    flex-wrap: wrap;
    padding: 14px;
    gap: 12px;
  }
  .travel-goods > button {
    margin-left: auto;
  }
}
</style>
