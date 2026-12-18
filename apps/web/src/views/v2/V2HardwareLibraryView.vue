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
      :class="{ 'hardware-catalog-modal': dialog === 'catalog' }"
      :style="{ '--bc-modal-width': dialog === 'catalog' ? '660px' : '560px' }"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      @update:show="requestClose"
    >
      <form
        id="entry"
        :inert="saving"
        @submit.prevent="submit()"
        @keydown.ctrl.enter.prevent="quickSave"
        @keydown.meta.enter.prevent="quickSave"
      >
        <template v-if="dialog === 'catalog'">
          <section class="catalog-fields">
            <div class="section-title">
              <h3>型号信息</h3>
              <small v-if="editing">已关联 {{ editing.count }} 件资产</small><small v-else>带 * 为必填项</small>
            </div>
            <div class="field" :class="{ wide: !creatingCategory, invalid: attempted && !!categoryError }">
              <div class="field-head">
                <span>硬件分类 <b>*</b></span>
                <n-button text type="primary" attr-type="button" @click="switchCategory">{{
                  creatingCategory ? '选择已有分类' : '＋ 新建分类'
                }}</n-button>
              </div>
              <n-input
                v-if="creatingCategory"
                v-model:value="draft.category"
                :maxlength="60"
                :input-props="{ 'aria-label': '新分类名称' }"
                placeholder="填写新分类名称"
              />
              <n-select
                v-else
                :value="draft.category || null"
                filterable
                :options="categoryOptions"
                placeholder="搜索或选择分类"
                :input-props="{ 'aria-label': '硬件分类' }"
                @update:value="selectCategory"
              />
              <small v-if="attempted && categoryError" role="alert">{{ categoryError }}</small>
            </div>
            <label v-if="creatingCategory" class="field"
              >对应机位类型<n-select
                v-model:value="draft.type"
                :options="types"
                :disabled="!!scope || !!editing?.count"
            /></label>
            <label class="field" :class="{ invalid: attempted && !draft.brand.trim() }"
              ><span>厂商品牌 <b>*</b></span
              ><n-input
                v-model:value="draft.brand"
                :input-props="{ 'aria-label': '厂商品牌' }"
                :maxlength="80"
                placeholder="例如 华硕"
              /><small role="alert" v-if="attempted && !draft.brand.trim()">请填写厂商品牌</small></label
            >
            <label class="field" :class="{ invalid: attempted && !draft.model.trim() }"
              ><span>具体型号 <b>*</b></span
              ><n-input
                v-model:value="draft.model"
                :input-props="{ 'aria-label': '具体型号' }"
                :maxlength="120"
                placeholder="例如 RTX 5070"
              /><small role="alert" v-if="attempted && !draft.model.trim()">请填写具体型号</small></label
            >
            <label class="field wide"
              >补充说明<n-input
                v-model:value="draft.specification"
                type="textarea"
                :autosize="{ minRows: 2, maxRows: 4 }"
                show-count
                :maxlength="200"
                placeholder="选填，可写容量、规格或版本，用于区分同款型号"
            /></label>
          </section>
          <section class="catalog-fields prices">
            <div class="section-title">
              <h3>价格与估值</h3>
              <small>选填 · 元 / 件</small>
            </div>
            <label v-for="field in priceFields" :key="field.key" class="field"
              >{{ field.name }}
              <n-input-number
                v-model:value="draft[field.key]"
                :input-props="{ 'aria-label': field.name, inputmode: 'decimal' }"
                :min="0"
                :max="999999999999"
                :precision="2"
                :show-button="false"
                placeholder="未填写"
                ><template #prefix>¥</template></n-input-number
              >
            </label>
            <div class="estimate wide">
              <span v-if="affected"
                >同步至 <strong>{{ affected }}</strong> 件资产<span v-if="draft.valuation != null">
                  · 估值合计 <strong>{{ money((Math.round(draft.valuation * 100) * affected) / 100) }}</strong></span
                ></span
              >
              <small>按型号统一维护，保留每件资产的实际采购价。</small>
            </div>
          </section>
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
          }}{{ pending ? ' · 仅待绑定' : '' }} 共 {{ allGroups.length }} 组、{{ scope?.count }}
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
          <small v-if="canContinue" class="shortcut"
            >{{ savedCount ? '已连续保存 ' + savedCount + ' 条 · ' : '' }}Ctrl / ⌘ + Enter 继续</small
          >
          <n-button :disabled="saving" @click="requestClose">{{ savedCount ? '完成' : '取消' }}</n-button>
          <n-button v-if="canContinue" :disabled="saving" @click="quickSave">{{
            scope ? '绑定并下一组' : '保存并继续'
          }}</n-button>
          <n-button type="primary" attr-type="submit" form="entry" :loading="saving">{{
            dialog === 'catalog'
              ? scope
                ? '建档并绑定'
                : editing
                  ? '保存修改'
                  : '保存基础数据'
              : scope
                ? '确认绑定'
                : '保存'
          }}</n-button>
        </div></template
      >
    </n-modal>
  </main>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { NInputNumber, useDialog, useMessage } from 'naive-ui';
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
const dialogs = useDialog();
const priceFields = [
  { key: 'estimatedPrice', name: '预估采购单价' },
  { key: 'valuation', name: '折旧估值' }
] as const;
const affected = computed(() => editing.value?.count ?? scope.value?.count ?? 0);
const attempted = ref(false),
  creatingCategory = ref(false);
