<template>
  <section class="machine-layout" aria-label="区域设备">
    <header class="layout-toolbar">
      <div>
        <strong>区域设备</strong>
        <small v-if="layout?.capturedAt">{{ machineCount }} 个机位 · X 管家快照 {{ capturedLabel }}</small>
      </div>
      <div class="layout-actions">
        <n-button v-if="canManage" size="small" secondary :loading="syncing"
          :disabled="layout?.sourceStatus === 'UNMAPPED'" @click="sync">同步区域与机位</n-button>
        <n-button v-if="canEditArchive" size="small" secondary @click="emit('add', 'area')">新增区域</n-button>
        <n-button v-if="canEditArchive" size="small" secondary @click="emit('add', 'asset')">新增设备</n-button>
      </div>
    </header>
    <n-alert v-if="error || sourceMessage" :type="error ? 'error' : 'info'" :bordered="false">
      {{ error || sourceMessage }}
      <n-button v-if="error || layout?.sourceStatus === 'UNAVAILABLE'" text type="primary" @click="load">重试</n-button>
    </n-alert>
    <n-spin :show="loading">
      <n-collapse v-if="groups.length" v-model:expanded-names="openGroups" class="area-list">
        <n-collapse-item v-for="group in groups" :key="group.key" :name="group.key">
          <template #header>
            <div class="area-heading">
              <strong>{{ group.name }}</strong>
              <span>{{ group.machines.length }} 个机位<span v-if="group.assets.length"> · {{ group.assets.length }} 条资产</span></span>
              <span v-if="group.synced">{{ priceSummary(group.rates) }}</span>
            </div>
          </template>
          <template #header-extra>
            <n-button v-if="canEditArchive && group.localArea" text size="small" @click.stop="emit('edit', 'area', group.localArea)">编辑区域</n-button>
          </template>
          <details v-if="group.rates?.length" class="price-details">
            <summary>查看定价明细（{{ group.rates.length }}）</summary>
            <small v-if="group.ratesCapturedAt" class="rate-time">费率采集于 {{ displayTime(group.ratesCapturedAt) }}</small>
            <div class="area-table-wrap">
              <table class="area-table">
                <thead><tr><th>方式</th><th>会员或适用对象</th><th>时段</th><th>价格</th></tr></thead>
                <tbody>
                  <tr v-for="(rule, index) in group.rates" :key="index">
                    <td>{{ rule.name }}</td><td>{{ rule.memberType || '—' }}</td><td>{{ rule.period || '—' }}</td>
                    <td>{{ currency.format(rule.amount) }}<span v-if="rule.kind === 'HOURLY'"> / 小时</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
          <div v-if="group.machines.length" class="area-table-wrap">
            <table class="area-table">
              <thead><tr><th scope="col">机器号</th><th scope="col">关联硬件</th><th v-if="canManage" scope="col">操作</th></tr></thead>
              <tbody>
                <tr v-for="machine in group.machines" :key="machine">
                  <th scope="row" class="machine-number">{{ machine }}</th>
                  <td>
                    <div v-if="groupLinks(group, machine).length" class="hardware-tags">
                      <div v-for="link in groupLinks(group, machine)" :key="link.id" class="hardware-tag">
                        <span>{{ HARDWARE_TYPES[link.hardwareType] }} · {{ link.hardwareLabel }} <small>{{ link.hardwareNumber }}</small></span>
                        <n-popconfirm v-if="canManage" @positive-click="unlink(link)">
                          <template #trigger><n-button text :aria-label="'解除关联 ' + link.hardwareNumber" :disabled="Boolean(removingId)">×</n-button></template>
                          解除该硬件与 {{ machine }} 的关联？
                        </n-popconfirm>
                      </div>
                    </div>
                    <span v-else class="muted">未关联硬件</span>
                  </td>
                  <td v-if="canManage" class="machine-action">
                    <n-button v-if="!group.unmatched && !duplicateMachines.has(machine)" size="small" text type="primary"
                      :aria-label="'关联硬件 ' + machine" @click="selectMachine = machine">关联硬件</n-button>
                    <small v-else-if="duplicateMachines.has(machine)" class="muted">机器号重复</small>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <ul v-if="group.assets.length" class="manual-assets">
            <li v-for="asset in group.assets" :key="asset.id">
              <div><strong>{{ asset.name }}</strong><small>{{ asset.assetNo }} · {{ asset.category }} · {{ asset.quantity }} 件</small></div>
              <div v-if="canEditArchive" class="asset-actions">
                <n-button size="small" text @click="emit('edit', 'asset', asset)">编辑</n-button>
                <n-button size="small" text type="error" @click="emit('remove', 'asset', asset)">删除</n-button>
              </div>
            </li>
          </ul>
          <div v-if="!group.machines.length && !group.assets.length" class="empty-area">此区域暂无机位或资产</div>
          <n-button v-if="canEditArchive && group.localArea" text size="small" type="error"
            @click="emit('remove', 'area', group.localArea)">删除手工区域</n-button>
        </n-collapse-item>
      </n-collapse>
      <n-empty v-else-if="!loading" description="暂无区域设备" class="empty-area" />
    </n-spin>
    <v2-store-machine-hardware-picker v-if="selectMachine" :store-id="storeId" :machine="selectMachine"
      :linked-ids="layout?.links.map((link) => link.hardwareUnitId) ?? []" @close="selectMachine = ''" @assigned="onAssigned" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { HARDWARE_TYPES, type StoreMachineHardwareLink, type StoreMachineLayout, type StoreMachineRate } from '@bluecat/shared';
