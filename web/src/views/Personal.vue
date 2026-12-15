<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AccountLedgerPanel from '@/components/AccountLedgerPanel.vue'
import BagPanel from '@/components/BagPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import GiftCodePanel from '@/components/GiftCodePanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import TaskPanel from '@/components/TaskPanel.vue'

type PersonalTab = 'farm' | 'bag' | 'task' | 'gift-code' | 'ledger'

const route = useRoute()
const router = useRouter()
const tabNames: PersonalTab[] = ['farm', 'bag', 'task', 'gift-code', 'ledger']
const currentTab = computed<PersonalTab>({
  get: () => tabNames.includes(route.query.tab as PersonalTab) ? route.query.tab as PersonalTab : 'farm',
  set: (tab) => { void router.replace({ query: { ...route.query, tab } }) },
})

const tabPanels: Record<PersonalTab, any> = {
  'farm': FarmPanel,
  'bag': BagPanel,
  'task': TaskPanel,
  'gift-code': GiftCodePanel,
  'ledger': AccountLedgerPanel,
}

watch(() => route.query.tab, (tab) => {
  if (tab === 'pet' || tab === 'travel') {
    const { tab: oldTab, petTab, ...query } = route.query
    if (petTab === 'journey')
      void router.replace({ path: '/activity', query: { ...query, activity: 'pet-journey' }, hash: route.hash })
    else
      void router.replace({ path: '/pets', query: { ...query, petTab: oldTab === 'travel' ? 'travel' : petTab }, hash: route.hash })
  }
}, { immediate: true })

const visitedTabs = ref<PersonalTab[]>([currentTab.value])

watch(currentTab, (tab) => {
  if (!visitedTabs.value.includes(tab))
    visitedTabs.value.push(tab)
})
</script>

<template>
  <div class="page-stack flex flex-col">
    <PageTabs v-model:value="currentTab" animated>
      <NTab name="farm">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-sprout" />我的农场</span>
      </NTab>
      <NTab name="bag">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-box" />我的背包</span>
      </NTab>
      <NTab name="task">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" />每日礼包</span>
      </NTab>
      <NTab name="gift-code">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" />口令兑换</span>
      </NTab>
      <NTab name="ledger">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-document" />收支记录</span>
      </NTab>
    </PageTabs>

    <div class="min-w-0">
      <div v-for="tab in visitedTabs" v-show="tab === currentTab" :key="tab">
        <component :is="tabPanels[tab]" />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 个人页的面板随页面整体滚动：Tab 吸顶，面板工具栏在桌面端吸在 Tab 下方（.panel-sticky），
   手机端随内容滚走，列表获得接近整屏的阅读区域。 */
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

:deep(.personal-panel__scroll) {
  min-width: 0;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
