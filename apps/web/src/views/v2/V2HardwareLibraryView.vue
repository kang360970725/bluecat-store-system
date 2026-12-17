<template>
  <div class="hardware-page">
    <header class="hardware-header">
      <h1>硬件基础配置库</h1>
      <div class="header-actions">
        <n-button secondary @click="openPartners">厂商与供应商</n-button>
        <n-button secondary @click="entryMode = 'single'">单条录入</n-button>
        <n-button type="primary" @click="entryMode = 'batch'">批次录入</n-button>
      </div>
    </header>

    <div class="library-grid">
      <nav class="types" aria-label="硬件类型">
        <h2>硬件类型</h2>
        <button v-for="category in categories" :key="category.key" type="button" :aria-pressed="selectedType === category.key"
          @click="selectType(category.key)">
          <span>{{ category.label }}</span><span>{{ category.count ?? '—' }}</span>
        </button>
      </nav>

      <section class="inventory" aria-label="硬件台账" :aria-busy="loading">
        <div class="inventory-toolbar">
          <div class="inventory-heading"><h2>{{ selectedType ? HARDWARE_TYPES[selectedType] : '全部硬件' }}</h2><span v-if="result">{{ result.total }} 件</span></div>
          <form class="inventory-search" @submit.prevent="search">
            <n-input v-model:value="searchInput" clearable placeholder="型号、资产编码、采购批次或序列号" :maxlength="120"
              :input-props="{ 'aria-label': '搜索硬件或厂商、供应商' }" @clear="clearSearch" />
            <n-button attr-type="submit" secondary>搜索</n-button>
          </form>
        </div>
        <n-alert v-if="error" type="error" :bordered="false" class="inventory-alert">
          {{ error }} <n-button text type="primary" @click="load">重试</n-button>
        </n-alert>
        <n-spin :show="loading">
          <div v-if="result?.rows.length" class="asset-table-wrap">
            <table class="asset-table">
              <thead>
                <tr><th scope="col">硬件</th><th scope="col">资产编码与采购</th><th scope="col">采购单价</th>
                  <th scope="col">折旧估值</th><th scope="col">市场参考</th><th scope="col"><span class="sr-only">操作</span></th></tr>
              </thead>
              <tbody>
                <tr v-for="item in result.rows" :key="item.id">
                  <th scope="row">
                    <strong>{{ [item.brand, item.model].filter(Boolean).join(' ') }}</strong>
                    <small>{{ HARDWARE_TYPES[item.type] }}<template v-if="item.specification"> · {{ item.specification }}</template></small>
                    <small v-if="item.manufacturerName">厂商 {{ item.manufacturerName }}</small>
                    <small v-if="item.supplierName">供应商 {{ item.supplierName }}</small>
                    <small v-if="item.serialNumber">序列号 {{ item.serialNumber }}</small>
                  </th>
                  <td data-label="资产编码与采购">
                    <span>{{ item.assetNumber }}</span><small>{{ item.purchasedOn || "采购日期待补" }}</small><small v-if="item.inventoryLocation">{{ item.inventoryLocation }}</small>
                  </td>
                  <td data-label="采购单价" class="number">{{ item.unitPrice === null ? "待补" : money(item.unitPrice) }}</td>
                  <td data-label="折旧估值" class="number"><strong>{{ item.residualEstimate === null ? "待补采购资料" : money(item.residualEstimate) }}</strong>
                    <small>{{ item.usefulLifeMonths }} 月 · 期末 {{ item.residualPercent }}%</small>
                  </td>
                  <td data-label="市场参考">
                    <template v-if="item.marketReference">
                      <strong class="number">{{ money(item.marketReference.amount) }}</strong>
                      <small>{{ HARDWARE_REFERENCE_KINDS[item.marketReference.kind] }} · {{ item.marketReference.observedOn }}</small>
                      <small v-if="item.marketReference.stale" class="stale">超过 90 天</small>
                      <small v-if="item.marketReference.sourceUrl"><a :href="item.marketReference.sourceUrl" target="_blank" rel="noopener noreferrer">{{ item.marketReference.source }}</a></small>
                      <small v-else>{{ item.marketReference.source }}</small>
                    </template>
                    <small v-else>暂无参考</small>
                  </td>
                  <td class="edit-unit"><n-button text type="primary" :aria-label="'编辑 ' + item.assetNumber" @click="activeUnit = item">编辑</n-button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <n-empty v-else-if="!loading && !error" class="inventory-empty"
            :description="searchValue || selectedType ? '当前筛选下没有硬件记录' : '还没有硬件记录'">
            <template #extra>
              <n-button v-if="searchValue || selectedType" secondary @click="resetFilters">清除筛选</n-button>
              <n-button v-else secondary @click="entryMode = 'batch'">录入采购批次</n-button>
            </template>
          </n-empty>
        </n-spin>
        <div v-if="result?.rows.length" class="inventory-footer">
          <span>估值日期 {{ result.asOf }}</span>
          <n-pagination v-if="pageCount > 1" :page="page" :page-count="pageCount" :page-slot="5" @update:page="changePage" />
        </div>
      </section>
    </div>

    <v2-hardware-partners-dialog v-if="partnersOpen" :partners="partners" :loading="partnersLoading"
      @close="partnersOpen = false" @saved="partnerSaved" />
    <v2-hardware-purchase-dialog v-if="entryMode" :batch="entryMode === 'batch'" :initial-type="selectedType" :partners="partners" :today="today"
      @close="entryMode = null" @saved="purchaseSaved" />
    <v2-hardware-unit-dialog v-if="activeUnit" :unit="activeUnit" :partners="partners" :today="today" @close="activeUnit = null" @saved="unitSaved" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useMessage } from 'naive-ui';
