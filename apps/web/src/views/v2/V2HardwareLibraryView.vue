<template>
  <main class="library">
    <header>
      <h1>硬件基础配置库</h1>
      <div class="actions">
        <n-button v-if="!catalogMode && models.length" @click="purchase = 'one'">单条录入</n-button>
        <n-button v-if="!catalogMode && models.length" type="primary" @click="purchase = 'many'">批次录入</n-button>
        <n-button v-else type="primary" @click="edit()">＋ 新增基础数据</n-button>
      </div>
    </header>
    <section class="surface">
      <div class="toolbar">
        <div class="tabs">
          <button
            v-for="(name, i) in ['资产台账', '硬件基础数据']"
            :key="name"
            :aria-pressed="catalogMode === !!i"
            @click="changeTab(!!i)"
          >
            {{ name }}
          </button>
        </div>
        <form class="search" @submit.prevent="apply">
          <n-input
            v-model:value="keyword"
            clearable
            :maxlength="120"
            :placeholder="catalogMode ? '品牌、型号、补充说明' : '型号、资产编码、批次、序列号、位置'"
            @clear="reset"
          /><n-button attr-type="submit">搜索</n-button>
        </form>
      </div>
      <div class="filters">
        <n-select
          v-model:value="category"
          clearable
          filterable
          placeholder="全部分类"
          :options="categoryOptions"
          style="width: 160px"
          @update:value="resetPage"
        />
        <n-checkbox v-if="!catalogMode" v-model:checked="pending" @update:checked="resetPage">仅待绑定</n-checkbox>
        <span>{{ rows.length }} 组 · {{ quantity.toLocaleString() }} 件</span>
        <n-button v-if="keyword || category || pending || search" text type="primary" @click="reset">重置</n-button>
        <n-button
          v-if="!catalogMode && !loading && !failure && rows.length && sameType"
          secondary
          type="primary"
          :disabled="keyword.trim() !== search"
          @click="bindAll"
          >跨页绑定全部（{{ quantity }} 件）</n-button
        >
        <small v-else-if="!catalogMode && !loading && rows.length && !sameType">选择一个分类后可跨页绑定全部</small>
        <n-button v-if="!catalogMode && models.length" secondary @click="edit()">新增基础数据</n-button>
      </div>
      <n-alert v-if="failure" type="error">{{ failure }} <n-button text @click="refresh">重试</n-button></n-alert>
      <p v-else-if="loading" class="empty">正在读取硬件数据…</p>
      <p v-else-if="!rows.length" class="empty">
        {{
          search || category || pending
            ? '没有符合条件的数据'
            : catalogMode
              ? '暂无基础数据，请先新增品牌和型号'
              : '暂无资产，请先维护硬件基础数据再录入'
        }}
      </p>
      <template v-else>
        <div class="grid headings">
          <span>分类 / 品牌与型号</span><span>资产数量</span><span>预估采购单价</span><span>折旧估值 / 件</span
          ><span>估值合计</span><span>操作</span>
        </div>
        <article v-for="r in visible" :key="r.id">
          <div class="grid line" :class="{ active: expanded === r.id }">
            <div class="title">
              <span class="badge">{{ r.category }}</span>
              <div>
                <button v-if="!catalogMode" class="model" :aria-expanded="expanded === r.id" @click="expand(r)">
                  {{ expanded === r.id ? '▾' : '▸' }} {{ r.brand }} {{ r.model }}
                </button>
                <strong v-else>{{ r.brand }} {{ r.model }}</strong
                ><small v-if="r.specification">{{ r.specification }}</small>
                <small v-if="!r.item" class="pending">待绑定基础数据</small>
              </div>
            </div>
            <span data-label="资产数量">{{ r.count }} 件</span
            ><span data-label="预估采购单价">{{ money(r.item?.estimatedPrice) }}</span>
            <span data-label="折旧估值 / 件">{{ money(r.item?.valuation) }}</span>
            <strong data-label="估值合计">{{
              money(r.item?.valuation == null ? null : (Math.round(r.item.valuation * 100) * r.count) / 100)
            }}</strong>
            <div class="actions">
              <n-button v-if="r.item" text type="primary" @click="edit(r.item)">{{
                catalogMode ? '编辑' : '维护估值'
              }}</n-button>
              <n-button v-if="!catalogMode" text type="primary" @click="startBind(r)">{{
                r.item ? '换绑' : '整组绑定'
              }}</n-button>
              <n-button v-if="!r.item" text @click="edit(undefined, r)">建档并绑定</n-button>
            </div>
          </div>
          <div v-if="expanded === r.id" class="details">
            <div class="actions">
              <n-checkbox
                :checked="!!units.length && units.every((u) => selected.includes(u.id))"
                @update:checked="toggle"
                >本页全选</n-checkbox
              >
              <n-button secondary size="small" :disabled="!selected.length" @click="startBind(r, true)"
                >批量绑定 ({{ selected.length }})</n-button
              >
              <n-button v-if="r.count > 25" size="small" type="primary" secondary @click="startBind(r)"
                >绑定本组全部 {{ r.count }} 件（跨页）</n-button
              >
              <n-pagination
                v-if="r.count > 25"
                :page="detailPage"
                :page-count="Math.ceil(r.count / 25)"
                simple
                @update:page="loadUnits"
              />
            </div>
            <p v-if="busy">正在读取明细…</p>
            <div v-for="u in units" :key="u.id" class="unit">
              <n-checkbox :checked="selected.includes(u.id)" @update:checked="check(u.id, $event)">{{
                u.assetNumber
              }}</n-checkbox>
              <div>
                {{ u.inventoryLocation || '未登记位置' }}<small>批次 {{ u.batchNumber }}</small>
              </div>
              <div>
                {{ u.purchasedOn || '日期未知' }}<small>实购 {{ money(u.unitPrice) }}</small>
              </div>
              <div>
                {{ u.serialNumber || '未填序列号' }}<small>{{ u.notes }}</small>
              </div>
              <n-button text type="primary" @click="editUnit(u)">编辑</n-button>
            </div>
          </div>
        </article>
        <footer>
          <span>「—」表示尚未维护，金额单位为元</span
          ><n-pagination
            v-if="rows.length > 20"
            v-model:page="page"
            :page-count="Math.ceil(rows.length / 20)"
            simple
            @update:page="collapse"
          />
        </footer>
      </template>
    </section>
    <V2HardwarePurchaseDialog
      v-if="purchase"
      :today="today"
      :models="models"
      :batch="purchase === 'many'"
      @close="purchase = null"
      @saved="purchased"
    />
    <n-modal
      :show="!!dialog"
      preset="card"
      :title="heading"
      style="--bc-modal-width: 560px"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      @update:show="close"
    >
      <form id="entry" @submit.prevent="submit">
        <template v-if="dialog === 'catalog'">
          <label
            >硬件分类 *<n-select
              v-model:value="draft.category"
              filterable
              tag
              :options="categoryOptions"
              placeholder="选择或输入新分类后按回车"
              @update:value="setType"
          /></label>
          <label v-if="draft.category && !categories.some((c) => c.name === draft.category)"
            >对应机位类型<n-select v-model:value="draft.type" :options="types"
          /></label>
          <label>厂商品牌 *<n-input v-model:value="draft.brand" :maxlength="80" placeholder="填写品牌" /></label>
          <label>具体型号 *<n-input v-model:value="draft.model" :maxlength="120" placeholder="填写完整型号" /></label>
          <label
            >补充说明<n-input v-model:value="draft.specification" :maxlength="200" placeholder="规格、容量、版本等"
          /></label>
          <label
            >预估采购单价（元）<n-input-number
              v-model:value="draft.estimatedPrice"
              :min="0"
              :precision="2"
              :show-button="false"
              placeholder="未填写"
          /></label>
          <label
            >折旧估值（元 / 件）<n-input-number
              v-model:value="draft.valuation"
              :min="0"
              :precision="2"
              :show-button="false"
              placeholder="未填写"
          /></label>
          <small v-if="editing">修改将同步至该型号下的 {{ editing.count }} 件资产，保留实际采购价。</small>
        </template>
        <template v-if="dialog === 'bind' || dialog === 'unit'">
          <label
            >硬件基础数据<n-select
              v-model:value="target"
              filterable
              :options="options"
              placeholder="搜索同类型品牌、型号或说明"
          /></label>
          <small v-if="chosen"
            >{{ chosen.category }} · 预估采购 {{ money(chosen.estimatedPrice) }} · 折旧估值
            {{ money(chosen.valuation) }} / 件</small
          >
          <small v-if="!options.length">暂无同类型基础数据，请先新增。</small>
        </template>
        <template v-if="dialog === 'unit'"
          ><label>序列号<n-input v-model:value="serial" :maxlength="120" /></label
          ><label>备注<n-input v-model:value="notes" :maxlength="400" /></label
        ></template>
        <n-alert v-if="allGroups.length" type="warning" :bordered="false">
          {{ category || '当前筛选' }}{{ search ? ' · 搜索「' + search + '」' : ''
          }}{{ pending ? ' · 仅待绑定' : '' }} 共 {{ allGroups.length }} 组、{{
            scope?.count
          }}
          件（包含所有页），将统一绑定到同一个型号。
          <strong v-if="alreadyBound">其中 {{ alreadyBound }} 件已有绑定，将按本次选择更新。</strong>
        </n-alert>
        <p v-else-if="scope">
          将绑定「{{ scope.model }}」{{ ids.length ? '已勾选的' : '全部匹配的（含所有页）' }}
          {{ ids.length || scope.count }} 件资产，保留资产编码和机位。
        </p>
        <n-alert v-if="error" type="error">{{ error }}</n-alert>
      </form>
      <template #footer
        ><div class="actions">
          <n-button :disabled="saving" @click="close">取消</n-button
          ><n-button type="primary" attr-type="submit" form="entry" :loading="saving">{{
            scope ? '确认绑定' : '保存'
          }}</n-button>
        </div></template
      >
    </n-modal>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NInputNumber, useMessage } from 'naive-ui';
