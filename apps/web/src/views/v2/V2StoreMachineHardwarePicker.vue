<template>
  <section ref="panel" class="inline-picker" tabindex="-1" :aria-label="label + ' · 机位 ' + machine"
    @keydown.esc.stop="!pendingId && emit('close')">
    <header class="picker-heading">
      <strong>{{ label }} <small>· 机位 {{ machine }}</small></strong>
      <n-button size="small" text :disabled="Boolean(pendingId)" @click="emit('close')">收起</n-button>
    </header>
    <div v-if="links.length" class="current-hardware">
      <strong>已关联 {{ links.length }} 件</strong>
      <div v-for="link in links" :key="link.id" class="picker-row"
        :class="{ 'replacement-target': replacement?.id === link.id }">
        <div>
          <strong>{{ link.hardwareLabel }}</strong>
          <small>{{ HARDWARE_TYPES[link.hardwareType] }} · {{ link.hardwareNumber }}</small>
        </div>
        <div v-if="canManage" class="row-actions">
          <n-button v-if="canAssign" size="small" text type="primary" :disabled="Boolean(pendingId)"
            :aria-label="'更换 ' + link.hardwareNumber" @click="startReplacement(link)">更换</n-button>
          <n-popconfirm positive-text="解除关联" negative-text="取消" @positive-click="unlink(link)">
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
      <div class="picker-intent">
        <strong>{{ replacement ? '更换 ' + replacement.hardwareNumber : (links.length ? '添加硬件' : '选择硬件') }}</strong>
        <n-button v-if="replacement" size="small" text :disabled="Boolean(pendingId)" @click="cancelReplacement">改为添加</n-button>
      </div>
      <form class="picker-controls" :class="{ 'with-type': types.length > 1 && !replacement }" @submit.prevent="search">
        <n-select v-if="types.length > 1 && !replacement" v-model:value="type" :options="typeOptions"
          :disabled="Boolean(pendingId)" @update:value="search" />
        <n-input ref="searchInput" v-model:value="query" placeholder="型号、批次或序列号" :disabled="Boolean(pendingId)"
          :input-props="{ 'aria-label': '搜索可关联硬件' }" :maxlength="120" />
        <n-button attr-type="submit" secondary :disabled="Boolean(pendingId)">搜索</n-button>
      </form>
      <n-spin :show="loading">
        <div v-if="result?.rows.length" class="picker-list">
          <button v-for="item in result.rows" :key="item.id" type="button" class="picker-row inventory-option"
            :disabled="linkedIds.includes(item.id) || Boolean(pendingId) || loading"
            :aria-label="(replacement ? '换成 ' : '关联 ') + item.assetNumber" @click="assign(item.id)">
            <span>
              <strong>{{ [item.brand, item.model].filter(Boolean).join(' ') }}</strong>
              <small>{{ item.assetNumber }}<template v-if="item.serialNumber"> · 序列号 {{ item.serialNumber }}</template></small>
            </span>
            <small>{{ linkedIds.includes(item.id) ? '已关联' : (pendingId === item.id ? '保存中' : (replacement ? '更换' : '选择')) }}</small>
          </button>
        </div>
        <n-empty v-else-if="!loading && !error"
          :description="appliedQuery ? '没有匹配的硬件' : '硬件基础配置库暂无该类型设备'" class="empty-picker" />
      </n-spin>
      <n-pagination v-if="result && result.total > result.pageSize" :page="page" :disabled="Boolean(pendingId)"
        :page-count="Math.ceil(result.total / result.pageSize)" :page-slot="5" @update:page="changePage" />
    </template>
    <n-empty v-else-if="!links.length" class="empty-picker" description="此机位暂无关联硬件" />
  </section>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import type { InputInst } from 'naive-ui';
import { HARDWARE_TYPES, type HardwareLibraryResult, type HardwareType, type StoreMachineHardwareLink } from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import { getHardwareLibrary } from '@/api/v2-hardware-library';
import { assignStoreMachineHardware, removeStoreMachineHardware } from '@/api/v2-store-machine-layout';

const props = defineProps<{
  storeId: string; machine: string; label: string; types: HardwareType[]; canAssign: boolean; canManage: boolean;
  links: StoreMachineHardwareLink[]; linkedIds: string[];
}>();
const emit = defineEmits<{
  close: []; busy: [saving: boolean]; assigned: [link: StoreMachineHardwareLink, replacedId?: string]; removed: [id: string];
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
const result = ref<HardwareLibraryResult>();
let request = 0;

async function load() {
  if (!props.canAssign) return;
  const version = ++request;
  loading.value = true;
  error.value = '';
  result.value = undefined;
  try {
    const next = await getHardwareLibrary({ type: type.value, search: appliedQuery.value, page: page.value });
    if (version === request) result.value = next;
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
    const replacedId = replacement.value?.id;
    const link = await assignStoreMachineHardware(props.storeId, props.machine, id, replacedId);
    emit('assigned', link, replacedId);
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
  panel.value?.scrollIntoView({ block: 'nearest' });
  panel.value?.focus({ preventScroll: true });
  void load();
});
</script>

<style scoped>
.inline-picker { grid-column: 1 / -1; min-width: 0; padding: 12px; margin-top: 4px; border: 1px solid #cddff1; border-radius: 8px; background: #fff; outline: none; }
.picker-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; color: #204460; }
.picker-heading small { color: #526c84; }
.current-hardware { margin-bottom: 14px; padding: 9px 12px; border-radius: 8px; background: #f2f6fb; }
.current-hardware > strong, .picker-intent > strong { color: #204460; }
.current-hardware .picker-row:last-child { border-bottom: 0; }
.picker-intent { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.picker-alert { margin-bottom: 10px; }
.picker-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; margin-bottom: 8px; }
.picker-controls.with-type { grid-template-columns: 116px minmax(0, 1fr) auto; }
.picker-list { max-height: min(38vh, 380px); overflow: auto; margin-bottom: 8px; }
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
.empty-picker { padding: 24px 0; }
@media (max-width: 500px) {
  .picker-controls.with-type { grid-template-columns: minmax(0, 1fr) auto; }
  .picker-controls.with-type > :first-child { grid-column: 1 / -1; }
}
</style>
