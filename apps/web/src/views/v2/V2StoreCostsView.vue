<template>
  <div class="cost-page">
    <header class="toolbar">
      <div>
        <h1>门店成本维护</h1>
        <p v-if="matrix">{{ matrix.month }} 起生效，后续月份沿用</p>
      </div>
      <n-space>
        <n-button :disabled="!matrix || saving" @click="openItem()">新增成本项</n-button>
        <n-button type="primary" :disabled="!dirty" :loading="saving" @click="save">提交调整</n-button>
      </n-space>
    </header>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-spin :show="loading || saving">
      <n-space class="store-picker" align="center">
        <n-select v-model:value="selected" multiple filterable :options="storeOptions" placeholder="选择门店" />
        <n-button :disabled="!matrix" @click="selected = storeOptions.map((store) => store.value)">全选门店</n-button>
      </n-space>
      <n-empty v-if="!groups.size && matrix" description="暂无成本项" />
      <n-collapse v-else-if="groups.size" v-model:expanded-names="expandedCategories">
        <n-collapse-item v-for="[category, rows] in groups" :key="category" :name="category" :title="category">
          <div class="matrix-scroll">
            <table>
              <thead>
                <tr><th scope="col">成本项</th><th v-for="store in visibleStores" :key="store.id" scope="col">{{ store.name }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in rows" :key="row.code" :class="{ removed: removed.has(row.code) }">
                  <th scope="row">
                    <div class="item-name">{{ row.name }}</div>
                    <n-space size="small">
                      <n-button v-if="!removed.has(row.code)" text @click="openItem(row)">编辑</n-button>
                      <n-button v-if="!removed.has(row.code)" text :disabled="!visibleStores.length || !canEdit(row.method)" @click="openFill(row)">填写选中门店</n-button>
                      <n-button text :type="removed.has(row.code) ? 'default' : 'error'" @click="toggleRemove(row)">{{ removed.has(row.code) ? '撤销删除' : '删除' }}</n-button>
                    </n-space>
                  </th>
                  <td v-for="store in visibleStores" :key="store.id">
                    <n-input-number
                      v-if="canEdit(cellMethod(row, store.id))"
                      :value="displayValue(row, store.id)"
                      :aria-label="row.name + ' · ' + store.name"
                      :disabled="removed.has(row.code)"
                      :min="0"
                      :max="cellMethod(row, store.id) === 'RATE' ? 100 : 999999999999"
                      :precision="cellMethod(row, store.id) === 'RATE' ? 4 : 2"
                      placeholder="—"
                      :show-button="false"
                      @update:value="updateCell(row, store.id, $event)"
                    >
                      <template #suffix>{{ cellMethod(row, store.id) === 'RATE' ? '%' : '元' }}</template>
                    </n-input-number>
                    <span v-else>{{ cellMethod(row, store.id) === 'FORMULA' ? '公式成本' : '手工成本' }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </n-collapse-item>
      </n-collapse>
    </n-spin>
    <n-modal v-model:show="itemModal" preset="card" :title="editingExisting ? '编辑成本项' : '新增成本项'" class="cost-modal">
      <n-form>
        <n-form-item label="名称"><n-input v-model:value="itemDraft.name" :maxlength="80" /></n-form-item>
        <n-form-item label="分类">
          <n-auto-complete v-model:value="itemDraft.category" :options="categoryOptions" />
        </n-form-item>
        <n-form-item label="计价方式">
          <n-select v-model:value="itemDraft.method" :disabled="editingExisting" :options="itemMethods" />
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
import { computed, onMounted, ref } from 'vue';
import { NAutoComplete, NInputNumber, useMessage } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { getCostMatrix, saveCostMatrix, type CostMatrix, type CostMatrixCell, type CostMatrixItem } from '@/api/v2-master-data';

const message = useMessage();
const matrix = ref<CostMatrix>();
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const selected = ref<string[]>([]);
const expandedCategories = ref<string[]>([]);
const items = ref(new Map<string, CostMatrixItem>());
const cells = ref(new Map<string, CostMatrixCell>());
const removed = ref(new Set<string>());
const itemModal = ref(false);
const editingExisting = ref(false);
const itemDraft = ref<CostMatrixItem>({ code: '', name: '', category: '', method: 'FIXED', frequency: 'MONTHLY' });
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
const dirty = computed(() => Boolean(items.value.size || selectedEdits.value.length || removed.value.size));
const groups = computed(() => {
  const grouped = new Map<string, CostMatrixItem[]>();
  const rows = new Map(matrix.value?.items.map((item) => [item.code, item]));
  for (const [code, item] of items.value) rows.set(code, item);
  for (const item of [...rows.values()].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))) {
    const group = grouped.get(item.category) ?? [];
    group.push(item);
    grouped.set(item.category, group);
  }
  return grouped;
});
const categoryOptions = computed(() => [...groups.value.keys()].filter((category) =>
  category.includes(itemDraft.value.category)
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
  cells.value.set(id, { code: item.code, storeId, value: Number((value / (rate ? 100 : 1)).toFixed(rate ? 6 : 2)) });
}

function newCostCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return 'cost_' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function openItem(item?: CostMatrixItem) {
  editingExisting.value = Boolean(item);
  itemDraft.value = item ? { ...item } : { code: newCostCode(), name: '', category: '', method: 'FIXED', frequency: 'MONTHLY' };
  itemModal.value = true;
}

function stageItem() {
  const { code, name, category, method, frequency } = itemDraft.value;
  if (!name.trim() || !category.trim()) return message.warning('请填写名称和分类');
  const normalizedCategory = category.trim();
  items.value.set(code, { code, name: name.trim(), category: normalizedCategory, method, frequency });
  if (!expandedCategories.value.includes(normalizedCategory)) expandedCategories.value.push(normalizedCategory);
  itemModal.value = false;
}

function toggleRemove(item: CostMatrixItem) {
  if (removed.value.delete(item.code)) return;
  if (matrix.value?.items.some((entry) => entry.code === item.code)) {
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
  saving.value = true;
  error.value = '';
  const submitted = selectedEdits.value;
  try {
    matrix.value = await saveCostMatrix({
      month: matrix.value.month,
      revision: matrix.value.revision,
      items: [...items.value.values()].filter((item) => !removed.value.has(item.code)),
      cells: submitted,
      remove: [...removed.value]
    });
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

onMounted(async () => {
  loading.value = true;
  try {
    matrix.value = await getCostMatrix();
    selected.value = storeOptions.value.map((store) => store.value);
    expandedCategories.value = [...groups.value.keys()];
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '成本配置加载失败';
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.cost-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.toolbar h1, .toolbar p { margin: 0; }
.toolbar p { margin-top: 4px; color: #526071; }
.store-picker { margin-bottom: 16px; }
.store-picker .n-select { width: min(600px, 74vw); }
.matrix-scroll { overflow: auto; max-height: 60vh; }
table { border-spacing: 0; width: max-content; min-width: 100%; }
th, td { padding: 8px 12px; border-bottom: 1px solid #e2e8f0; text-align: left; min-width: 135px; }
th:first-child { position: sticky; left: 0; z-index: 1; min-width: 210px; background: #fff; }
thead th { position: sticky; z-index: 2; top: 0; background: #f4f7fa; }
thead th:first-child { z-index: 3; background: #f4f7fa; }
.item-name { margin-bottom: 4px; }
.removed .item-name { text-decoration: line-through; }
.cost-modal { width: min(460px, 94vw); }
</style>