import type { V2StoreArchive } from '@/api/v2-master-data';
import { getStoreMachineLayout, removeStoreMachineHardware, syncStoreMachineLayout } from '@/api/v2-store-machine-layout';
import V2StoreMachineHardwarePicker from './V2StoreMachineHardwarePicker.vue';

type Area = V2StoreArchive['areas'][number];
type Asset = V2StoreArchive['assets'][number];
type Group = {
  key: string; name: string; machines: string[]; rates: StoreMachineRate[] | null;
  assets: Asset[]; localArea?: Area; synced?: boolean; unmatched?: boolean; ratesCapturedAt?: string | null;
};
const props = defineProps<{ storeId: string; areas: Area[]; assets: Asset[]; canManage: boolean; canEditArchive: boolean }>();
const emit = defineEmits<{
  add: [kind: 'area' | 'asset'];
  edit: [kind: 'area' | 'asset', row: Area | Asset];
  remove: [kind: 'area' | 'asset', row: Area | Asset];
}>();
const messages = useMessage();
const layout = ref<StoreMachineLayout>();
const error = ref('');
const loading = ref(false);
const syncing = ref(false);
const removingId = ref('');
const selectMachine = ref('');
const openGroups = ref<string[]>([]);
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
let version = 0;

const displayTime = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const capturedLabel = computed(() => layout.value?.capturedAt ? displayTime(layout.value.capturedAt) : '');
const sourceMessage = computed(() => {
  const status = layout.value?.sourceStatus;
  if (status === 'UNMAPPED') return '该门店尚未绑定 X 管家';
  if (status === 'EMPTY') return '尚无 X 管家区域与机位快照';
  if (status === 'UNAVAILABLE') return '暂时无法读取 X 管家区域与机位';
  return '';
});
const linksByMachine = computed(() => {
  const groups = new Map<string, StoreMachineHardwareLink[]>();
  for (const link of layout.value?.links ?? []) {
    groups.set(link.machineNumber, [...(groups.get(link.machineNumber) ?? []), link]);
  }
  return groups;
});
const machineCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const area of layout.value?.areas ?? []) {
    for (const number of area.machines) counts.set(number, (counts.get(number) ?? 0) + 1);
  }
  return counts;
});
const duplicateMachines = computed(() => new Set([...machineCounts.value].filter(([, n]) => n > 1).map(([number]) => number)));
const machineCount = computed(() => machineCounts.value.size);
const groups = computed(() => {
  const source = layout.value?.areas ?? [];
  const matched = new Set<string>();
  const result: Group[] = source.map((area) => {
    const candidates = props.areas.filter((row) => row.name.trim() === area.name.trim());
    const localArea = candidates.length === 1 && source.filter((row) => row.name.trim() === area.name.trim()).length === 1 ? candidates[0] : undefined;
    if (localArea) matched.add(localArea.id);
    return {
      key: 'source:' + area.areaId, name: area.name, machines: area.machines, rates: area.rates, localArea, synced: true,
      ratesCapturedAt: area.ratesCapturedAt,
      assets: localArea ? props.assets.filter((asset) => asset.area?.id === localArea.id) : []
    };
  });
  for (const area of props.areas) {
    if (matched.has(area.id)) continue;
    result.push({ key: 'local:' + area.id, name: area.name, machines: [], rates: null,
      assets: props.assets.filter((asset) => asset.area?.id === area.id), localArea: area });
  }
  const knownAreaIds = new Set(props.areas.map((area) => area.id));
  const otherAssets = props.assets.filter((asset) => !asset.area || !knownAreaIds.has(asset.area.id));
  const unmatched = [...linksByMachine.value.keys()].filter((number) => machineCounts.value.get(number) !== 1);
  if (otherAssets.length || unmatched.length) result.push({
    key: 'unmatched', name: '待归类设备', machines: unmatched, rates: null, assets: otherAssets, unmatched: true
  });
  return result;
});

