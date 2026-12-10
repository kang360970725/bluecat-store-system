<template>
  <div class="cost-page">
    <header class="toolbar">
      <div>
        <h1>门店成本维护</h1>
        <p v-if="matrix"><strong>{{ matrix.month }}</strong> 生效，后续月份沿用</p>
      </div>
    </header>
    <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>
    <n-spin :show="loading || saving">
      <section v-if="matrix" class="matrix-card" aria-label="门店成本矩阵">
        <div class="matrix-controls">
          <label class="store-control">
            <span>门店 <small>{{ visibleStores.length }} / {{ storeOptions.length }} 家</small></span>
            <n-select v-model:value="selected" multiple filterable :max-tag-count="2"
              :options="storeOptions" placeholder="选择门店" />
          </label>
          <n-button quaternary size="small" :disabled="visibleStores.length === storeOptions.length"
            @click="selected = storeOptions.map((store) => store.value)">全选门店</n-button>
          <label class="search-control">
            <span>成本项</span>
            <n-input v-model:value="search" clearable placeholder="搜索成本名称或分类" />
          </label>
        </div>
        <div class="matrix-scroll" role="region" aria-label="门店成本对比表" tabindex="0">
          <table>
            <thead>
              <tr>
                <th scope="col" class="item-column">
                  <div class="column-title">
                    <span>成本项目</span>
                    <button type="button" class="inline-add add-category" aria-label="新增分类" title="新增分类" :disabled="saving" @click="addCategory">+</button>
                  </div>
                  <small>{{ visibleItemCount }} 项 · {{ visibleGroups.length }} 类</small>
                </th>
                <th v-for="store in visibleStores" :key="store.id" scope="col" class="store-column">{{ store.name }}</th>
              </tr>
            </thead>
            <tbody v-for="[category, rows] in visibleGroups" :key="category">
              <tr class="category-row">
                <th scope="rowgroup" class="item-column">
                  <div class="category-controls">
                    <button type="button" class="category-toggle" :aria-expanded="categoryExpanded(category)"
                      :aria-label="draftCategories.has(category) ? '展开或折叠新分类' : undefined"
                      @click="toggleCategory(category)">
                      <span class="category-caret" aria-hidden="true">{{ categoryExpanded(category) ? '▾' : '▸' }}</span>
                      <template v-if="!draftCategories.has(category)">
                        <span>{{ category }}</span><small>{{ rows.length }} 项</small>
                      </template>
                    </button>
                    <template v-if="draftCategories.has(category)">
                      <n-input class="category-input" v-model:value="draftCategories.get(category)!.name" size="small" :maxlength="40"
                        :input-props="{ id: category, 'aria-label': '新分类名称' }" placeholder="分类名称" />
                      <small>{{ rows.length }} 项</small>
                    </template>
                    <button type="button" class="inline-add add-cost-item" :disabled="saving"
                      :aria-label="'新增成本项 · ' + (draftCategories.get(category)?.name || (draftCategories.has(category) ? '新分类' : category))"
                      title="在此分类下新增成本项" @click="addItem(category)">+</button>
                    <button v-if="draftCategories.has(category) && !rows.length" type="button" class="inline-cancel"
                      aria-label="撤销新增分类" title="撤销新增分类" @click="draftCategories.delete(category)">×</button>
                  </div>
                </th>
                <td v-for="store in visibleStores" :key="store.id" class="store-column" aria-hidden="true"></td>
              </tr>
              <template v-if="categoryExpanded(category)">
                <tr v-for="row in rows" :key="row.code" class="item-row" :class="{ removed: removed.has(row.code) }">
                  <th scope="row" class="item-column">
                    <div class="item-meta">
                      <n-input v-if="!savedItemCodes.has(row.code)" v-model:value="row.name" size="small" :maxlength="80"
                        :input-props="{ id: row.code, 'aria-label': '新成本项名称' }" placeholder="成本项名称" />
                      <span v-else class="item-name">{{ row.name }}</span>
                      <small>{{ removed.has(row.code) ? '待删除' : frequencyLabel(row.frequency) }}</small>
                    </div>
                    <div class="row-actions">
                      <n-button v-if="!removed.has(row.code)" text size="tiny" @click="openItem(row)">{{ savedItemCodes.has(row.code) ? '编辑' : '计价设置' }}</n-button>
                      <n-button v-if="!removed.has(row.code)" text size="tiny" :disabled="!visibleStores.length || !canEdit(row.method)" @click="openFill(row)">填写选中门店</n-button>
                      <n-button text size="tiny" class="delete-action" :type="removed.has(row.code) ? 'default' : 'error'"
                        @click="toggleRemove(row)">{{ !savedItemCodes.has(row.code) ? '撤销新增' : removed.has(row.code) ? '撤销删除' : '删除' }}</n-button>
                    </div>
                  </th>
                  <td v-for="store in visibleStores" :key="store.id" class="store-column"
                    :class="{ 'changed-cell': cells.has(key(row.code, store.id)) && !removed.has(row.code) }">
                    <n-input-number v-if="canEdit(cellMethod(row, store.id))" size="small"
                      :value="displayValue(row, store.id)" :aria-label="(row.name || '新成本项') + ' · ' + store.name"
                      :disabled="removed.has(row.code)" :min="0"
                      :max="cellMethod(row, store.id) === 'RATE' ? 100 : 999999999999"
                      :precision="cellMethod(row, store.id) === 'RATE' ? 4 : 2" placeholder="—" :show-button="false"
                      @update:value="updateCell(row, store.id, $event)">
                      <template #suffix>{{ cellMethod(row, store.id) === 'RATE' ? '%' : '元' }}</template>
                    </n-input-number>
                    <span v-else class="readonly-cost">{{ cellMethod(row, store.id) === 'FORMULA' ? '公式成本' : '手工成本' }}</span>
                  </td>
                </tr>
              </template>
            </tbody>
            <tbody v-if="!visibleGroups.length">
              <tr><td class="empty-row" :colspan="visibleStores.length + 1">{{ groups.size ? '没有匹配的成本项' : '暂无成本分类' }}</td></tr>
            </tbody>
          </table>
        </div>
        <footer class="matrix-footer">
          <div aria-live="polite" class="draft-status">
            <strong v-if="dirty">{{ pendingCount }} 处待提交</strong>
            <span v-else>没有待提交的调整</span>
            <small v-if="hiddenEditCount">另有 {{ hiddenEditCount }} 处修改在未选门店</small>
          </div>
          <n-button type="primary" :disabled="!dirty" :loading="saving" @click="save">提交调整</n-button>
        </footer>
      </section>
      <n-empty v-else-if="!loading && error" class="matrix-empty" description="成本配置未加载">
        <template #extra><n-button secondary @click="loadMatrix">重试</n-button></template>
      </n-empty>
    </n-spin>
    <n-modal v-model:show="itemModal" preset="card" :title="editingExisting ? '编辑成本项' : '计价设置'" class="cost-modal">
      <n-form>
        <n-form-item v-if="editingExisting" label="名称"><n-input v-model:value="itemDraft.name" :maxlength="80" /></n-form-item>
        <n-form-item v-if="editingExisting" label="分类">
          <n-auto-complete v-model:value="itemDraft.category" :options="categoryOptions" :get-show="() => true"
            :input-props="{ 'aria-label': '分类' }" placeholder="选择已有分类，或输入新分类" blur-after-select />
        </n-form-item>
        <n-form-item label="计价方式" :feedback="!editingExisting && draftHasValues ? '清空已填门店值后可修改计价方式' : undefined">
          <n-select v-model:value="itemDraft.method" :disabled="editingExisting || draftHasValues" :options="itemMethods" />
        </n-form-item>
        <n-form-item label="计价频率">
          <n-select v-model:value="itemDraft.frequency" :disabled="editingExisting || itemDraft.method === 'RATE'" :options="frequencies" />
        </n-form-item>
      </n-form>
      <template #action><n-button type="primary" @click="stageItem">确定</n-button></template>
    </n-modal>
    <n-modal v-model:show="fillModal" preset="card" :title="fillItem?.name ?? '填写选中门店'" class="cost-modal">
      <n-input-number v-model:value="fillValue" :min="0" placeholder="成本值" />
      <template #action><n-button type="primary" :disabled="fillValue == null" @click="fillSelected">填入选中门店</n-button></template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { NAutoComplete, NInputNumber, useMessage } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { getCostMatrix, saveCostMatrix, type CostMatrix, type CostMatrixCell, type CostMatrixItem } from '@/api/v2-master-data';