import {
  HARDWARE_REFERENCE_KINDS, HARDWARE_TYPES, HARDWARE_TYPE_KEYS, type HardwareLibraryResult, type HardwarePartner, type HardwareType, type HardwareUnitView
} from '@bluecat/shared';
import V2HardwarePartnersDialog from './V2HardwarePartnersDialog.vue';
import { getHardwareLibrary, getHardwarePartners } from '@/api/v2-hardware-library';
import V2HardwarePurchaseDialog from './V2HardwarePurchaseDialog.vue';
import V2HardwareUnitDialog from './V2HardwareUnitDialog.vue';

const result = ref<HardwareLibraryResult>();
const selectedType = ref<HardwareType>();
const searchInput = ref('');
const searchValue = ref('');
const page = ref(1);
const loading = ref(true);
const error = ref('');
const entryMode = ref<'single' | 'batch' | null>(null);
const activeUnit = ref<HardwareUnitView | null>(null);
const messages = useMessage();
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const money = (value: number) => currency.format(value);
const today = computed(() => result.value?.asOf ?? new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date()));
const pageCount = computed(() => result.value ? Math.ceil(result.value.total / result.value.pageSize) : 0);
const categories = computed(() => {
  const groups = result.value?.categories;
  const counts = new Map(groups?.map(({ type, count }) => [type, count]));
  return [
    { key: undefined, label: '全部', count: groups?.reduce((sum, group) => sum + group.count, 0) },
    ...HARDWARE_TYPE_KEYS.map((key) => ({ key, label: HARDWARE_TYPES[key], count: groups ? counts.get(key) ?? 0 : undefined }))
  ];
});
let requestVersion = 0;

