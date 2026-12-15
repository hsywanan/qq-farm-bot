<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, defineAsyncComponent, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTabs from '@/components/PageTabs.vue'
import PetPanel from '@/components/PetPanel.vue'

const PetTravelPanel = defineAsyncComponent(() => import('@/components/PetTravelPanel.vue'))
const route = useRoute()
const router = useRouter()
watch(() => route.query.petTab, (petTab) => {
  if (petTab === 'journey') {
    const { petTab: _petTab, ...query } = route.query
    void router.replace({ path: '/activity', query: { ...query, activity: 'pet-journey' }, hash: route.hash })
  }
}, { immediate: true })
const sections = ['care', 'travel'] as const
type PetSection = typeof sections[number]
const section = computed<PetSection>({
  get: () => sections.includes(route.query.petTab as PetSection) ? route.query.petTab as PetSection : 'care',
  set: (petTab) => { void router.replace({ query: { ...route.query, petTab }, hash: route.hash }) },
})
</script>

<template>
  <div class="min-w-0 space-y-4">
    <PageTabs v-model:value="section" aria-label="宠物功能">
      <NTab name="care">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-dog-walker" aria-hidden="true" />看护与喂食</span>
      </NTab>
      <NTab name="travel">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-airport-01" aria-hidden="true" />宠物旅行</span>
      </NTab>
    </PageTabs>
    <PetPanel v-if="section === 'care'" />
    <PetTravelPanel v-else />
  </div>
</template>