const message = useMessage();
const matrix = ref<CostMatrix>();
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const selected = ref<string[]>([]);
const search = ref('');
const expandedCategories = ref<string[]>([]);
const draftCategories = ref(new Map<string, { name: string }>());
const items = ref(new Map<string, CostMatrixItem>());
const cells = ref(new Map<string, CostMatrixCell>());
const removed = ref(new Set<string>());
const itemModal = ref(false);
const editingExisting = ref(false);
const itemDraft = ref<CostMatrixItem>({ code: '', name: '', category: '', method: 'FIXED', frequency: 'MONTHLY' });
const draftHasValues = computed(() => [...cells.value.values()].some((cell) => cell.code === itemDraft.value.code));
const fillModal = ref(false);
const fillItem = ref<CostMatrixItem>();
const fillValue = ref<number | null>(null);
const methods = [{ label: '固定金额', value: 'FIXED' }, { label: '营业额比例', value: 'RATE' }];
const itemMethods = computed(() => editingExisting.value && !canEdit(itemDraft.value.method)
  ? [{ label: itemDraft.value.method === 'FORMULA' ? '公式成本' : '手工成本', value: itemDraft.value.method }]
  : methods
);
const frequencies = [
  { label: '每月', value: 'MONTHLY' }, { label: '每季', value: 'QUARTERLY' },
  { label: '每年', value: 'YEARLY' }, { label: '一次性', value: 'ONE_TIME' }
];
const storeOptions = computed(() => matrix.value?.stores.map((store) => ({ label: store.name, value: store.id })) ?? []);
const visibleStores = computed(() => matrix.value?.stores.filter((store) => selected.value.includes(store.id)) ?? []);
const selectedEdits = computed(() => [...cells.value.values()].filter((cell) => selected.value.includes(cell.storeId)));
const hiddenEditCount = computed(() => cells.value.size - selectedEdits.value.length);
const savedItemCodes = computed(() => new Set(matrix.value?.items.map((item) => item.code)));
const pendingCount = computed(() => draftCategories.value.size + [...items.value.keys()].filter((code) => !removed.value.has(code)).length +
  selectedEdits.value.filter((cell) => !removed.value.has(cell.code)).length + removed.value.size);
