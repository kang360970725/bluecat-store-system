<template>
  <section class="machine-layout" aria-label="区域设备">
    <header class="layout-toolbar">
      <div>
        <strong>区域设备</strong>
        <small v-if="layout?.capturedAt">{{ machineCount }} 个机位 · X 管家快照 {{ capturedLabel }}</small>
      </div>
      <div class="layout-actions">
        <n-button size="small" secondary :disabled="loading || exporting || (!groups.length && !inventoryGroups.size)" :loading="exporting" @click="exportAssets">导出资产</n-button>
        <n-button v-if="canManage" size="small" secondary :loading="syncing"
          :disabled="layout?.sourceStatus === 'UNMAPPED' || hardwareSaving" @click="sync">同步区域与机位</n-button>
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
              <span v-if="group.isRoom" class="room-summary">蓝猫整间 {{ memberRate(group.roomRates, 'HOURLY') }} · 包时 {{ memberRate(group.roomRates, 'PACKAGE') }}</span>
              <span v-else-if="group.synced">{{ priceSummary(group.rates) }}</span>
            </div>
          </template>
          <template #header-extra>
            <div class="layout-actions">
              <n-button v-if="canManage && group.sourceAreaId && group.machines.length" text size="small" type="primary"
                :disabled="hardwareSaving || syncing" @click.stop="openAreaPreset(group)">整区配置</n-button>
              <n-button v-if="canEditArchive && group.localArea" text size="small" @click.stop="emit('edit', 'area', group.localArea)">编辑区域</n-button>
            </div>
          </template>
          <section v-if="areaPreset?.key === group.key" class="area-preset" :aria-label="group.name + '整区配置'">
            <div class="preset-heading">
              <strong>整区配置</strong>
              <n-button text size="small" :disabled="hardwareSaving" @click="closeAreaPreset">收起</n-button>
            </div>
            <label class="preset-overwrite">
              <n-switch v-model:value="replaceExisting" size="small" :disabled="hardwareSaving" aria-label="统一已有型号" />
              统一已有型号
            </label>
            <p>{{ replaceExisting ? '选中型号即应用到整区。已有同型号保留，其他型号会被更换。' : '选中型号即补齐整区空项，保留已有配置。' }}</p>
            <div class="preset-parts">
              <button v-for="slot in hardwareSlots" :key="slot.label" type="button" class="preset-part"
                :disabled="hardwareSaving || syncing" :aria-label="'整区 ' + slot.label"
                :aria-expanded="Boolean(selection && selection.areaId === group.sourceAreaId && selection.slot.label === slot.label)"
                @click="openAreaPicker($event, group, slot)">
                <strong>{{ slot.label }}</strong>
                <small>已配置 {{ areaSlotCount(group, slot) }}/{{ group.machines.length }}</small>
              </button>
            </div>
          </section>
          <details v-if="group.details?.length" class="price-details">
            <summary>查看定价明细（{{ group.details.length }}）</summary>
            <small v-if="group.ratesCapturedAt" class="rate-time">费率采集于 {{ displayTime(group.ratesCapturedAt) }}</small>
            <div class="area-table-wrap">
              <table class="area-table">
                <thead><tr><th>方式</th><th>会员或适用对象</th><th>时段</th><th>价格</th></tr></thead>
                <tbody>
                  <tr v-for="(rule, index) in group.details" :key="index">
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
              <span>蓝猫费率</span>
              <span v-for="slot in hardwareSlots" :key="slot.label">{{ slot.label }}</span>
            </div>
            <ul class="configuration-list" :aria-label="group.name + '机位配置'">
              <li v-for="machine in group.machines" :key="machine" class="configuration-row">
                <div class="seat">
                  <strong>{{ machine }}</strong>
                  <small v-if="layout?.assetCodes?.[machine]" class="machine-asset-code"
                    :title="layout.assetCodes[machine]">{{ layout.assetCodes[machine] }}</small>
                  <small v-if="!group.unmatched && duplicateMachines.has(machine)">机器号重复</small>
                </div>
                <div class="machine-rate" :title="memberRateDetails(group.details)">
                  <small class="mobile-rate-label">蓝猫费率</small>
                  <div v-if="group.isRoom" class="rate-pair room-price">
                    <strong>整间 {{ memberRate(group.roomRates, 'HOURLY') }}</strong>
                    <span>包时 {{ memberRate(group.roomRates, 'PACKAGE') }}</span>
                  </div>
                  <div class="rate-pair">
                    <span>单机 {{ memberRate(group.rates, 'HOURLY') }}</span>
                    <span>包时 {{ memberRate(group.rates, 'PACKAGE') }}</span>
                  </div>
                </div>
                <div v-for="slot in slotsForMachine(group, machine)" :key="slot.label" class="configuration-slot">
                  <small class="slot-label">{{ slot.label }}</small>
                  <component :is="(slot.links.length || (canManage && canAssign(group, machine))) ? 'button' : 'div'"
                    type="button" class="hardware-slot" :class="{ 'slot-filled': slot.links.length }"
                    :disabled="hardwareSaving || syncing"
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
      <n-empty v-else-if="!loading && !inventoryGroups.size" description="暂无区域设备" class="empty-area" />
      <details v-for="[section, assets] in inventoryGroups" :key="section" class="price-details store-inventory">
        <summary>{{ section }}（{{ assets.length }} 件）</summary>
        <ul class="manual-assets">
          <li v-for="asset in assets" :key="asset.code">
            <div><strong>{{ asset.label }}</strong><small>{{ asset.code }} · {{ HARDWARE_TYPES[asset.type] }}</small></div>
          </li>
        </ul>
      </details>
    </n-spin>
    <n-popover v-if="selection" :show="true" trigger="manual" placement="bottom-start" :show-arrow="false"
      :x="pickerAnchor.x" :y="pickerAnchor.y" :width="pickerAnchor.width" :flip="true"
      @clickoutside="onPickerOutside">
      <v2-store-machine-hardware-picker :key="selection.key" :store-id="storeId" :machine="selection.machine"
        :area-id="selection.areaId" :replace-existing="replaceExisting" :label="selection.slot.label" :types="selection.slot.types"
        :can-assign="selection.canAssign" :can-manage="canManage" :links="selectedLinks" :linked-ids="linkedIds"
        @busy="hardwareSaving = $event" @close="closePicker" @assigned="onAssigned" @removed="onRemoved" @applied="onAreaApplied" />
    </n-popover>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NPopover, useMessage } from 'naive-ui';
