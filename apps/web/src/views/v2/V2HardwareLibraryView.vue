<template>
  <div class="hardware-page">
    <header class="hardware-header">
      <h1>硬件基础配置库</h1>
      <div class="header-actions">
        <n-button secondary @click="openPartners">厂商与供应商</n-button>
        <n-button secondary @click="marketOpen = false; entryMode = 'single'">单条录入</n-button>
        <n-button type="primary" @click="marketOpen = false; entryMode = 'batch'"><template #icon><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg></template>批次录入</n-button>
      </div>
    </header>

    <v2-hardware-sync @changed="refreshPrices" @compare="compare" />
    <v2-hardware-market v-if="marketOpen" :revision="revision" @close="marketOpen = false" @compare="compare" @edit="pricingGroup = $event" />
    <div v-else class="library-grid">
      <nav class="types" aria-label="硬件类型">
        <h2>硬件分类</h2>
        <button v-for="category in categories" :key="category.key" type="button" :aria-pressed="selectedType === category.key"
          @click="selectType(category.key)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[category.key ?? 'ALL']" /></svg>
          {{ category.label }}<span>{{ category.count?.toLocaleString('zh-CN') ?? '—' }}</span>
        </button>
      </nav>

      <section class="inventory" aria-label="硬件台账" :aria-busy="loading">
        <div class="inventory-toolbar">
          <div class="switch" role="group" aria-label="展示内容">
            <button type="button" :aria-pressed="!valuation" @click="valuation = false">资产台账</button>
            <button type="button" :aria-pressed="valuation" @click="valuation = true">估值对比</button>
            <button type="button" @click="marketOpen = true">市场行情</button>
          </div>
          <form class="inventory-search" @submit.prevent="search">
            <n-input v-model:value="searchInput" clearable placeholder="型号、编码、序列号、批次、位置、厂商或供应商" :maxlength="120"
              :input-props="{ 'aria-label': '搜索硬件或厂商、供应商' }" @clear="clearSearch">
              <template #prefix><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg></template>
            </n-input>
            <n-button attr-type="submit" secondary>搜索</n-button>
          </form>
        </div>
        <div class="scope">
          <h2>{{ selectedType ? HARDWARE_TYPES[selectedType] : '全部硬件' }}</h2>
          <span v-if="searchValue" class="keyword">{{ searchValue }}</span>
          <span v-if="result">{{ result.total.toLocaleString('zh-CN') }} 件</span>
          <n-button v-if="selectedType || searchValue" text type="primary" size="small" @click="resetFilters">清除筛选</n-button>
          <span v-if="valuation && result" class="as-of">估值日期 {{ result.asOf }}</span>
        </div>
        <n-alert v-if="error" type="error" :bordered="false" class="inventory-alert">
          {{ error }} <n-button text type="primary" @click="load">重试</n-button>
        </n-alert>
        <n-spin :show="loading">
          <div v-if="result?.rows.length" ref="list" class="asset-table-wrap">
            <table class="asset-table">
              <thead>
                <tr><th scope="col">型号 / 规格</th><th scope="col">资产编码 / 盘点位置</th>
                  <template v-if="valuation"><th scope="col" class="number">采购价 / 估算原值</th><th scope="col" class="number">折旧估值</th><th scope="col" class="number">市场参考</th></template>
                  <template v-else><th scope="col">厂商 / 供应商</th><th scope="col">采购批次 / 日期</th><th scope="col" class="number">采购价 / 估算原值</th></template>
                  <th scope="col" class="edit-unit">操作</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in result.rows" :key="item.id">
                  <th scope="row">
                    <strong>{{ [item.brand, item.model].filter(Boolean).join(' ') }}</strong>
                    <small v-if="valuation && item.pricingModel">匹配 {{ item.pricingModel }}</small>
                    <small>{{ HARDWARE_TYPES[item.type] }}<template v-if="item.specification"> · {{ item.specification }}</template></small>
                  </th>
                  <td data-label="资产编码 / 盘点位置">
                    <span class="code">{{ item.assetNumber }}</span>
                    <small v-if="item.inventoryLocation">{{ item.inventoryLocation }}</small>
                    <small v-if="item.serialNumber">SN {{ item.serialNumber }}</small>
                  </td>
                  <template v-if="!valuation">
                    <td data-label="厂商 / 供应商">
                      {{ item.manufacturerName || '—' }}
                      <small v-if="item.supplierName">供货 · {{ item.supplierName }}</small>
                    </td>
                    <td data-label="采购批次 / 日期">
                      <button type="button" class="batch" :title="'搜索批次 ' + item.batchNumber" @click="findBatch(item.batchNumber)">{{ item.batchNumber }}</button>
                      <small>{{ item.purchasedOn || '日期未登记' }}</small>
                    </td>
                  </template>
                  <td data-label="采购价 / 估算原值" class="number">
                    <strong v-if="item.unitPrice !== null">{{ money(item.unitPrice) }}</strong>
                    <template v-else-if="item.estimatedOriginal != null">
                      <strong>{{ money(item.estimatedOriginal) }}</strong><small>估算原值</small>
                      <n-button v-if="valuation" text size="small" @click="accept(item,true)">撤销采纳</n-button>
                    </template>
                    <span v-else class="missing">待补</span>
                    <template v-if="valuation && item.unitPrice == null && item.weeklyMarket?.retail != null">
                      <small>全新参考 {{ money(item.weeklyMarket.retail) }}</small>
                      <small v-for="p in item.weeklyMarket.points.filter(p=>p.kind==='NEW' && Date.parse(today)-Date.parse(p.observedOn)<=90*86400000)" :key="p.source">
                        <a :href="p.url" target="_blank" rel="noopener noreferrer">{{ p.source }}</a> · {{ p.observedOn }}
                      </small>
                      <n-button v-if="item.estimatedOriginal !== item.weeklyMarket.retail" text type="primary" size="small"
                        :loading="adopting===item.id" @click="accept(item)">采纳为估算原值</n-button>
                    </template>
                  </td>
                  <template v-if="valuation">
                    <td data-label="折旧估值" class="number">
                      <strong v-if="item.residualEstimate !== null">{{ money(item.residualEstimate) }}</strong>
                      <span v-else class="missing">缺采购资料</span>
                      <small>{{ item.usefulLifeMonths }} 月 · 期末 {{ item.residualPercent }}%</small>
                    </td>
                    <td data-label="市场参考" class="number">
                      <template v-if="item.marketReference">
                        <strong>{{ money(item.marketReference.amount) }}</strong>
                        <small>{{ HARDWARE_REFERENCE_KINDS[item.marketReference.kind] }} · {{ item.marketReference.observedOn }}</small>
                        <small v-if="item.marketReference.stale" class="missing">超过 90 天</small>
                        <small v-if="item.marketReference.sourceUrl"><a :href="item.marketReference.sourceUrl" target="_blank" rel="noopener noreferrer">{{ item.marketReference.source }}</a></small>
                        <small v-else>{{ item.marketReference.source }}</small>
                      </template>
                      <template v-if="item.weeklyMarket?.reference != null">
                        <strong>{{ money(item.weeklyMarket.reference) }}</strong><small>周行情参考</small>
                      </template>
                      <template v-if="item.weeklyMarket">
                        <small v-for="p in item.weeklyMarket.points.filter(p=>p.kind!=='NEW' && p.kind!=='BUYBACK' && Date.parse(today)-Date.parse(p.observedOn)<=90*86400000)" :key="p.source">
                          <a :href="p.url" target="_blank" rel="noopener noreferrer">{{ p.source }}</a> · {{ p.observedOn }}
                        </small>
                      </template>
                      <small v-if="item.weeklyMarket?.buyback != null">回收 {{ money(item.weeklyMarket.buyback) }}</small>
                      <small v-if="item.weeklyMarket?.missing" class="missing">{{ item.weeklyMarket.missing }}</small>
                      <small v-else-if="!item.marketReference && item.weeklyMarket?.reference == null && item.weeklyMarket?.buyback == null">暂无有效报价</small>
                      <n-button v-if="item.weeklyMarket && (item.weeklyMarket.missing || item.pricingModel || item.weeklyMarket.reference == null)"
                        text type="primary" size="small" @click="pricingGroup={id:item.id,type:item.type,model:item.weeklyMarket.model}">维护型号</n-button>
                    </td>
                  </template>
                  <td class="edit-unit"><n-button text type="primary" :aria-label="'编辑 ' + item.assetNumber" @click="activeUnit = item">编辑</n-button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <n-empty v-else-if="!loading && !error" class="inventory-empty"
            :description="searchValue || selectedType ? '当前筛选下没有硬件记录' : '还没有硬件记录'">
            <template #extra>
              <n-button v-if="searchValue || selectedType" secondary @click="resetFilters">清除筛选</n-button>
              <n-button v-else secondary @click="marketOpen = false; entryMode = 'batch'">录入采购批次</n-button>
            </template>
          </n-empty>
        </n-spin>
        <div v-if="result?.rows.length" class="inventory-footer">
          <span>第 {{ (page - 1) * result.pageSize + 1 }} – {{ (page - 1) * result.pageSize + result.rows.length }} 件，共 {{ result.total.toLocaleString('zh-CN') }} 件</span>
          <n-pagination v-if="pageCount > 1" :page="page" :page-count="pageCount" :page-slot="5" @update:page="changePage" />
        </div>
      </section>
    </div>

    <v2-pricing-edit v-if="pricingGroup" :group="pricingGroup" @close="pricingGroup=null" @saved="pricingSaved" />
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
import V2HardwareSync from './V2HardwareSync.vue';
import V2PricingEdit from './V2PricingEdit.vue';
import V2HardwareMarket from './V2HardwareMarket.vue';
import V2HardwarePartnersDialog from './V2HardwarePartnersDialog.vue';
import { adoptRetail, getHardwareLibrary, getHardwarePartners } from '@/api/v2-hardware-library';
import V2HardwarePurchaseDialog from './V2HardwarePurchaseDialog.vue';
import V2HardwareUnitDialog from './V2HardwareUnitDialog.vue';