const dirty = computed(() => pendingCount.value > 0);
const groups = computed(() => {
  const grouped = new Map<string, CostMatrixItem[]>();
  const rows = new Map(matrix.value?.items.map((item) => [item.code, item]));
  for (const [code, item] of items.value) rows.set(code, item);
  const existingRows = [...rows.values()].filter((row) => savedItemCodes.value.has(row.code));
  existingRows.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  const newRows = [...rows.values()].filter((row) => !savedItemCodes.value.has(row.code));
  for (const item of [...existingRows, ...newRows]) {
    const group = grouped.get(item.category) ?? [];
    group.push(item);
    grouped.set(item.category, group);
  }
  for (const category of [...(matrix.value?.categories ?? []), ...draftCategories.value.keys()]) {
    if (!grouped.has(category)) grouped.set(category, []);
  }
  return grouped;
});
const visibleGroups = computed(() => {
  const query = search.value.trim().toLowerCase();
  return [...groups.value.entries()]
    .map(([category, rows]) => {
      const matchesCategory = !query || (draftCategories.value.get(category)?.name ?? category).toLowerCase().includes(query);
      return [category, matchesCategory ? rows : rows.filter((row) => row.name.toLowerCase().includes(query)), matchesCategory] as const;
    })
    .filter(([, rows, matchesCategory]) => matchesCategory || rows.length);
});
const visibleItemCount = computed(() => visibleGroups.value.reduce((count, [, rows]) => count + rows.length, 0));
const frequencyLabel = (value: string) => frequencies.find((entry) => entry.value === value)?.label ?? '';
const categoryExpanded = (category: string) => Boolean(search.value.trim()) || expandedCategories.value.includes(category);

