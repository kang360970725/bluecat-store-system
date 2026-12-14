<template>
  <section ref="panel" class="hardware-dropdown" tabindex="-1" :aria-label="title"
    @keydown.esc.stop="!pendingId && emit('close')">
    <header class="picker-heading">
      <strong>{{ title }}</strong>
      <n-button size="small" text :disabled="Boolean(pendingId)" @click="emit('close')">收起</n-button>
    </header>
    <div v-if="links.length" class="current-hardware">

      <div v-for="link in links" :key="link.id" class="picker-row"
        :class="{ 'replacement-target': replacement?.id === link.id }">
        <div>
          <strong>{{ link.hardwareLabel }}</strong>
          <small>{{ HARDWARE_TYPES[link.hardwareType] }} · {{ link.hardwareNumber }}</small>
        </div>
        <div v-if="canManage" class="row-actions">
          <n-button v-if="canAssign" size="small" text type="primary" :disabled="Boolean(pendingId)"
            :aria-label="'更换 ' + link.hardwareNumber" @click="startReplacement(link)">更换</n-button>
          <n-popconfirm :to="false" positive-text="解除关联" negative-text="取消" @positive-click="unlink(link)">
            <template #trigger>
              <n-button size="small" text :disabled="Boolean(pendingId)" :aria-label="'解除关联 ' + link.hardwareNumber">解除</n-button>
            </template>
            解除 {{ link.hardwareLabel }} 与机位 {{ machine }} 的关联？
          </n-popconfirm>
        </div>
      </div>
    </div>
    <n-alert v-if="error" class="picker-alert" type="warning" :bordered="false">{{ error }}</n-alert>
    <template v-if="canAssign">
      <div v-if="replacement" class="picker-intent">
        <small>更换 {{ replacement.hardwareNumber }}</small>
        <n-button v-if="replacement" size="small" text :disabled="Boolean(pendingId)" @click="cancelReplacement">改为添加</n-button>
      </div>
      <form class="picker-controls" :class="{ 'with-type': types.length > 1 && !replacement }" @submit.prevent="search">
        <n-select v-if="types.length > 1 && !replacement" v-model:value="type" :options="typeOptions" :to="false"
          :disabled="Boolean(pendingId)" @update:value="search" />
        <n-input ref="searchInput" v-model:value="query" :placeholder="areaId ? '搜索品牌、型号或规格' : '搜索型号、批次或序列号'" :disabled="Boolean(pendingId)"
          :input-props="{ 'aria-label': '搜索可关联硬件' }" :maxlength="120" />
      </form>
      <n-spin :show="loading">
        <div v-if="options.length" class="picker-list">
          <button v-for="item in options" :key="item.id" type="button" class="picker-row inventory-option"
            :disabled="item.linked || Boolean(pendingId) || loading || query.trim() !== appliedQuery"
            :aria-label="(areaId ? '应用 ' : (replacement ? '换成 ' : '关联 ')) + item.number" @click="assign(item.id)">
            <span>
              <strong>{{ item.label }}</strong>
              <small v-if="item.detail">{{ item.detail }}</small>
            </span>
            <small>{{ item.linked ? '已关联' : (pendingId === item.id ? '保存中' : (areaId ? '应用整区' : (replacement ? '更换' : '选择'))) }}</small>
          </button>
        </div>
        <n-empty v-else-if="!loading && !error"
          :description="appliedQuery ? '没有匹配的硬件' : '硬件基础配置库暂无该类型设备'" class="empty-picker" />
      </n-spin>
      <div v-if="page > 1 || hasMore" class="picker-pages">
        <n-button text size="small" :disabled="page === 1 || loading || Boolean(pendingId)" @click="changePage(page - 1)">上一页</n-button>
        <n-button text size="small" :disabled="!hasMore || loading || Boolean(pendingId)" @click="changePage(page + 1)">下一页</n-button>
      </div>
    </template>
    <n-empty v-else-if="!links.length" class="empty-picker" description="此机位暂无关联硬件" />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { InputInst } from 'naive-ui';
import { HARDWARE_TYPES, type HardwareType, type StoreMachineHardwareLink, type StoreAreaHardwareResult } from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import { getHardwareLibrary } from '@/api/v2-hardware-library';
import { applyStoreAreaHardware, assignStoreMachineHardware, getStoreHardwareModels, removeStoreMachineHardware } from '@/api/v2-store-machine-layout';

const props = defineProps<{
  storeId: string; machine?: string; areaId?: string; replaceExisting?: boolean; label: string; types: HardwareType[]; canAssign: boolean; canManage: boolean;
  links: StoreMachineHardwareLink[]; linkedIds: string[];
}>();
const emit = defineEmits<{
  close: []; busy: [saving: boolean]; assigned: [link: StoreMachineHardwareLink, replacedId?: string]; removed: [id: string]; applied: [result: StoreAreaHardwareResult];
}>();
const typeOptions = props.types.map((value) => ({ value, label: HARDWARE_TYPES[value] }));
const defaultReplacement = props.canAssign && props.links.length === 1 ? props.links[0] : undefined;
const type = ref(defaultReplacement?.hardwareType ?? props.types[0]);
const replacement = ref(defaultReplacement);
const panel = ref<HTMLElement>();
const searchInput = ref<InputInst>();
const query = ref('');
const appliedQuery = ref('');
const page = ref(1);
const pendingId = ref('');
const loading = ref(false);
const error = ref('');
const rows = ref<{ id: string; label: string; number: string; detail: string }[]>([]);
const options = computed(() => rows.value.map((item) => ({ ...item, linked: !props.areaId && props.linkedIds.includes(item.id) })));
const hasMore = ref(false);
const title = computed(() => props.label + (props.areaId ? ' · 整区配置' : ' · 机位 ' + props.machine));
watch(query, (value, _, cleanup) => {
  if (value.trim() === appliedQuery.value) return;
  const timer = setTimeout(search, 220);
  cleanup(() => clearTimeout(timer));
});
let request = 0;