import { HARDWARE_TYPES, type StoreAreaHardwareResult, type HardwareType, type StoreMachineHardwareLink, type StoreMachineLayout, type StoreMachineRate } from '@bluecat/shared';
import type { V2StoreArchive } from '@/api/v2-master-data';
import { getStoreMachineLayout, syncStoreMachineLayout } from '@/api/v2-store-machine-layout';
import V2StoreMachineHardwarePicker from './V2StoreMachineHardwarePicker.vue';

type Area = V2StoreArchive['areas'][number];
type Asset = V2StoreArchive['assets'][number];
type Group = {
  key: string; sourceAreaId?: string; name: string; machines: string[]; rates: StoreMachineRate[] | null;
  isRoom?: boolean | null; roomRates?: StoreMachineRate[] | null; details?: StoreMachineRate[];
  assets: Asset[]; localArea?: Area; synced?: boolean; unmatched?: boolean; ratesCapturedAt?: string | null;
};
const props = defineProps<{ storeId: string; storeName?: string; areas: Area[]; assets: Asset[]; canManage: boolean; canEditArchive: boolean }>();
const emit = defineEmits<{
  add: [kind: 'area' | 'asset'];
  edit: [kind: 'area' | 'asset', row: Area | Asset];
  remove: [kind: 'area' | 'asset', row: Area | Asset];
}>();
const messages = useMessage();
const layout = ref<StoreMachineLayout>();
const error = ref('');
const loading = ref(false);
const exporting = ref(false);
const syncing = ref(false);
type HardwareSlot = { label: string; types: HardwareType[] };
const mainTypes: HardwareType[] = ['MONITOR', 'CPU', 'GPU', 'MEMORY', 'MOTHERBOARD', 'POWER_SUPPLY', 'COOLER', 'CLOUD_PC', 'MONITOR_ARM'];
const hardwareSlots: HardwareSlot[] = [
  ...mainTypes.map((type) => ({ label: HARDWARE_TYPES[type], types: [type] })),
  { label: '其他配件', types: ['STORAGE', 'CASE', 'KEYBOARD', 'MOUSE', 'HEADSET', 'MOUSE_PAD', 'CHAIR', 'OTHER'] }
];
const selection = ref<{ key: string; machine?: string; areaId?: string; groupKey: string; slot: HardwareSlot; canAssign: boolean }>();
const pickerAnchor = ref({ x: 0, y: 0, width: 300 });
let pickerTrigger: HTMLElement | undefined;
const hardwareSaving = ref(false);
const areaPreset = ref<Group>();
const replaceExisting = ref(false);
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
const inventoryGroups = computed(() => {
  const groups = new Map<string, NonNullable<StoreMachineLayout['inventoryAssets']>>();
  const activeCodes = new Set(layout.value?.links.map((link) => link.hardwareNumber));
  for (const item of layout.value?.inventoryAssets ?? []) {
    if (activeCodes.has(item.code)) continue;
    const assets = groups.get(item.section) ?? [];
    assets.push(item);
    groups.set(item.section, assets);
  }
  return groups;
});
const selectedLinks = computed(() => {
  const current = selection.value;
  if (!current?.machine) return [];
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
      ratesCapturedAt: area.ratesCapturedAt, isRoom: area.isRoom, roomRates: area.roomRates,
      details: area.isRoom ? [
        ...(area.roomRates ?? []).map(rate => ({ ...rate, name: '整间 · ' + rate.name })),
        ...(area.rates ?? []).map(rate => ({ ...rate, name: '单机 · ' + rate.name }))
      ] : area.rates ?? [],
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

function areaSlotCount(group: Group, slot: HardwareSlot) {
  return group.machines.filter((machine) =>
    linksByMachine.value.get(machine)?.some((link) => slot.types.includes(link.hardwareType))
  ).length;
}

function updateOpenGroups(names: string | number | Array<string | number> | null) {
  if (hardwareSaving.value) return;
  openGroups.value = Array.isArray(names) ? names.map(String) : (names === null ? [] : [String(names)]);
  if (selection.value && !openGroups.value.includes(selection.value.groupKey)) closePicker(false);
}

function updatePickerAnchor() {
  if (!pickerTrigger || !selection.value) return;
  const bounds = pickerTrigger.getBoundingClientRect();
  if (bounds.bottom <= 0 || bounds.top >= window.innerHeight || !pickerTrigger.isConnected) {
    if (!hardwareSaving.value) closePicker(false);
    return;
  }
  const width = Math.min(340, window.innerWidth - 20);
  pickerAnchor.value = { x: Math.max(10, Math.min(bounds.left, window.innerWidth - width - 10)), y: bounds.bottom, width };
}

function openSelection(event: MouseEvent, target: NonNullable<typeof selection.value>) {
  if (hardwareSaving.value || syncing.value) return;
  if (selection.value?.key === target.key) {
    closePicker();
    return;
  }
  pickerTrigger = event.currentTarget as HTMLElement;
  selection.value = target;
  updatePickerAnchor();
}

function openPicker(event: MouseEvent, group: Group, machine: string, slot: HardwareSlot & { links: StoreMachineHardwareLink[] }) {
  const editable = props.canManage && canAssign(group, machine);
  if (!slot.links.length && !editable) return;
  openSelection(event, { key: JSON.stringify([group.key, machine, slot.label]), machine, groupKey: group.key, slot, canAssign: editable });
}

function openAreaPicker(event: MouseEvent, group: Group, slot: HardwareSlot) {
  if (!group.sourceAreaId) return;
  openSelection(event, { key: JSON.stringify([group.key, slot.label]), areaId: group.sourceAreaId, groupKey: group.key, slot, canAssign: true });
}

function closePicker(restoreFocus = true) {
  const trigger = pickerTrigger;
  selection.value = undefined;
  pickerTrigger = undefined;
  if (restoreFocus) void nextTick(() => trigger?.focus({ preventScroll: true }));
}

function onPickerOutside(event: MouseEvent) {
  if (!hardwareSaving.value && !pickerTrigger?.contains(event.target as Node)) closePicker(false);
}

function closeAreaPreset() {
  if (selection.value?.areaId) closePicker(false);
  areaPreset.value = undefined;
}

function openAreaPreset(group: Group) {
  if (hardwareSaving.value) return;
  if (areaPreset.value?.key === group.key && openGroups.value.includes(group.key)) {
    closeAreaPreset();
    return;
  }
  closePicker(false);
  areaPreset.value = group;
  replaceExisting.value = false;
  if (!openGroups.value.includes(group.key)) openGroups.value = [...openGroups.value, group.key];
}

function onAreaApplied(result: StoreAreaHardwareResult) {
  if (layout.value) {
    const updated = new Set([...result.links.map((link) => link.id), ...(result.removedLinkIds ?? [])]);
    layout.value.links = [...layout.value.links.filter((link) => !updated.has(link.id)), ...result.links];
  }
  if (result.links.length) messages.success(`已为 ${result.machineCount} 个机位分配 ${result.links.length} 件硬件`);
  else messages.info('该区域的配置已符合本次选择');
}

onMounted(() => {
  window.addEventListener('resize', updatePickerAnchor);
  window.addEventListener('scroll', updatePickerAnchor, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', updatePickerAnchor);
  window.removeEventListener('scroll', updatePickerAnchor, true);
});

function blueCatRates(rates: StoreMachineRate[] | null | undefined) {
  return (rates ?? []).filter((rate) => rate.memberType.trim() === '蓝猫');
}

function memberRate(rates: StoreMachineRate[] | null | undefined, kind: StoreMachineRate['kind']) {
  const amounts = blueCatRates(rates).filter((rate) => rate.kind === kind).map((rate) => rate.amount);
  if (!amounts.length) return '—';
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  return (min === max ? currency.format(min) : `${currency.format(min)}–${currency.format(max)}`) +
    (kind === 'HOURLY' ? '/时' : '');
}

function memberRateDetails(rates: StoreMachineRate[] | null | undefined) {
  return blueCatRates(rates).map((rate) => `${rate.name} ${rate.period} ${currency.format(rate.amount)}`).join('；') || '暂无蓝猫费率';
}

function csvCell(value: string | number) {
  const raw = String(value);
  const safe = /^[=+@-]/.test(raw.trimStart()) || [9, 10, 13].includes(raw.charCodeAt(0)) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

async function exportAssets() {
  if (exporting.value) return;
  const storeId = props.storeId;
  exporting.value = true;
  try {
    const fresh = await getStoreMachineLayout(storeId);
    if (props.storeId !== storeId) return;
    if (fresh.inventoryAvailable === false || fresh.sourceStatus === 'UNAVAILABLE') {
      messages.warning('资产数据暂未完整加载，请稍后重试导出');
      return;
    }
    layout.value = fresh;
    downloadAssets();
  } catch (caught) {
    messages.error(caught instanceof Error ? caught.message : '资产导出失败');
  } finally {
    exporting.value = false;
  }
}

function downloadAssets() {
  const rows: (string | number)[][] = [['区域', '机器号', '机位资产编码', '硬件资产编码', '分类', '型号或名称', '数量', '蓝猫单机费率', '蓝猫单机包时', '蓝猫单机时段', '蓝猫整间费率', '蓝猫整间包时', '蓝猫整间时段']];
  for (const group of groups.value) {
    for (const machine of group.machines) {
      const links = group.unmatched || canAssign(group, machine) ? linksByMachine.value.get(machine) ?? [] : [];
      const rateColumns = [memberRate(group.rates, 'HOURLY'), memberRate(group.rates, 'PACKAGE'), memberRateDetails(group.rates),
        ...(group.isRoom ? [memberRate(group.roomRates, 'HOURLY'), memberRate(group.roomRates, 'PACKAGE'), memberRateDetails(group.roomRates)] : ['', '', ''])];
      const seatColumns = [group.name, machine, layout.value?.assetCodes?.[machine] ?? ''];
      if (!links.length) rows.push([...seatColumns, '', '机位', '', '', ...rateColumns]);
      for (const link of links) rows.push([...seatColumns, link.hardwareNumber, HARDWARE_TYPES[link.hardwareType], link.hardwareLabel, 1, ...rateColumns]);
    }
    for (const asset of group.assets) rows.push([group.name, '', '', asset.assetNo, asset.category, asset.name, asset.quantity, '', '', '', '', '', '']);
  }
  for (const [section, assets] of inventoryGroups.value) {
    for (const asset of assets) rows.push([section, '', '', asset.code, HARDWARE_TYPES[asset.type], asset.label, 1, '', '', '', '', '', '']);
  }
  const blob = new Blob(['\ufeff', rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${props.storeName || '门店'}资产清单.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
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
  areaPreset.value = undefined;
  replaceExisting.value = false;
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
.preset-overwrite { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; }
.preset-parts { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0; }
.preset-part { background: #fff; border: 1px solid #dce8f3; border-radius: 6px; padding: 6px 8px; text-align: left; cursor: pointer; color: #22496e; }
.preset-part strong, .preset-part small { display: block; }
.preset-part small { color: #536d88; font-size: 11px; margin-top: 2px; }
.preset-part:not(:disabled):hover, .preset-part[aria-expanded="true"] { border-color: #93b6dc; background: #f6faff; }
.area-preset :deep(.n-alert) { margin-top: 8px; }
.configuration { container: seat-configuration / inline-size; margin-bottom: 10px; }
.configuration-head, .configuration-row {
  display: grid;
  grid-template-columns: minmax(83px, .88fr) minmax(116px, 1.3fr) repeat(3, minmax(0, 1.23fr)) repeat(7, minmax(0, 1fr));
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
.seat .machine-asset-code { color: #526c84; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.machine-rate { display: grid; align-content: center; min-width: 0; gap: 2px; font-size: 11px; line-height: 1.3; color: #355e80; font-variant-numeric: tabular-nums; }
.rate-pair { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.room-price { color: #16588f; padding-bottom: 4px; border-bottom: 1px solid #d4e2f0; margin-bottom: 2px; }
.area-heading .room-summary { color: #16588f; font-weight: 600; }
.mobile-rate-label { display: none; }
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
  .machine-rate { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 2px; }
  .room-price { border: 0; padding: 0; margin: 0; }
  .mobile-rate-label { display: inline; }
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