function toggleCategory(category: string) {
  if (search.value.trim()) search.value = '';
  const index = expandedCategories.value.indexOf(category);
  if (index < 0) expandedCategories.value.push(category);
  else expandedCategories.value.splice(index, 1);
}

const categoryOptions = computed(() => [...groups.value.keys()].filter((category) =>
  !draftCategories.value.has(category) && category.includes(itemDraft.value.category.trim())
));
const key = (code: string, storeId: string) => JSON.stringify([code, storeId]);
const currentCells = computed(() => new Map(matrix.value?.configs.map((cell) => [key(cell.code, cell.storeId), cell])));
const canEdit = (method: string) => method === 'FIXED' || method === 'RATE';
const cellMethod = (item: CostMatrixItem, storeId: string) => currentCells.value.get(key(item.code, storeId))?.method ?? item.method;

function displayValue(item: CostMatrixItem, storeId: string) {
  const id = key(item.code, storeId);
  const existing = currentCells.value.get(id);
  const rate = cellMethod(item, storeId) === 'RATE';
  const value = cells.value.get(id)?.value ?? (rate ? existing?.rate : existing?.fixedAmount);
  return value == null ? null : Number((Number(value) * (rate ? 100 : 1)).toFixed(rate ? 4 : 2));
}

function updateCell(item: CostMatrixItem, storeId: string, value: number | null) {
  const id = key(item.code, storeId);
  if (value == null) {
    cells.value.delete(id);
    return;
  }
  const rate = cellMethod(item, storeId) === 'RATE';
  const next = Number((value / (rate ? 100 : 1)).toFixed(rate ? 6 : 2));
  const existing = currentCells.value.get(id);
  const prior = rate ? existing?.rate : existing?.fixedAmount;
  if (prior != null && Number(prior) === next) cells.value.delete(id);
  else cells.value.set(id, { code: item.code, storeId, value: next });
}

function newCostCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return 'cost_' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function expandCategory(category: string) {
  if (!expandedCategories.value.includes(category)) expandedCategories.value.push(category);
}

async function addCategory() {
  const category = newCostCode();
  search.value = '';
  draftCategories.value.set(category, { name: '' });
  expandCategory(category);
  await nextTick();
  document.getElementById(category)?.focus();
}

async function addItem(category: string) {
  const code = newCostCode();
  search.value = '';
  items.value.set(code, { code, category, name: '', method: 'FIXED', frequency: 'MONTHLY' });
  expandCategory(category);
  await nextTick();
  document.getElementById(code)?.focus();
}

function openItem(item: CostMatrixItem) {
  editingExisting.value = savedItemCodes.value.has(item.code);
  itemDraft.value = { ...item };
  itemModal.value = true;
}

function stageItem() {
  const { code, name, category, method, frequency } = itemDraft.value;
  if (editingExisting.value && (!name.trim() || !category.trim())) return message.warning('请填写名称和分类');
  const normalizedCategory = category.trim();
  items.value.set(code, { code, name: name.trim(), category: normalizedCategory, method, frequency: method === 'RATE' && !editingExisting.value ? 'MONTHLY' : frequency });
  expandCategory(normalizedCategory);
  itemModal.value = false;
}

function toggleRemove(item: CostMatrixItem) {
  if (removed.value.delete(item.code)) return;
  if (savedItemCodes.value.has(item.code)) {
    removed.value.add(item.code);
  } else {
    items.value.delete(item.code);
    for (const [id, cell] of cells.value) if (cell.code === item.code) cells.value.delete(id);
  }
}

function openFill(item: CostMatrixItem) {
  fillItem.value = item;
  fillValue.value = null;
  fillModal.value = true;
}

function fillSelected() {
  if (!fillItem.value || fillValue.value == null) return;
  const item = fillItem.value;
  const value = fillValue.value;
  if (visibleStores.value.some((store) => cellMethod(item, store.id) !== item.method))
    return message.warning('选中的门店使用不同计价方式，请逐格填写');
  if (item.method === 'RATE' && value > 100) return message.warning('比例不能超过 100%');
  for (const store of visibleStores.value) updateCell(item, store.id, value);
  fillModal.value = false;
}

