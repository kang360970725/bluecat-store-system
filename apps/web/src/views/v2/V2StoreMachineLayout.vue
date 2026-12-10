<template>
  <section class="machine-layout" aria-label="区域设备">
    <header class="layout-toolbar">
      <div>
        <strong>区域设备</strong>
        <small v-if="layout?.capturedAt">{{ machineCount }} 个机位 · X 管家快照 {{ capturedLabel }}</small>
      </div>
      <div class="layout-actions">
        <n-button v-if="canManage" size="small" secondary :loading="syncing"
          :disabled="layout?.sourceStatus === 'UNMAPPED' || hardwareSaving || areaApplying" @click="sync">同步区域与机位</n-button>
        <n-button v-if="canEditArchive" size="small" secondary @click="emit('add', 'area')">新增区域</n-button>
        <n-button v-if="canEditArchive" size="small" secondary @click="emit('add', 'asset')">新增设备</n-button>
      </div>
    </header>
    <n-alert v-if="error || sourceMessage" :type="error ? 'error' : 'info'" :bordered="false">
      {{ error || sourceMessage }}
      <n-button v-if="error || layout?.sourceStatus === 'UNAVAILABLE'" text type="primary" @click="load">重试</n-button>
    </n-alert>
    <n-spin :show="loading">
      <n-collapse v-if="groups.length" :expanded-names="openGroups" @update:expanded-names="updateOpenGroups" class="area-list">
        <n-collapse-item v-for="group in groups" :key="group.key" :name="group.key">
          <template #header>
            <div class="area-heading">
              <strong>{{ group.name }}</strong>
              <span>{{ group.machines.length }} 个机位<span v-if="group.assets.length"> · {{ group.assets.length }} 条资产</span></span>
              <span v-if="group.synced">{{ priceSummary(group.rates) }}</span>
            </div>
          </template>
          <template #header-extra>
            <div class="layout-actions">
              <n-button v-if="canManage && group.sourceAreaId && group.machines.length" text size="small" type="primary"
                :disabled="hardwareSaving || syncing" @click.stop="openAreaPreset(group)">应用通用配置</n-button>
              <n-button v-if="canEditArchive && group.localArea" text size="small" @click.stop="emit('edit', 'area', group.localArea)">编辑区域</n-button>
            </div>
          </template>
          <section v-if="areaPreset?.key === group.key" class="area-preset" :aria-label="group.name + '通用配置'">
            <div class="preset-heading">
              <strong>按样板机位应用</strong>
              <n-button text size="small" :disabled="areaApplying" @click="areaPreset = undefined">收起</n-button>
            </div>
            <p>只补齐本区域的空白硬件类型，每台机位分配同型号的独立设备。</p>
            <div class="preset-controls">
              <n-select v-model:value="presetSource" :options="presetSources" filterable clearable
                placeholder="选择已配置的样板机位" :disabled="areaApplying" aria-label="通用配置样板机位" />
              <n-button size="small" type="primary" :loading="areaApplying"
                :disabled="!presetSource || areaApplying" @click="applyAreaPreset(group)">一键应用</n-button>
            </div>
            <div v-if="presetLinks.length" class="preset-parts">
              <span v-for="link in presetLinks" :key="link.id">{{ HARDWARE_TYPES[link.hardwareType] }} · {{ link.hardwareLabel }}</span>
            </div>
            <p v-if="!presetSources.length">请先为任意一台机位关联硬件，作为样板。</p>
            <n-alert v-if="areaError" type="warning" :bordered="false">{{ areaError }}</n-alert>
          </section>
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
          <div v-if="group.machines.length" class="configuration">
            <div class="configuration-head">
              <span>机位</span>
              <span v-for="slot in hardwareSlots" :key="slot.label">{{ slot.label }}</span>
            </div>
            <ul class="configuration-list" :aria-label="group.name + '机位配置'">
              <li v-for="machine in group.machines" :key="machine" class="configuration-row">
                <div class="seat">
                  <strong>{{ machine }}</strong>
                  <small v-if="!group.unmatched && duplicateMachines.has(machine)">机器号重复</small>
                </div>
                <div v-for="slot in slotsForMachine(group, machine)" :key="slot.label" class="configuration-slot">
                  <small class="slot-label">{{ slot.label }}</small>
                  <component :is="(slot.links.length || (canManage && canAssign(group, machine))) ? 'button' : 'div'"
                    type="button" class="hardware-slot" :class="{ 'slot-filled': slot.links.length }"
                    :disabled="hardwareSaving || areaApplying || syncing"
                    :aria-expanded="selection?.groupKey === group.key && selection.machine === machine && selection.slot.label === slot.label"
                    :aria-label="slot.links.length ? machine + ' ' + slot.label + '，查看已关联硬件' :
                      (canManage && canAssign(group, machine) ? machine + ' ' + slot.label + '，选择硬件' : undefined)"
                    :title="slot.links.map((link) => link.hardwareLabel + ' · ' + link.hardwareNumber).join('、') || undefined"
                    @click="openPicker($event, group, machine, slot)">
                    <template v-if="slot.links.length">
                      <strong>{{ slot.links[0].hardwareLabel }}</strong>
                      <small>{{ slot.links.length === 1 ? slot.links[0].hardwareNumber : '共 ' + slot.links.length + ' 件' }}</small>
                    </template>
                    <span v-else>{{ canManage && canAssign(group, machine) ? '＋ 选择' : '—' }}</span>
                  </component>
                </div>
                <v2-store-machine-hardware-picker
                  v-if="selection?.groupKey === group.key && selection.machine === machine" :key="selection.slot.label"
                  :store-id="storeId" :machine="machine" :label="selection.slot.label" :types="selection.slot.types"
                  :can-assign="selection.canAssign" :can-manage="canManage" :links="selectedLinks" :linked-ids="linkedIds"
                  @busy="hardwareSaving = $event" @close="closePicker" @assigned="onAssigned" @removed="onRemoved" />
              </li>
            </ul>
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
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { HARDWARE_TYPES, type HardwareType, type StoreMachineHardwareLink, type StoreMachineLayout, type StoreMachineRate } from '@bluecat/shared';
import type { V2StoreArchive } from '@/api/v2-master-data';
import { applyStoreAreaHardware, getStoreMachineLayout, syncStoreMachineLayout } from '@/api/v2-store-machine-layout';
import { NSelect } from '@/components/Select';
import V2StoreMachineHardwarePicker from './V2StoreMachineHardwarePicker.vue';