async function load() {
  const version = ++requestVersion;
  loading.value = true;
  error.value = '';
  try {
    const response = await getHardwareLibrary({ page: page.value, type: selectedType.value, search: searchValue.value });
    if (version === requestVersion) result.value = response;
  } catch (caught) {
    if (version !== requestVersion) return;
    result.value = undefined;
    error.value = caught instanceof Error ? caught.message : '硬件库暂时无法加载';
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}

function changePage(value: number) {
  page.value = value;
  void load();
}

function selectType(value?: HardwareType) {
  selectedType.value = value;
  changePage(1);
}

function search() {
  searchValue.value = searchInput.value.trim();
  changePage(1);
}

function clearSearch() {
  searchInput.value = '';
  search();
}

function resetFilters() {
  selectedType.value = undefined;
  clearSearch();
}

function purchaseSaved(saved: { batchNumber: string; unitCount: number; replayed: boolean; assetCodes?: string[] }) {
  entryMode.value = null;
  const firstCode = saved.assetCodes?.[0];
  const info = saved.unitCount === 1 && firstCode ? `资产编码 ${firstCode}` : `批次 ${saved.batchNumber}`;
  messages.success(saved.replayed ? `${info} 已登记` : `已登记 ${saved.unitCount} 件硬件 · ${info}`);
  selectedType.value = undefined;
  searchInput.value = saved.batchNumber;
  search();
}

function unitSaved(updated: HardwareUnitView) {
  activeUnit.value = null;
  messages.success('硬件记录已更新');
  if (result.value) result.value.rows = result.value.rows.map((item) => item.id === updated.id ? updated : item);
  if (searchValue.value) void load();
}

const partners = ref<HardwarePartner[]>([]);
const partnersOpen = ref(false);
const partnersLoading = ref(false);

async function loadPartners() {
  if (partnersLoading.value) return;
  partnersLoading.value = true;
  try {
    partners.value = await getHardwarePartners();
  } catch (caught) {
    messages.error(caught instanceof Error ? caught.message : '加载厂商与供应商失败');
  } finally {
    partnersLoading.value = false;
  }
}

function openPartners() {
  partnersOpen.value = true;
  void loadPartners();
}

function partnerSaved(saved: HardwarePartner) {
  partners.value = [...partners.value.filter((partner) => partner.id !== saved.id), saved]
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh-CN'));
  void load();
}

onMounted(() => {
  void load();
  void loadPartners();
});
</script>

<style scoped>
.hardware-page { display: grid; gap: 18px; color: #183149; min-width: 0; }
.hardware-header, .header-actions, .inventory-toolbar, .inventory-search, .inventory-heading, .inventory-footer {
  display: flex; align-items: center; gap: 10px;
}
.hardware-header, .inventory-toolbar, .inventory-footer { justify-content: space-between; flex-wrap: wrap; }
h1 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: -.02em; }
h2 { margin: 0; font-size: 16px; font-weight: 650; }
.library-grid { display: grid; grid-template-columns: 168px minmax(0, 1fr); align-items: start; gap: 14px; }
.types, .inventory { background: #fff; border: 1px solid #dbe5ef; border-radius: 10px; min-width: 0; }
.types { padding: 9px; display: grid; gap: 2px; }
.types h2 { margin: 5px 8px 7px; font-size: 13px; color: #5a7188; }
.types button { display: flex; justify-content: space-between; align-items: center; gap: 10px; border-radius: 6px; padding: 8px; text-align: left; color: #324e68; min-height: 34px; }
.types button:hover { background: #f2f6fc; }
.types button[aria-pressed="true"] { background: #e6f0fd; color: #155594; font-weight: 650; }
.types button span:last-child { font-variant-numeric: tabular-nums; font-size: 12px; color: #61758b; }
.inventory-toolbar { padding: 14px; }
.inventory-heading span, .inventory-footer { color: #536b82; font-size: 13px; }
.inventory-search { flex: 0 1 330px; }
.inventory-alert { margin: 0 14px 10px; }
.asset-table-wrap { overflow-x: auto; }
.asset-table { width: 100%; border-spacing: 0; line-height: 1.45; font-size: 13px; }
.asset-table th, .asset-table td { padding: 10px 12px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.asset-table thead th { color: #365570; border-block: 1px solid #dce7f1; background: #eef4fa; white-space: nowrap; }
.asset-table tbody th, .asset-table tbody td { border-bottom: 1px solid #e9eff5; }
.asset-table tbody th { min-width: 116px; font-weight: 550; }
.asset-table tbody tr:hover { background: #fbfdff; }
.asset-table small { display: block; margin-top: 3px; font-size: 12px; color: #526a80; font-weight: 400; }
.asset-table a { color: #155a9d; text-decoration: underline; text-underline-offset: 2px; }
.asset-table .stale { color: #805411; }
.number { font-variant-numeric: tabular-nums; }
.inventory-footer { padding: 11px 14px; }
.inventory-empty { padding: 48px 12px; }
@media (max-width: 820px) {
  .library-grid { grid-template-columns: minmax(0, 1fr); }
  .types { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
  .types button { gap: 6px; }
}
@media (max-width: 600px) {
  .asset-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .asset-table tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid #dce7f1; padding: 4px; }
  .asset-table tbody tr > * { display: block; padding: 6px 8px; border: 0; }
  .asset-table tbody th, .asset-table .edit-unit { grid-column: 1 / -1; }
  .asset-table td[data-label]::before { content: attr(data-label); display: block; color: #536b82; font-size: 12px; }
  .inventory-search { flex-basis: 100%; }
}
</style>