import { NSelect } from '@/components/Select';
import {
  HARDWARE_TYPES,
  HARDWARE_TYPE_KEYS,
  type CatalogItem,
  type CatalogInput,
  type HardwareCategory,
  type HardwareGroup,
  type HardwareUnitView
} from '@bluecat/shared';
import {
  getHardwareLibrary,
  getCatalog,
  getGroups,
  saveCatalog,
  bindUnits,
  updateHardwareUnit,
  catalogOptions
} from '@/api/v2-hardware-library';
import V2HardwarePurchaseDialog from './V2HardwarePurchaseDialog.vue';

type Row = HardwareGroup & { category: string; item?: CatalogItem };
const message = useMessage(),
  today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
const money = (v?: number | null) =>
  v == null ? '—' : '¥' + v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const purchase = ref<'one' | 'many' | null>(null),
  catalogMode = ref(false),
  models = ref<CatalogItem[]>([]),
  categories = ref<HardwareCategory[]>([]),
  groups = ref<HardwareGroup[]>([]);
const types = HARDWARE_TYPE_KEYS.map((value) => ({ value, label: HARDWARE_TYPES[value] }));
const categoryOptions = computed(() => categories.value.map((c) => ({ label: c.name, value: c.name })));
const keyword = ref(''),
  search = ref(''),
  category = ref<string | null>(null),
  pending = ref(false),
  page = ref(1),
  loading = ref(false),
  failure = ref('');