const icons: Record<HardwareType | 'ALL', string> = {
  ALL: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  MONITOR: 'M2 4h20v13H2zM12 17v4M7 21h10',
  CPU: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  GPU: 'M2 5v15M2 7h20v11H2M6 18v2h8v-2M12 12.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M16 11h3m-3 3h3',
  MEMORY: 'M2 6h20v12H2zM2 15h20M6 10v2m4-2v2m4-2v2m4-2v2',
  MOTHERBOARD: 'M3 3h18v18H3zM6 6h7v7H6zM17 6v7M6 17h8',
  POWER_SUPPLY: 'M9 3v5m6-5v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
  COOLER: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 12Q7 8 12 3M12 12Q16 7 21 12M12 12Q17 16 12 21M12 12Q8 17 3 12',
  CLOUD_PC: 'M7 18a5 5 0 1 1 0-10 6 6 0 0 1 11 2 4 4 0 0 1 0 8z',
  MONITOR_ARM: 'M3 21h10M8 21v-5l8-6-5-6M8 6l6-4',
  STORAGE: 'M2 13l4-9h12l4 9v7H2zM2 13h20M6 16h1m3 0h1',
  CASE: 'M5 2h14v20H5zM9 6h6m-6 4h6m-6 8h1',
  KEYBOARD: 'M2 5h20v14H2zM6 9h.5m3 0h.5m3 0h.5m3 0h.5M8 15h8',
  MOUSE: 'M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0zM12 6v4',
  HEADSET: 'M3 16v-4a9 9 0 0 1 18 0v4M3 13h5v8H3zM16 13h5v8h-5z',
  MOUSE_PAD: 'M2 4h20v16H2zM14 16h4',
  CHAIR: 'M6 13V4h12v9M4 13h16v4H4zM12 17v4m-5 0h10',
  OTHER: 'M5 12h1m5 0h1m5 0h1'
};
const valuation = ref(false);
const marketOpen = ref(false);
const revision = ref(0);
const pricingGroup = ref<{type:HardwareType; model:string;id?:string}|null>(null);
const adopting = ref('');
function refreshPrices() {
  revision.value++;
  void load();
}
function compare(type?: HardwareType,model?:string) {
  marketOpen.value=false;
  valuation.value=true;
  if(type && model){
    selectedType.value=type;
    searchInput.value=model.slice(0,120);
    search();
  } else void load();
}
function pricingSaved() {
  pricingGroup.value=null;
  messages.success('已更新报价型号');
  refreshPrices();
}
async function accept(item:HardwareUnitView,undo=false){
  if(adopting.value || !item.weeklyMarket || (!undo && item.weeklyMarket.retail==null)) return;
  adopting.value=item.id;
  try{
    await adoptRetail(item.id,undo?undefined:{amount:item.weeklyMarket.retail!,model:item.weeklyMarket.model});
    messages.success(undo?'已撤销估算原值':'已采纳为估算原值，实际采购记录未变');
    await load();
  }catch(e){messages.error(e instanceof Error?e.message:'采纳失败');}
  finally{adopting.value='';}
}
const list = ref<HTMLElement>();
function findBatch(batch: string) {
  selectedType.value = undefined;
  searchInput.value = batch;
  search();
}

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
  list.value?.scrollTo(0, 0);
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
  if (result.value) result.value.rows = result.value.rows.map((item) => item.id === updated.id ? { ...item, ...updated } : item);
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
.hardware-page { display:grid; grid-template-columns:minmax(0,1fr); gap:18px; color:#203750; container-type:inline-size; }
.hardware-header,.header-actions,.inventory-toolbar,.inventory-search,.scope,.inventory-footer,.switch,.types button {
  display:flex; align-items:center; gap:10px;
}
.hardware-header,.inventory-toolbar,.inventory-footer { justify-content:space-between; flex-wrap:wrap; }
.header-actions,.scope { flex-wrap:wrap; }
h1,h2 { margin:0; font-weight:650; }
h1 { font-size:24px; }
h2 { font-size:16px; }
svg { width:17px; height:17px; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linejoin:round; stroke-linecap:round; flex:none; }
button { cursor:pointer; }
.library-grid { display:grid; grid-template-columns:180px minmax(0,1fr); background:white; border:1px solid #dce5ef; border-radius:14px; overflow:hidden; }
.types { padding:10px; background:#fbfcfe; border-right:1px solid #e3eaf3; max-height:max(540px,calc(100dvh - 180px)); overflow:auto; }
.types h2 { color:#64768e; font-size:13px; margin:10px 12px 14px; }
.types button { width:100%; padding:0 11px; min-height:36px; margin-bottom:2px; font-size:14px; color:#405570; border-radius:7px; }
.types button span { margin-left:auto; font-size:12px; font-variant-numeric:tabular-nums; }
.types svg,.types button span { color:#6b8098; }
.types button:hover,.asset-table tbody tr:hover { background:#f4f8fe; }
.types button[aria-pressed=true] { color:#215bc3; background:#e5efff; font-weight:650; }
.types button[aria-pressed=true] :is(span,svg) { color:inherit; }
.inventory { min-width:0; }
.inventory-toolbar { padding:18px 20px 0; }
.switch { flex-wrap:wrap; background:#f0f4f9; border-radius:9px; padding:3px; gap:2px; color:#536881; }
.switch button { padding:7px 16px; border-radius:7px; font-size:14px; }
.switch button[aria-pressed=true] { background:white; color:#235dc6; box-shadow:0 1px 4px #213d6626; font-weight:650; }
.inventory-search { flex:1 1 320px; max-width:460px; min-width:0; }
.inventory-search svg { color:#7387a1; margin-right:4px; }
.scope,.inventory-footer { padding:14px 20px; font-size:13px; color:#60758e; }
.scope h2 { color:#1f374f; }
.keyword { overflow-wrap:anywhere; color:#255da4; }
.as-of { margin-left:auto; }
.inventory-alert { margin:12px; }
.asset-table-wrap { overflow:auto; max-height:max(365px,calc(100dvh - 364px)); }
.asset-table { width:100%; border-spacing:0; line-height:1.5; font-size:13px; table-layout:fixed; }
.asset-table th,.asset-table td { text-align:left; padding:12px 10px; vertical-align:middle; overflow-wrap:anywhere; }
.asset-table thead th { position:sticky; top:0; z-index:1; background:#f3f6fa; color:#536881; font-weight:550; padding-block:10px; }
.asset-table thead tr > :first-child { width:23%; padding-left:20px; }
.asset-table thead tr > :nth-child(2) { width:21%; }
.asset-table tr > .edit-unit { width:64px; text-align:center; }
.asset-table tbody th { padding-left:20px; }
.asset-table tbody th,.asset-table tbody td { border-bottom:1px solid #e9eff5; font-weight:400; }
.asset-table strong { font-size:14px; font-weight:620; color:#172e47; }
.asset-table small { display:block; margin-top:3px; font-size:12px; color:#667991; }
.asset-table a,.batch { color:#245ea9; text-align:left; overflow-wrap:anywhere; }
.batch:hover { text-decoration:underline; }
.asset-table .missing { color:#905809; font-size:12px; }
.asset-table .number { text-align:right; font-variant-numeric:tabular-nums; }
.code,.batch { font-variant-numeric:tabular-nums; }
.inventory-footer { border-top:1px solid #e2eaf4; }
.inventory-empty { padding:48px 12px; }
@container (max-width:1050px) {
  .library-grid { grid-template-columns:minmax(0,1fr); }
  .types { display:flex; gap:4px; border:0; border-bottom:1px solid #e3eaf3; }
  .types h2 { display:none; }
  .types button { flex:none; width:auto; margin:0; gap:6px; }
  .asset-table-wrap { max-height:max(360px,calc(100dvh - 425px)); }
}
@container (max-width:760px) {
  .asset-table-wrap { max-height:none; }
  .asset-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .asset-table tbody tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); border-top:1px solid #dce7f1; padding:10px; }
  .asset-table tbody tr > * { display:block; width:auto; padding:6px 8px; border:0; text-align:left; }
  .asset-table tbody th { grid-column:1 / -1; grid-row:1; padding:6px 54px 6px 8px; }
  .asset-table tbody .edit-unit { grid-column:2; grid-row:1; justify-self:end; }
  .asset-table td[data-label]::before { content:attr(data-label); display:block; color:#657c95; font-size:12px; margin-bottom:3px; }
  .inventory-search { max-width:none; flex-basis:100%; }
  .inventory-toolbar,.scope,.inventory-footer { padding-inline:14px; }
  .header-actions { gap:6px; }
  .header-actions :deep(.n-button) { padding-inline:10px; }
}
</style>