async function save() {
  if (!matrix.value || saving.value) return;
  const categories = new Map([...draftCategories.value].map(([key, draft]) => [key, draft.name.trim()]));
  if ([...categories.values()].some((name) => !name)) return message.warning('请填写新增分类名称');
  const submittedItems = [...items.value.values()].filter((item) => !removed.value.has(item.code)).map((item) => ({
    ...item, name: item.name.trim(), category: categories.get(item.category) ?? item.category
  }));
  if (submittedItems.some((item) => !item.name)) return message.warning('请填写新增成本项名称');
  saving.value = true;
  error.value = '';
  const submitted = selectedEdits.value;
  try {
    matrix.value = await saveCostMatrix({
      month: matrix.value.month,
      revision: matrix.value.revision,
      categories: [...new Set(categories.values())],
      items: submittedItems,
      cells: submitted,
      remove: [...removed.value]
    });
    expandedCategories.value = [...new Set(expandedCategories.value.map((category) => categories.get(category) ?? category))];
    draftCategories.value.clear();
    items.value.clear();
    for (const cell of submitted) cells.value.delete(key(cell.code, cell.storeId));
    for (const [id, cell] of cells.value) if (removed.value.has(cell.code)) cells.value.delete(id);
    removed.value.clear();
    message.success('成本调整已提交');
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '成本调整保存失败';
  } finally {
    saving.value = false;
  }
}

async function loadMatrix() {
  loading.value = true;
  error.value = '';
  try {
    matrix.value = await getCostMatrix();
    selected.value = storeOptions.value.map((store) => store.value);
    expandedCategories.value = [...groups.value.keys()];
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '成本配置加载失败';
  } finally {
    loading.value = false;
  }
}

onMounted(loadMatrix);
</script>