const rows = computed<Row[]>(() => {
  const index = new Map(models.value.map((m) => [m.id, m]));
  const list: Row[] = catalogMode.value
    ? models.value
        .filter((m) =>
          search.value
            .toLowerCase()
            .split(/\s+/)
            .every((t) => [m.category, m.brand, m.model, m.specification].join(' ').toLowerCase().includes(t))
        )
        .map((item) => ({ ...item, item, catalogId: item.id }))
    : groups.value.map((g) => {
        const item = index.get(g.catalogId || '');
        return { ...g, item, category: item?.category ?? HARDWARE_TYPES[g.type] };
      });
  return list.filter((r) => (!category.value || r.category === category.value) && (!pending.value || !r.catalogId));
});
const quantity = computed(() => rows.value.reduce((sum, r) => sum + r.count, 0)),
  visible = computed(() => rows.value.slice((page.value - 1) * 20, page.value * 20));
const sameType = computed(() => rows.value.every((r) => r.type === rows.value[0]?.type));
const allGroups = ref<string[]>([]);
const alreadyBound = computed(() => rows.value.reduce((n, r) => n + (r.catalogId ? r.count : 0), 0));
function bindAll() {
  if (!sameType.value || !rows.value.length) return;
  allGroups.value = rows.value.map((r) => r.id);
  startBind({ ...rows.value[0], count: quantity.value });
}
const expanded = ref(''),
  units = ref<HardwareUnitView[]>([]),
  selected = ref<string[]>([]),
  detailPage = ref(1),
  busy = ref(false);
