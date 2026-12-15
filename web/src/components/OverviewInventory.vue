<script setup lang="ts">
defineProps<{
  available: boolean
  items: Array<{ label: string; value: string; icon: string }>
}>()
</script>

<template>
  <section class="overview-inventory" aria-label="库存">
    <div class="overview-inventory__heading"><h2>库存</h2><RouterLink :to="{ path: '/personal', query: { tab: 'bag' } }">查看背包<span class="i-carbon-chevron-right" aria-hidden="true" /></RouterLink></div>
    <dl class="inventory-list">
      <div v-for="item in items" :key="item.label" class="inventory-row">
        <dt><span :class="item.icon" class="inventory-row__icon" aria-hidden="true" />{{ item.label }}</dt>
        <dd>{{ available ? item.value : '—' }}</dd>
      </div>
    </dl>
    <p class="inventory-note">化肥余量与收藏点随账号同步。</p>
  </section>
</template>

<style scoped>
.overview-inventory { border:1px solid var(--ui-border); border-radius:20px; background:var(--ui-surface-solid); padding:26px 24px 20px; min-width:0; }
.overview-inventory__heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
.overview-inventory__heading h2 { font-size:17px; font-weight:600; letter-spacing:-.3px; }
.overview-inventory__heading a { color:var(--ui-primary); display:inline-flex; align-items:center; gap:3px; font-size:11px; }
.overview-inventory__heading a:hover { text-decoration:underline; }
.inventory-row { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:48px; }
.inventory-row + .inventory-row { border-top:1px solid var(--ui-border); }
.inventory-row dt { display:flex; align-items:center; gap:10px; font-size:13px; }
.inventory-row__icon { width:16px; height:16px; color:var(--ui-muted); }
.inventory-row dd { font-size:14px; font-weight:600; font-variant-numeric:tabular-nums; }
.inventory-note { color:var(--ui-muted); font-size:11px; margin-top:12px; line-height:1.5; }
@media (max-width:1099px) and (min-width:640px) { .inventory-list { display:grid; grid-template-columns:1fr 1fr; column-gap:32px; } .inventory-row:nth-child(2) { border-top:0; } }
@media (max-width:639px) { .overview-inventory { padding:20px; border-radius:16px; } }
</style>
