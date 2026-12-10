<template>
  <n-modal :show="true" preset="card" :title="'关联硬件 · 机位 ' + machine" style="--bc-modal-width: 640px"
    :closable="!pendingId" :mask-closable="false" :close-on-esc="!pendingId" @update:show="(show: boolean) => !show && emit('close')">
    <form class="picker-controls" @submit.prevent="search">
      <n-select v-model:value="type" clearable :options="typeOptions" placeholder="全部类型" @update:value="search" />
      <n-input v-model:value="query" placeholder="型号、批次或序列号" :input-props="{ 'aria-label': '搜索可关联硬件' }" :maxlength="120" />
      <n-button attr-type="submit" secondary>搜索</n-button>
    </form>
    <n-alert v-if="error" type="warning" :bordered="false">{{ error }}</n-alert>
    <n-spin :show="loading">
      <div v-if="result?.rows.length" class="picker-list">
        <div v-for="item in result.rows" :key="item.id" class="picker-row">
          <div>
            <strong>{{ [item.brand, item.model].filter(Boolean).join(' ') }}</strong>
            <small>{{ HARDWARE_TYPES[item.type] }} · {{ item.assetNumber }}</small>
            <small v-if="item.serialNumber">序列号 {{ item.serialNumber }}</small>
          </div>
          <n-button size="small" secondary :disabled="linkedIds.includes(item.id) || Boolean(pendingId)"
            :loading="pendingId === item.id" :aria-label="'关联 ' + item.assetNumber" @click="assign(item.id)">
            {{ linkedIds.includes(item.id) ? '已关联' : '关联' }}
          </n-button>
        </div>
      </div>
      <n-empty v-else-if="!loading && !error" description="没有匹配的硬件" class="empty-picker" />
    </n-spin>
    <n-pagination v-if="result && result.total > result.pageSize" :page="page"
      :page-count="Math.ceil(result.total / result.pageSize)" :page-slot="5" @update:page="changePage" />
  </n-modal>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { HARDWARE_TYPES, HARDWARE_TYPE_KEYS, type HardwareLibraryResult, type HardwareType, type StoreMachineHardwareLink } from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import { getHardwareLibrary } from '@/api/v2-hardware-library';
import { assignStoreMachineHardware } from '@/api/v2-store-machine-layout';

const props = defineProps<{ storeId: string; machine: string; linkedIds: string[] }>();
const emit = defineEmits<{ close: []; assigned: [link: StoreMachineHardwareLink] }>();
const typeOptions = HARDWARE_TYPE_KEYS.map((value) => ({ value, label: HARDWARE_TYPES[value] }));
const type = ref<HardwareType | null>(null);
const query = ref('');
const appliedQuery = ref('');
const page = ref(1);
const pendingId = ref('');
const loading = ref(false);
const error = ref('');
const result = ref<HardwareLibraryResult>();
let request = 0;

async function load() {
  const version = ++request;
  loading.value = true;
  error.value = '';
  try {
    const next = await getHardwareLibrary({ type: type.value ?? undefined, search: appliedQuery.value, page: page.value });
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

async function assign(id: string) {
  if (pendingId.value) return;
  pendingId.value = id;
  error.value = '';
  try {
    emit('assigned', await assignStoreMachineHardware(props.storeId, props.machine, id));
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '硬件关联失败';
  } finally {
    pendingId.value = '';
  }
}

onMounted(load);
</script>

<style scoped>
.picker-controls { display: grid; grid-template-columns: 130px 1fr auto; gap: 8px; margin-bottom: 12px; }
.picker-list { max-height: min(55vh, 520px); overflow: auto; }
.picker-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 2px; border-bottom: 1px solid #e6edf5; }
.picker-row > div { overflow-wrap: anywhere; min-width: 0; }
.picker-row strong { color: #1d3d5d; font-weight: 600; }
.picker-row small { color: #536b82; display: block; margin-top: 2px; }
.empty-picker { padding: 32px 0; }
@media (max-width: 500px) { .picker-controls { grid-template-columns: minmax(0, 1fr) auto; } .picker-controls > :first-child { grid-column: 1 / -1; } }
</style>