let seq = 0,
  detailSeq = 0;
function collapse() {
  detailSeq++;
  expanded.value = '';
  units.value = [];
  selected.value = [];
}
function resetPage() {
  page.value = 1;
  collapse();
}
function reset() {
  keyword.value = '';
  category.value = null;
  pending.value = false;
  apply();
}
function changeTab(value: boolean) {
  catalogMode.value = value;
  reset();
}
function apply() {
  search.value = keyword.value.trim();
  resetPage();
  void refresh();
}
async function refresh() {
  const token = ++seq;
  loading.value = true;
  failure.value = '';
  collapse();
  try {
    const [data, list] = await Promise.all([
      getCatalog(),
      catalogMode.value ? Promise.resolve([]) : getGroups(search.value)
    ]);
    if (token !== seq) return;
    models.value = data.models;
    categories.value = data.categories;
    groups.value = list;
    page.value = Math.min(page.value, Math.max(1, Math.ceil(rows.value.length / 20)));
  } catch (e) {
    if (token === seq) failure.value = (e as Error).message || '读取失败';
  } finally {
    if (token === seq) loading.value = false;
  }
}
onMounted(refresh);
function expand(r: Row) {
  const open = expanded.value !== r.id;
  collapse();
  if (open) {
    expanded.value = r.id;
    void loadUnits(1);
  }
}
async function loadUnits(p: number) {
  const token = ++detailSeq;
  busy.value = true;
  units.value = [];
  detailPage.value = p;
  try {
    const result = await getHardwareLibrary({ page: p, group: expanded.value, search: search.value });
    if (token === detailSeq) units.value = result.rows;
  } catch (e) {
    if (token === detailSeq) {
      message.error((e as Error).message);
      collapse();
    }
  } finally {
    if (token === detailSeq) busy.value = false;
  }
}
function check(id: string, on: boolean) {
  const set = new Set(selected.value);
  if (on && set.size >= 1000) {
    message.warning('勾选上限为 1000 件，也可直接整组绑定');
    return;
  }
  if (on) set.add(id);
  else set.delete(id);
  selected.value = [...set];
}
function toggle(on: boolean) {
  units.value.forEach((u) => check(u.id, on));
}
const dialog = ref<'catalog' | 'bind' | 'unit' | null>(null),
  editing = ref<CatalogItem>(),
  scope = ref<Row>(),
  unit = ref<HardwareUnitView>(),
  ids = ref<string[]>([]),
  target = ref<string | null>(null);
