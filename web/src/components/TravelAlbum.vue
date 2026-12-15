<script setup lang="ts">
import { NTab } from 'naive-ui'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTabs from '@/components/PageTabs.vue'
import TravelMemoryCard from '@/components/TravelMemoryCard.vue'
import { travelAsset } from '@/utils/travel-assets'

const props = defineProps<{ travel: any, busy: boolean, view: 'map' | 'memories' }>()
const emit = defineEmits<{ action: [value: { action: string, label: string, body?: any }] }>()
const route = useRoute()
const router = useRouter()
const memoryTab = computed({
  get: () => route.query.albumTab === 'collections' ? 'collections' : 'postcards',
  set: (albumTab: string) => { void router.replace({ query: { ...route.query, albumTab }, hash: route.hash }) },
})
const collectionsOwned = computed(() => (props.travel.collections || []).filter((item: any) => Number(item.count) > 0).length)
function unlock(card: any) {
  emit('action', { action: 'card/unlock', label: `消耗 ${card.cost} 个碎片解锁${card.name}`, body: { cardId: card.id } })
}
</script>

<template>
  <section v-if="view === 'memories'" class="travel-album" aria-label="旅行纪念">
    <header class="album-toolbar">
      <PageTabs v-model:value="memoryTab" compact inline aria-label="旅行纪念分类">
        <NTab name="postcards">
          <span class="inline-flex items-center gap-2"><span class="i-carbon-image" aria-hidden="true" />明信片册</span>
        </NTab>
        <NTab name="collections">
          <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" aria-hidden="true" />文创藏品</span>
        </NTab>
      </PageTabs>
      <div class="album-summary" aria-live="polite">
        <span v-if="memoryTab === 'postcards'">已收藏 <b>{{ travel.collection?.owned ?? '未获取' }}</b> / {{ travel.collection?.total ?? '未获取' }}</span>
        <span v-else>已收集 <b>{{ collectionsOwned }}</b> / {{ travel.collections?.length ?? 0 }}</span>
        <span v-if="memoryTab === 'postcards'" class="album-currency"><img v-if="travelAsset(travel.cardChip?.image)" :src="travelAsset(travel.cardChip.image)" alt="" width="20" height="20">卡牌碎片 <b>{{ travel.cardChip?.count ?? '未获取' }}</b></span>
      </div>
    </header>
    <div v-if="memoryTab === 'postcards'" class="travel-album-grid" aria-label="明信片册">
      <TravelMemoryCard v-for="card in travel.collection?.cards || []" :key="card.id" :name="card.name" :image="travelAsset(card.image)" :subtitle="`${card.city} · ${card.star} 星`" :description="card.desc" :status="card.owned ? '已收藏' : '未收藏'" :action-label="card.owned ? '已收藏' : card.cost ? `${card.cost} 碎片解锁` : '暂不可解锁'" :disabled="busy || card.owned || !card.canExchange || !card.cost || travel.cardChip?.count == null || travel.cardChip.count < card.cost" @activate="unlock(card)" />
    </div>
    <div v-else class="travel-album-grid" aria-label="文创藏品">
      <TravelMemoryCard v-for="item in travel.collections || []" :key="item.id" :name="item.name" :image="travelAsset(item.image)" :subtitle="`拥有 ${item.count} 个`" :description="[item.desc, item.wayDesc].filter(Boolean).join('。')" :status="item.count > 0 ? '已收集' : '未收集'" />
    </div>
  </section>
  <section v-else class="travel-album" aria-label="游历地图">
    <h3 class="font-semibold">
      游历地图
    </h3>
    <div class="travel-city-grid">
      <article v-for="city in travel.cities || []" :key="city.id" class="travel-city">
        <h4>{{ city.name }}</h4><p>{{ city.desc }}</p><p class="feature-muted">
          {{ city.discovered ? '已发现' : '尚未发现' }} · {{ city.cards?.filter((card: any) => card.owned).length ?? 0 }} / {{ city.totalCount ?? city.total ?? city.cards?.length ?? 0 }} 张明信片
        </p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.travel-album {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}
.album-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}
.album-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  color: var(--ui-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.album-summary b {
  color: var(--ui-ink);
  font-weight: 600;
}
.album-currency {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.travel-album-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr));
  gap: 16px;
}
.travel-city-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: 16px;
}
.travel-city {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}
.travel-city h4 {
  font-weight: 600;
}
.travel-city p {
  font-size: 13px;
  line-height: 1.6;
}
@media (max-width: 480px) {
  .album-toolbar {
    align-items: stretch;
    gap: 12px;
  }
  .album-summary {
    font-size: 12px;
    gap: 12px;
  }
  .travel-album-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
}
</style>