async function load() {
  if (!props.canAssign) return;
  const version = ++request;
  loading.value = true;
  error.value = '';
  rows.value = [];
  hasMore.value = false;
  try {
    if (props.areaId) {
      const next = await getStoreHardwareModels(props.storeId, type.value, page.value, appliedQuery.value);
      if (version !== request) return;
      rows.value = next.rows.map((item) => {
        const label = [item.brand, item.model].filter(Boolean).join(' ');
        return { id: item.id, number: label, label, detail: item.specification ?? '' };
      });
      hasMore.value = next.hasMore;
    } else {
      const next = await getHardwareLibrary({ type: type.value, search: appliedQuery.value, page: page.value });
      if (version !== request) return;
      rows.value = next.rows.map((item) => ({
        id: item.id, number: item.assetNumber, label: [item.brand, item.model].filter(Boolean).join(' '),
        detail: [item.assetNumber, item.serialNumber ? '序列号 ' + item.serialNumber : ''].filter(Boolean).join(' · ')
      }));
      hasMore.value = next.total > next.pageSize * page.value;
    }
  } catch (caught) {
    if (version === request) error.value = caught instanceof Error ? caught.message : '无法读取硬件库';
  } finally {
    if (version === request) loading.value = false;
  }
}

function search() {
  appliedQuery.value = query.value.trim();
  changePage(1);
}

function changePage(next: number) {
  page.value = next;
  void load();
}

function startReplacement(link: StoreMachineHardwareLink) {
  replacement.value = link;
  type.value = link.hardwareType;
  query.value = '';
  search();
  void nextTick(() => searchInput.value?.focus());
}

function cancelReplacement() {
  replacement.value = undefined;
  query.value = '';
  search();
}

async function assign(id: string) {
  if (pendingId.value || loading.value) return;
  pendingId.value = id;
  emit('busy', true);
  error.value = '';
  try {
    if (props.areaId) {
      emit('applied', await applyStoreAreaHardware(props.storeId, props.areaId, id, Boolean(props.replaceExisting)));
    } else if (props.machine) {
      const replacedId = replacement.value?.id;
      emit('assigned', await assignStoreMachineHardware(props.storeId, props.machine, id, replacedId), replacedId);
    }
    emit('close');
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '硬件关联失败';
  } finally {
    pendingId.value = '';
    emit('busy', false);
  }
}

async function unlink(link: StoreMachineHardwareLink) {
  if (pendingId.value) return;
  pendingId.value = link.id;
  emit('busy', true);
  error.value = '';
  try {
    await removeStoreMachineHardware(props.storeId, link.id);
    emit('removed', link.id);
    if (replacement.value?.id === link.id) replacement.value = undefined;
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '解除关联失败';
  } finally {
    pendingId.value = '';
    emit('busy', false);
  }
}

onMounted(() => {
  if (props.canAssign && window.matchMedia('(pointer: fine)').matches) searchInput.value?.focus();
  else panel.value?.focus({ preventScroll: true });
  void load();
});
</script>

<style scoped>
.hardware-dropdown { min-width: 0; outline: none; font-size: 13px; }
.picker-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; color: #204460; }
.picker-heading small { color: #526c84; }
.current-hardware { margin-bottom: 8px; padding: 0 8px; max-height: 120px; overflow: auto; border-radius: 8px; background: #f2f6fb; }
.current-hardware > strong, .picker-intent > strong { color: #204460; }
.current-hardware .picker-row:last-child { border-bottom: 0; }
.picker-intent { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.picker-alert { margin-bottom: 10px; }
.picker-controls { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-bottom: 8px; }
.picker-controls.with-type { grid-template-columns: 88px minmax(0, 1fr); }
.picker-list { max-height: min(30vh, 210px); overflow: auto; margin-bottom: 8px; }
.picker-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 2px; border-bottom: 1px solid #e6edf5; }
.picker-row > div, .picker-row > span { overflow-wrap: anywhere; min-width: 0; }
.picker-row strong { color: #1d3d5d; font-weight: 600; }
.picker-row small { color: #536b82; display: block; margin-top: 2px; }
.inventory-option { width: 100%; text-align: left; cursor: pointer; padding: 8px; border-radius: 5px; }
.inventory-option:not(:disabled):hover, .inventory-option:focus-visible { background: #eaf3ff; }
.inventory-option:disabled { opacity: .65; cursor: default; }
.inventory-option > small { flex-shrink: 0; margin: 0; }
.row-actions { display: flex; gap: 12px; flex-shrink: 0; }
.replacement-target { background: #e2eefc; }
.picker-pages { display: flex; justify-content: space-between; }
.empty-picker { padding: 8px 0; }
@media (max-width: 500px) {
  .picker-controls.with-type { grid-template-columns: minmax(0, 1fr); }
  .picker-controls.with-type > :first-child { grid-column: 1 / -1; }
}
</style>