<style scoped>
.cost-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
.toolbar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
.toolbar h1 { margin: 0; color: #14263c; letter-spacing: -.025em; font-size: 26px; font-weight: 690; }
.toolbar p { margin: 6px 0 0; color: #53657a; font-size: 13px; }
.toolbar p strong { color: #21405e; font-variant-numeric: tabular-nums; }
.matrix-card { min-width: 0; border: 1px solid #dce6f2; border-radius: 14px; background: #fff; overflow: hidden; }
.matrix-controls { padding: 16px 20px; display: flex; align-items: end; flex-wrap: wrap; gap: 12px; }
.matrix-controls label { display: grid; gap: 6px; min-width: 0; font-size: 13px; font-weight: 570; color: #28435f; }
.matrix-controls small { margin-left: 6px; color: #62758c; font-weight: 450; }
.store-control { flex: 1 1 250px; max-width: 500px; }
.search-control { margin-left: auto; flex: 0 1 230px; }
.matrix-scroll { overflow: auto; max-height: min(64vh, 780px); isolation: isolate; scrollbar-color: #bacbde #eef4fa; }
.matrix-scroll:focus-visible { outline: 2px solid #2275cc; outline-offset: -2px; }
table { width: max-content; min-width: 100%; border-spacing: 0; table-layout: fixed; color: #172d46; }
th, td { border-bottom: 1px solid #e6edf5; border-right: 1px solid #edf2f7; }
.item-column { width: 230px; min-width: 230px; max-width: 230px; padding: 8px 16px; text-align: left; position: sticky; left: 0; z-index: 1; background: #fff; box-shadow: 5px 0 9px #14324d07; }
.store-column {
  min-width: 141px;
  width: 141px;
  max-width: 141px;
  padding: 11px 10px;
  --store-heading: #d3e5fc;
  --store-surface: #e6f0ff;
  --store-accent: #4e84c2;
  --store-divider: #c9dcf5;
  border-right-color: var(--store-divider);
}
.store-column:nth-child(3n) {
  --store-heading: #cce9de;
  --store-surface: #e2f4ed;
  --store-accent: #3f8977;
  --store-divider: #c6e5d8;
}
.store-column:nth-child(3n + 1) {
  --store-heading: #e6d9f7;
  --store-surface: #f0e8fb;
  --store-accent: #8668b0;
  --store-divider: #e3d5f3;
}
thead th { position: sticky; top: 0; z-index: 2; text-align: center; color: #304c68; background: #eef4fb; padding-block: 11px; border-top: 1px solid #dce6f2; font-size: 13px; overflow-wrap: anywhere; }
thead th.item-column { z-index: 3; background: #eef4fb; }
thead th.store-column { background-color: var(--store-heading); box-shadow: inset 0 3px var(--store-accent); }
thead small { font-weight: 400; color: #63768d; }
.column-title { display: flex; align-items: center; gap: 8px; }
.category-row > th, .category-row > td {
  background-color: #d5e1ec;
  border-top: 1px solid #b6cadb;
  border-bottom-color: #b6cadb;
  border-right-color: transparent;
}
.category-row th { padding: 0; }
.category-controls { display: flex; align-items: center; gap: 5px; min-height: 46px; padding: 5px 8px; }
.category-toggle { display: flex; align-items: center; gap: 5px; min-width: 0; padding: 3px; text-align: left; color: #193953; font-weight: 650; cursor: pointer; }
.category-toggle span { overflow-wrap: anywhere; }
.category-controls small { color: #405b74; font-weight: 450; white-space: nowrap; }
.category-caret { color: #275f93; font-size: 15px; }
.category-input { min-width: 0; flex: 1; }
.inline-add, .inline-cancel {
  display: inline-grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 5px;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
}
.add-category { color: #fff; background: #1f5c97; font-weight: 600; }
.add-cost-item { color: #304c68; background: #fff; border: 1px solid #a3b8cd; border-radius: 50%; }
.inline-cancel { color: #63768d; }
.add-category:not(:disabled):hover { background: #164b7e; }
.add-cost-item:not(:disabled):hover { background: #eaf3fc; border-color: #5481ae; }
.inline-cancel:hover { background: #d4e5f7; }
.inline-add:focus-visible, .inline-cancel:focus-visible, .category-toggle:focus-visible {
  outline: 2px solid #2878ce;
  outline-offset: 1px;
}
.inline-add:disabled { opacity: .55; cursor: default; }
.empty-row { padding: 16px; color: #63768d; }
.item-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 5px; }
.item-name { min-width: 0; font-weight: 630; overflow-wrap: anywhere; }
.item-meta small, .readonly-cost { color: #667d94; font-size: 12px; font-weight: 420; white-space: nowrap; }
.row-actions { display: flex; flex-wrap: wrap; gap: 11px; margin-top: 3px; }
.item-row .item-column { padding-block: 13px; }
.item-row .store-column { background-color: var(--store-surface); }
.item-row:hover .item-column { background-color: #f8fbff; }
.item-row > .store-column.changed-cell { box-shadow: inset 0 0 0 2px #1d6ac4; }
.store-column :deep(.n-input:not(.n-input--focus):not(.n-input--disabled)) {
  background-color: color-mix(in srgb, #fff 65%, var(--store-surface));
}
.store-column :deep(input) { font-variant-numeric: tabular-nums; text-align: right; }
.removed .item-name { text-decoration: line-through; color: #8a5060; }
.matrix-footer { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: 12px 20px; border-top: 1px solid #dce6f2; background: #fbfdff; }
.draft-status { display: grid; gap: 2px; color: #566c83; font-size: 13px; }
.draft-status strong { color: #155aa5; font-weight: 650; }
.draft-status small { color: #67552f; }
.matrix-empty { padding: 42px 10px; }
.cost-modal { width: min(460px, 94vw); }
@media (max-width: 620px) {
  .matrix-controls, .matrix-footer { padding-inline: 12px; }
  .store-control { flex: 1 1 200px; }
  .search-control { flex: 1 1 100%; margin-left: 0; }
  .item-column { width: 152px; min-width: 152px; max-width: 152px; padding-inline: 8px; }
  .store-column { min-width: 113px; width: 113px; padding-inline: 6px; }
  .row-actions { gap: 7px; }
}
</style>