const serial = ref(''),
  notes = ref(''),
  error = ref(''),
  saving = ref(false);
const heading = computed(() =>
  dialog.value === 'unit'
    ? '编辑资产 · ' + unit.value?.assetNumber
    : dialog.value === 'bind'
      ? '绑定硬件基础数据'
      : editing.value
        ? '编辑硬件基础数据'
        : '新增硬件基础数据'
);
const options = computed(() =>
  catalogOptions(models.value.filter((m) => m.type === (unit.value?.type ?? scope.value?.type)))
);
const chosen = computed(() => models.value.find((m) => m.id === target.value));
const draft = ref<CatalogInput>({
  category: '',
  type: 'OTHER',
  brand: '',
  model: '',
  specification: '',
  estimatedPrice: null,
  valuation: null
});
function close() {
  if (saving.value) return;
  dialog.value = null;
  scope.value = undefined;
  allGroups.value = [];
  unit.value = undefined;
  editing.value = undefined;
  ids.value = [];
  target.value = null;
  error.value = '';
}
function setType(name: string) {
  draft.value.type =
    categories.value.find((c) => c.name === name)?.type ?? scope.value?.type ?? editing.value?.type ?? 'OTHER';
}
function edit(m?: CatalogItem, r?: Row) {
  editing.value = m;
  scope.value = r;
  draft.value = {
    category: m?.category ?? r?.category ?? category.value ?? '',
    type: m?.type ?? r?.type ?? 'OTHER',
    brand: m?.brand ?? r?.brand ?? '',
    model: m?.model ?? r?.model ?? '',
    specification: m?.specification ?? r?.specification ?? '',
    estimatedPrice: m?.estimatedPrice ?? null,
    valuation: m?.valuation ?? null
  };
  setType(draft.value.category);
  dialog.value = 'catalog';
}
function startBind(r: Row, partial = false) {
  scope.value = r;
  ids.value = partial ? [...selected.value] : [];
  dialog.value = 'bind';
}
function editUnit(u: HardwareUnitView) {
  unit.value = u;
  serial.value = u.serialNumber ?? '';
  notes.value = u.notes ?? '';
  target.value = u.catalogId;
  dialog.value = 'unit';
}
function purchased(rec: { unitCount: number; batchNumber: string }) {
  purchase.value = null;
  message.success('已登记 ' + rec.unitCount + ' 件 · ' + rec.batchNumber);
  reset();
}
async function submit() {
  if (saving.value) return;
  error.value = '';
  saving.value = true;
  try {
    const r = scope.value,
      u = unit.value;
    if (dialog.value === 'catalog') {
      const d = draft.value;
      if (!d.category?.trim() || !d.brand.trim() || !d.model.trim()) throw Error('请填写硬件分类、厂商品牌和具体型号');
      if (r && r.type !== d.type) throw Error('请选择与原资产机位类型相同的分类');
      await saveCatalog(
        { ...d, ...(r ? { scope: { group: r.id, count: r.count, search: search.value } } : {}) },
        editing.value?.id
      );
    } else if (r) {
      if (!target.value) throw Error('请选择硬件基础数据');
      await bindUnits({
        catalogId: target.value,
        count: ids.value.length || r.count,
        ...(allGroups.value.length
          ? { groups: allGroups.value, search: search.value }
          : ids.value.length
            ? { ids: ids.value }
            : { group: r.id, search: search.value })
      });
    }
    if (u) {
      await updateHardwareUnit(u.id, {
        serialNumber: serial.value,
        notes: notes.value,
        ...(target.value ? { catalogId: target.value } : {})
      });
    }
    message.success(r ? '已绑定 ' + (ids.value.length || r.count) + ' 件资产' : '保存成功');
    saving.value = false;
    close();
    await refresh();
  } catch (e) {
    error.value = (e as Error).message || '保存失败';
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
.library {
  color: var(--bc-text);
  display: grid;
  gap: 16px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  font-size: 14px;
}
header,
.toolbar,
.filters,
.actions,
.search,
footer,
.title,
.tabs {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
header,
.toolbar,
footer {
  justify-content: space-between;
}
h1 {
  font-size: 23px;
  margin: 0;
}
.surface {
  background: var(--bc-surface);
  border: 1px solid var(--bc-border);
  border-radius: 16px;
  overflow: hidden;
  container-type: inline-size;
}
.toolbar,
.filters,
footer {
  padding: 16px 20px;
}
.toolbar {
  border-bottom: 1px solid var(--bc-border);
}
.filters,
footer,
small,
.headings,
.empty {
  color: var(--bc-muted);
  font-size: 13px;
}
.filters span {
  margin-right: auto;
}
.search {
  flex: 1;
  min-width: 0;
  max-width: 480px;
  flex-wrap: nowrap;
}
.search .n-input {
  min-width: 0;
}
.tabs {
  gap: 4px;
  background: #f1f5f9;
  border-radius: 12px;
  padding: 4px;
}
button {
  font: inherit;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.tabs button {
  border-radius: 9px;
  padding: 8px 14px;
}
.tabs [aria-pressed='true'] {
  background: white;
  color: var(--bc-primary);
  font-weight: 600;
  box-shadow: 0 1px 4px #142d5217;
}
.grid {
  display: grid;
  grid-template-columns: minmax(210px, 1fr) 80px 115px 115px 128px 168px;
  align-items: center;
  padding: 14px 20px;
  gap: 12px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.grid > :first-child {
  text-align: left;
}
.headings,
.details {
  background: #f6f9fd;
}
.line,
.unit,
footer {
  border-top: 1px solid var(--bc-border);
}
.line:hover,
.active {
  background: #eff6ff;
}
.badge {
  padding: 4px 8px;
  color: #2459a0;
  background: #e7f0ff;
  font-size: 12px;
  border-radius: 7px;
  overflow-wrap: anywhere;
}
.title {
  flex-wrap: nowrap;
}
.title > div {
  flex: 1;
  overflow-wrap: anywhere;
}
.model {
  font-weight: 600;
  text-align: left;
  padding: 6px 0;
  overflow-wrap: anywhere;
}
.model:hover {
  color: var(--bc-primary);
}
small {
  display: block;
  overflow-wrap: anywhere;
}
.pending {
  color: #995800;
}
.actions {
  justify-content: flex-end;
}
.details {
  padding: 12px 20px;
}
.details .actions {
  justify-content: flex-start;
  padding-bottom: 10px;
}
.unit {
  display: grid;
  grid-template-columns: 1.5fr 1fr 1fr 1fr auto;
  gap: 12px;
  align-items: center;
  padding: 12px 0;
  overflow-wrap: anywhere;
}
.empty {
  text-align: center;
  padding: 48px 16px;
}
#entry,
#entry label {
  display: grid;
  gap: 12px;
  min-width: 0;
}
#entry label {
  gap: 6px;
}
#entry p {
  margin: 0;
  color: var(--bc-muted);
}
@container (max-width:930px) {
  .headings {
    display: none;
  }
  .line {
    grid-template-columns: 1fr 1fr;
    text-align: left;
  }
  .title,
  .line .actions {
    grid-column: 1/-1;
  }
  .line .actions {
    justify-content: flex-start;
    padding: 8px 0;
  }
  .line [data-label]:before {
    content: attr(data-label);
    display: block;
    color: var(--bc-muted);
    font-size: 12px;
    font-weight: 400;
  }
  .unit {
    grid-template-columns: 1fr 1fr;
  }
  .search {
    flex-basis: 100%;
  }
  .toolbar,
  .filters,
  .line,
  .details {
    padding: 12px;
  }
  .tabs button {
    padding: 8px;
  }
  .grid > * {
    overflow-wrap: anywhere;
  }
}
</style>