let original = '',
  previousCategory = '';
const categoryError = computed(() => {
  const name = draft.value.category.trim();
  if (!name) return creatingCategory.value ? '请填写新分类名称' : '请选择硬件分类';
  if (creatingCategory.value && categories.value.some((c) => c.name.toLowerCase() === name.toLowerCase()))
    return '该分类已存在，请选择已有分类';
  const type = scope.value?.type ?? (editing.value?.count ? editing.value.type : null);
  if (type && type !== draft.value.type) return '请选择对应「' + HARDWARE_TYPES[type] + '」机位类型的分类';
  return '';
});
function selectCategory(name: string) {
  draft.value.category = name;
  setType(name);
}
function switchCategory() {
  if (!creatingCategory.value) previousCategory = draft.value.category;
  creatingCategory.value = !creatingCategory.value;
  selectCategory(creatingCategory.value ? '' : previousCategory);
  if (creatingCategory.value) {
    draft.value.type =
      scope.value?.type ??
      editing.value?.type ??
      categories.value.find((c) => c.name === previousCategory)?.type ??
      'OTHER';
    nextTick(() => document.querySelector<HTMLInputElement>('#entry input[aria-label="新分类名称"]')?.focus());
  }
}
function requestClose() {
  if (saving.value) return;
  if (dialog.value === 'catalog' && JSON.stringify(draft.value) !== original) {
    dialogs.warning({
      title: '放弃未保存的修改？',
      content: '关闭后本次填写的内容将丢失。',
      positiveText: '放弃修改',
      negativeText: '继续编辑',
      onPositiveClick: close
    });
    return;
  }
  close();
}
function close() {
  if (saving.value) return;
  savedCount.value = 0;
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
  original = JSON.stringify(draft.value);
  attempted.value = false;
  creatingCategory.value = false;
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
const savedCount = ref(0);
const canContinue = computed(
  () =>
    dialog.value === 'catalog' &&
    !editing.value &&
    (!scope.value || rows.value.some((r) => !r.catalogId && r.id !== scope.value?.id))
);
function quickSave() {
  if (canContinue.value) void submit(true);
}
async function submit(again = false) {
  if (saving.value) return;
  error.value = '';
  saving.value = true;
  try {
    const r = scope.value,
      u = unit.value;
    if (dialog.value === 'catalog') {
      const d = { ...draft.value };
      attempted.value = true;
      if (categoryError.value || !d.brand.trim() || !d.model.trim()) {
        await nextTick();
        const field = document.querySelector<HTMLElement>('#entry .invalid');
        field?.scrollIntoView({ block: 'nearest' });
        field?.querySelector<HTMLElement>('input,[tabindex="0"]')?.focus();
        return;
      }
      if (r && r.type !== d.type) throw Error('请选择与原资产机位类型相同的分类');
      await saveCatalog(
        { ...d, ...(r ? { scope: { group: r.id, count: r.count, search: search.value } } : {}) },
        editing.value?.id
      );
      if (again && !editing.value) {
        message.success(r ? '已建档并绑定 ' + r.count + ' 件资产' : '已保存 ' + d.brand + ' ' + d.model);
        const remaining = r ? rows.value.filter((row) => !row.catalogId) : [];
        const position = remaining.findIndex((row) => row.id === r?.id);
        const nextId = remaining[position + 1]?.id;
        await refresh();
        if (failure.value) {
          saving.value = false;
          close();
          return;
        }
        if (r) {
          const next =
            rows.value.find((row) => !row.catalogId && row.id === nextId) ?? rows.value.find((row) => !row.catalogId);
          if (!next) {
            saving.value = false;
            close();
            return;
          }
          page.value = Math.floor(rows.value.indexOf(next) / 20) + 1;
          edit(undefined, next);
        } else {
          draft.value = {
            category: d.category.trim(),
            type: d.type,
            brand: d.brand.trim(),
            model: '',
            specification: '',
            estimatedPrice: null,
            valuation: null
          };
          creatingCategory.value = false;
          attempted.value = false;
          original = JSON.stringify(draft.value);
        }
        saving.value = false;
        savedCount.value++;
        await nextTick();
        const input = document.querySelector<HTMLInputElement>(
          draft.value.brand ? '#entry input[aria-label="具体型号"]' : '#entry input[aria-label="厂商品牌"]'
        );
        input?.focus();
        input?.select();
        document.querySelector('.hardware-catalog-modal .n-card-content')?.scrollTo(0, 0);
        return;
      }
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
    await nextTick();
    document.querySelector('#entry .n-alert')?.scrollIntoView({ block: 'nearest' });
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
:global(.n-modal.n-card.hardware-catalog-modal) {
  max-height: calc(100dvh - 32px);
  border-radius: 18px;
  overflow: hidden;
}
:global(.n-modal.n-card.hardware-catalog-modal > .n-card-content) {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
:global(.n-modal.n-card.hardware-catalog-modal > .n-card-header),
:global(.n-modal.n-card.hardware-catalog-modal > .n-card__footer) {
  flex: none;
}
:global(.n-modal.n-card.hardware-catalog-modal > .n-card__footer) {
  padding: 16px 24px;
  border-top: 1px solid var(--bc-border);
}
:global(.n-modal.hardware-catalog-modal .n-card__footer .n-button--primary-type) {
  color: white;
  background: var(--bc-primary);
}
:global(.n-modal.hardware-catalog-modal .n-card__footer .n-button--primary-type:hover) {
  background: #1d4ed8;
}
.hardware-catalog-modal #entry {
  gap: 20px;
  padding-bottom: 4px;
  grid-template-columns: minmax(0, 1fr);
}
.catalog-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.section-title,
.field-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.section-title,
.wide {
  grid-column: 1/-1;
}
.section-title h3 {
  font-size: 16px;
  margin: 0;
  color: var(--bc-text);
  font-weight: 650;
}
.section-title h3:before {
  content: '';
  display: inline-block;
  width: 3px;
  height: 14px;
  border-radius: 3px;
  background: var(--bc-primary);
  vertical-align: -1px;
  margin-right: 8px;
}
.catalog-fields .field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  min-width: 0;
  color: var(--bc-text);
  font-weight: 500;
}
.field b,
.invalid small {
  color: #b42318;
}
.invalid :deep(.n-input),
.invalid :deep(.n-base-selection) {
  outline: 1px solid #c43226;
  border-radius: 10px;
}
.prices {
  border-top: 1px solid var(--bc-border);
  padding-top: 18px;
}
.estimate {
  display: grid;
  gap: 4px;
  padding: 12px 14px;
  background: #f3f7fc;
  border-radius: 10px;
  color: #334155;
  font-variant-numeric: tabular-nums;
}
.estimate strong {
  color: #1d4ed8;
}
@media (max-width: 600px) {
  .catalog-fields {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  :global(.n-modal.n-card.hardware-catalog-modal > .n-card-content) {
    padding-inline: 16px;
  }
  :global(.n-modal.n-card.hardware-catalog-modal > .n-card-header) {
    padding: 16px;
  }
  :global(.n-modal.n-card.hardware-catalog-modal > .n-card__footer) {
    padding: 12px 16px;
  }
  .hardware-catalog-modal .actions {
    gap: 8px;
  }
}
.shortcut {
  margin-right: auto;
}
@media (max-width: 660px) {
  .shortcut {
    display: none;
  }
}
@media (max-width: 400px) {
  .hardware-catalog-modal .actions:has(.shortcut) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .hardware-catalog-modal .actions:has(.shortcut) .n-button:last-child {
    grid-column: 1/-1;
  }
}
</style>