function groupLinks(group: Group, machine: string) {
  if (!group.unmatched && duplicateMachines.value.has(machine)) return [];
  return linksByMachine.value.get(machine) ?? [];
}

function priceSummary(rates: StoreMachineRate[] | null) {
  if (rates === null) return '定价未采集';
  if (!rates.length) return '暂无定价';
  const hourly = rates.filter((rate) => rate.kind === 'HOURLY').map((rate) => rate.amount);
  if (!hourly.length) return `${rates.length} 条定价`;
  const min = Math.min(...hourly);
  const max = Math.max(...hourly);
  return min === max ? `${currency.format(min)} / 小时` : `${currency.format(min)}–${currency.format(max)} / 小时`;
}

async function load() {
  const current = ++version;
  loading.value = true;
  error.value = '';
  try {
    const result = await getStoreMachineLayout(props.storeId);
    if (current === version) layout.value = result;
  } catch (caught) {
    if (current === version) error.value = caught instanceof Error ? caught.message : '区域设备加载失败';
  } finally {
    if (current === version) loading.value = false;
  }
}

async function sync() {
  const storeId = props.storeId;
  const current = ++version;
  syncing.value = true;
  loading.value = false;
  error.value = '';
  try {
    const result = await syncStoreMachineLayout(storeId);
    if (current !== version) return;
    layout.value = result;
    if (result.sourceStatus === 'AVAILABLE') messages.success('区域设备快照已更新');
  } catch (caught) {
    if (current === version) error.value = caught instanceof Error ? caught.message : '同步失败';
  } finally {
    if (props.storeId === storeId) syncing.value = false;
  }
}

function onAssigned(link: StoreMachineHardwareLink) {
  if (layout.value && !layout.value.links.some((item) => item.id === link.id)) layout.value.links.push(link);
  messages.success('硬件已关联');
}

async function unlink(link: StoreMachineHardwareLink) {
  const storeId = props.storeId;
  removingId.value = link.id;
  try {
    await removeStoreMachineHardware(storeId, link.id);
    if (props.storeId === storeId && layout.value) layout.value.links = layout.value.links.filter((item) => item.id !== link.id);
    messages.success('已解除硬件关联');
  } catch (caught) {
    messages.error(caught instanceof Error ? caught.message : '解除关联失败');
  } finally {
    removingId.value = '';
  }
}

watch(() => props.storeId, () => {
  selectMachine.value = '';
  openGroups.value = [];
  syncing.value = false;
  layout.value = undefined;
  void load();
}, { immediate: true });
watch(groups, (next, old) => {
  const first = next.find((group) => group.machines.length || group.assets.length) ?? next[0];
  const nextKeys = new Set(next.map((group) => group.key));
  const remaining = openGroups.value.filter((key) => nextKeys.has(key));
  if (first && (!old?.length || (openGroups.value.length && !remaining.length))) {
    openGroups.value = [first.key];
  } else if (remaining.length !== openGroups.value.length) {
    openGroups.value = remaining;
  }
}, { immediate: true });
</script>

<style scoped>
.machine-layout { display: grid; gap: 12px; color: #1e3e5e; }
.layout-toolbar, .layout-actions, .area-heading, .asset-actions, .hardware-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.layout-toolbar { justify-content: space-between; }
.layout-toolbar small { display: block; margin-top: 4px; color: #5d7388; }
.area-list { border: 1px solid #dde8f1; border-radius: 8px; padding: 0 12px 4px; }
.area-heading { gap: 8px 14px; }
.area-heading span { font-weight: 400; color: #526c84; font-size: 12px; }
.area-table-wrap { overflow-x: auto; }
.area-table { width: 100%; border-collapse: collapse; color: #234463; font-size: 13px; }
.area-table th, .area-table td { padding: 8px; text-align: left; vertical-align: top; border-bottom: 1px solid #e7eef5; }
.area-table thead { background: #f1f6fb; white-space: nowrap; }
.machine-number { white-space: nowrap; width: 98px; }
.machine-action { width: 98px; white-space: nowrap; }
.hardware-tag { display: inline-flex; align-items: center; gap: 6px; border-radius: 4px; background: #e9f2fc; padding: 3px 7px; overflow-wrap: anywhere; }
.hardware-tag small, .muted { color: #526c84; }
.price-details { border: 1px solid #deebf5; border-radius: 5px; margin-bottom: 10px; }
.price-details summary { padding: 7px 8px; cursor: pointer; color: #225780; }
.rate-time { display: inline-block; padding: 0 8px 6px; color: #526c84; }
.manual-assets li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 8px; border-bottom: 1px solid #e7eef5; }
.manual-assets small { display: block; color: #526c84; }
.empty-area { padding: 16px 8px; color: #526c84; }
</style>