type Area = V2StoreArchive['areas'][number];
type Asset = V2StoreArchive['assets'][number];
type Group = {
  key: string; sourceAreaId?: string; name: string; machines: string[]; rates: StoreMachineRate[] | null;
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
type HardwareSlot = { label: string; types: HardwareType[] };
const mainTypes: HardwareType[] = ['MONITOR', 'CPU', 'GPU', 'MEMORY', 'MOTHERBOARD', 'POWER_SUPPLY', 'COOLER', 'CLOUD_PC', 'MONITOR_ARM'];
const hardwareSlots: HardwareSlot[] = [
  ...mainTypes.map((type) => ({ label: HARDWARE_TYPES[type], types: [type] })),
  { label: '其他配件', types: ['STORAGE', 'CASE', 'OTHER'] }
];
const selection = ref<{ machine: string; groupKey: string; slot: HardwareSlot; canAssign: boolean }>();
let pickerTrigger: HTMLElement | undefined;
const hardwareSaving = ref(false);
const areaApplying = ref(false);
const areaPreset = ref<Group>();
const presetSource = ref<string | null>(null);
const lastPresetSource = ref<string | null>(null);
const areaError = ref('');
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
const linkedIds = computed(() => layout.value?.links.map((link) => link.hardwareUnitId) ?? []);
const presetLinks = computed(() => presetSource.value ? linksByMachine.value.get(presetSource.value) ?? [] : []);
const selectedLinks = computed(() => {
  const current = selection.value;
  if (!current) return [];
  return (linksByMachine.value.get(current.machine) ?? []).filter((link) => current.slot.types.includes(link.hardwareType));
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
      key: 'source:' + area.areaId, sourceAreaId: area.areaId, name: area.name, machines: area.machines, rates: area.rates, localArea, synced: true,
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

function canAssign(group: Group, machine: string) {
  return !group.unmatched && !duplicateMachines.value.has(machine);
}

function slotsForMachine(group: Group, machine: string) {
  const links = canAssign(group, machine) || group.unmatched ? linksByMachine.value.get(machine) ?? [] : [];
  return hardwareSlots.map((slot) => ({ ...slot, links: links.filter((link) => slot.types.includes(link.hardwareType)) }));
}

const presetSources = computed(() =>
  groups.value.filter((group) => group.sourceAreaId).flatMap((group) =>
    group.machines.filter((machine) => canAssign(group, machine) && linksByMachine.value.has(machine)).map((machine) =>
      ({ value: machine, label: `${group.name} · 机位 ${machine} · ${linksByMachine.value.get(machine)?.length ?? 0} 件` }))
  )
);

function updateOpenGroups(names: string | number | Array<string | number> | null) {
  if (hardwareSaving.value || areaApplying.value) return;
  openGroups.value = Array.isArray(names) ? names.map(String) : (names === null ? [] : [String(names)]);
  if (selection.value && !openGroups.value.includes(selection.value.groupKey)) selection.value = undefined;
}

function openPicker(event: MouseEvent, group: Group, machine: string, slot: HardwareSlot & { links: StoreMachineHardwareLink[] }) {
  if (hardwareSaving.value || syncing.value || areaApplying.value) return;
  const editable = props.canManage && canAssign(group, machine);
  if (!slot.links.length && !editable) return;
  if (selection.value?.groupKey === group.key && selection.value.machine === machine && selection.value.slot.label === slot.label) {
    closePicker();
    return;
  }
  pickerTrigger = event.currentTarget as HTMLElement;
  selection.value = { machine, groupKey: group.key, slot, canAssign: editable };
}

function closePicker() {
  selection.value = undefined;
  const trigger = pickerTrigger;
  pickerTrigger = undefined;
  void nextTick(() => trigger?.focus());
}

function openAreaPreset(group: Group) {
  if (areaApplying.value || hardwareSaving.value) return;
  if (areaPreset.value?.key === group.key && openGroups.value.includes(group.key)) {
    areaPreset.value = undefined;
    return;
  }
  areaPreset.value = group;
  presetSource.value = presetSources.value.find((option) => option.value === lastPresetSource.value)?.value ??
    (presetSources.value.length === 1 ? presetSources.value[0].value : null);
  areaError.value = '';
  if (!openGroups.value.includes(group.key)) openGroups.value = [...openGroups.value, group.key];
}

async function applyAreaPreset(group: Group) {
  if (!group.sourceAreaId || !presetSource.value || areaApplying.value || hardwareSaving.value) return;
  const storeId = props.storeId;
  const source = presetSource.value;
  areaApplying.value = true;
  areaError.value = '';
  try {
    const result = await applyStoreAreaHardware(storeId, group.sourceAreaId, source);
    if (storeId !== props.storeId) return;
    lastPresetSource.value = source;
    if (layout.value) {
      const updated = new Set(result.links.map((link) => link.id));
      layout.value.links = [...layout.value.links.filter((link) => !updated.has(link.id)), ...result.links];
    }
    if (result.links.length) {
      areaPreset.value = undefined;
      messages.success(`已为 ${result.machineCount} 个机位分配 ${result.links.length} 件硬件`);
    } else {
      messages.info('本区域没有需要补齐的机位配置');
    }
  } catch (caught) {
    if (storeId === props.storeId) areaError.value = caught instanceof Error ? caught.message : '应用通用配置失败';
  } finally {
    if (storeId === props.storeId) areaApplying.value = false;
  }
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

function onAssigned(link: StoreMachineHardwareLink, replacedId?: string) {
  if (layout.value) {
    const links = layout.value.links.filter((item) => item.id !== replacedId && item.id !== link.id);
    layout.value.links = [...links, link];
  }
  messages.success(replacedId ? '硬件已更换' : '硬件已关联');
}

function onRemoved(id: string) {
  if (layout.value) layout.value.links = layout.value.links.filter((item) => item.id !== id);
  messages.success('已解除硬件关联');
}

watch(() => props.storeId, () => {
  selection.value = undefined;
  pickerTrigger = undefined;
  hardwareSaving.value = false;
  areaApplying.value = false;
  areaPreset.value = undefined;
  lastPresetSource.value = null;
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
.machine-layout { display: grid; min-width: 0; gap: 12px; color: #1e3e5e; }
.layout-toolbar, .layout-actions, .area-heading, .asset-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.layout-toolbar { justify-content: space-between; }
.layout-toolbar small { display: block; margin-top: 4px; color: #5d7388; }
.area-list { border: 1px solid #dde8f1; border-radius: 8px; padding: 0 12px 4px; }
.area-heading { gap: 8px 14px; }
.area-heading span { font-weight: 400; color: #526c84; font-size: 12px; }
.area-table-wrap { overflow-x: auto; }
.area-table { width: 100%; border-collapse: collapse; color: #234463; font-size: 13px; }
.area-table th, .area-table td { padding: 8px; text-align: left; vertical-align: top; border-bottom: 1px solid #e7eef5; }
.area-table thead { background: #f1f6fb; white-space: nowrap; }
.area-preset { padding: 12px; margin-bottom: 10px; border-radius: 8px; background: #edf4fc; }
.preset-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.area-preset p { margin: 6px 0; color: #466783; font-size: 12px; }
.preset-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; max-width: 560px; }
.preset-parts { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0; }
.preset-parts span { background: #fff; border-radius: 4px; padding: 3px 6px; max-width: 100%; overflow-wrap: anywhere; font-size: 12px; }
.area-preset :deep(.n-alert) { margin-top: 8px; }
.configuration { container: seat-configuration / inline-size; margin-bottom: 10px; }
.configuration-head, .configuration-row {
  display: grid;
  grid-template-columns: minmax(57px, .62fr) repeat(3, minmax(0, 1.23fr)) repeat(7, minmax(0, 1fr));
  align-items: stretch;
  gap: 6px;
}
.configuration-head { color: #52667e; padding: 7px 9px; font-size: 12px; font-weight: 600; }
.configuration-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.configuration-row {
  padding: 8px;
  background: #f4f7fa;
  border: 1px solid #e4ecf4;
  border-radius: 8px;
}
.seat { display: flex; flex-direction: column; justify-content: center; padding-left: 2px; overflow-wrap: anywhere; }
.seat strong { color: #183653; font-size: 15px; font-variant-numeric: tabular-nums; }
.seat small { color: #805924; font-size: 11px; }
.configuration-slot { min-width: 0; }
.slot-label { display: none; }
.hardware-slot {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  min-height: 42px;
  height: 100%;
  padding: 5px 6px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: #536d88;
  text-align: left;
  font-size: 12px;
  line-height: 1.3;
}
button.hardware-slot { cursor: pointer; }
button.hardware-slot:hover { background: #ebf3ff; border-color: #9dbce0; color: #164f87; }
button.hardware-slot:focus-visible { outline: 2px solid #2567aa; outline-offset: 1px; }
.slot-filled { background: #e6effb; border-color: #d6e4f5; color: #1a4f7d; }
.hardware-slot strong, .hardware-slot small { display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hardware-slot small { color: #476682; font-size: 10px; }
@container seat-configuration (max-width: 840px) {
  .configuration-head { display: none; }
  .configuration-row { grid-template-columns: repeat(5, minmax(0, 1fr)); row-gap: 8px; }
  .seat { grid-column: 1 / -1; flex-direction: row; align-items: center; justify-content: flex-start; gap: 8px; }
  .slot-label { display: block; margin: 0 0 3px 2px; color: #52667e; font-size: 11px; }
  .hardware-slot { height: auto; }
  .hardware-slot:not(.slot-filled):not(:hover):not(:focus-visible) { border-color: #e2e9f1; }
}
@container seat-configuration (max-width: 510px) {
  .configuration-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.price-details { border: 1px solid #deebf5; border-radius: 5px; margin-bottom: 10px; }
.price-details summary { padding: 7px 8px; cursor: pointer; color: #225780; }
.rate-time { display: inline-block; padding: 0 8px 6px; color: #526c84; }
.manual-assets li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 8px; border-bottom: 1px solid #e7eef5; }
.manual-assets small { display: block; color: #526c84; }
.empty-area { padding: 16px 8px; color: #526c84; }
</style>
