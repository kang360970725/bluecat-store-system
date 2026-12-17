<template>
  <n-modal :show="true" preset="card" title="编辑硬件记录" style="--bc-modal-width: 580px"
    :mask-closable="false" :closable="!saving" :close-on-esc="!saving" @update:show="(show: boolean) => !show && emit('close')">
    <form id="hardware-unit-form" @submit.prevent="save">
      <div class="unit-identity">
        <strong>{{ unit.brand }} {{ unit.model }}</strong>
        <span>{{ unit.assetNumber }} · {{ unit.purchasedOn || "采购日期待补" }}</span>
      </div>
      <div class="unit-grid">
        <label>序列号<n-input v-model:value="serialNumber" :input-props="{ 'aria-label': '序列号' }" :maxlength="120" /></label>
        <label>估值周期（月）<n-input-number v-model:value="lifeMonths" :input-props="{ 'aria-label': '估值周期（月）' }" :min="1" :max="180" :precision="0" :show-button="false" /></label>
        <label>期末残值率（%）<n-input-number v-model:value="residualPercent" :input-props="{ 'aria-label': '期末残值率（%）' }" :min="0" :max="100" :precision="2" :show-button="false" /></label>
        <label>备注<n-input v-model:value="notes" :input-props="{ 'aria-label': '备注' }" :maxlength="400" /></label>
      </div>
      <v2-hardware-partner-fields :partners="partners" v-model:manufacturer-id="manufacturerId" v-model:supplier-id="supplierId" />
      <section class="reference-fields">
        <n-checkbox v-model:checked="hasReference">记录市场参考价</n-checkbox>
        <div v-if="hasReference" class="unit-grid">
          <label>市场参考金额（元）<n-input-number v-model:value="amount" :input-props="{ 'aria-label': '市场参考金额（元）' }" :min="0" :max="999999999999" :precision="2" :show-button="false" /></label>
          <label>参考类型<n-select v-model:value="kind" :input-props="{ 'aria-label': '参考类型' }" :options="referenceKinds" /></label>
          <label>来源<n-input v-model:value="source" :input-props="{ 'aria-label': '来源' }" :maxlength="160" placeholder="平台、报价方或成交凭证" /></label>
          <label>参考日期<input v-model="observedOn" class="native-date" type="date" :max="today" required /></label>
          <label class="source-url">来源链接（可选）<n-input v-model:value="sourceUrl" :input-props="{ 'aria-label': '来源链接' }" :maxlength="500" placeholder="https://" /></label>
        </div>
      </section>
      <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>
    </form>
    <template #footer>
      <div class="edit-actions">
        <n-button :disabled="saving" @click="emit('close')">取消</n-button>
        <n-button type="primary" attr-type="submit" form="hardware-unit-form" :loading="saving">保存</n-button>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { NInputNumber } from 'naive-ui';
import { HARDWARE_REFERENCE_KINDS, type HardwarePartner, type HardwareReferenceKind, type HardwareUnitView } from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import V2HardwarePartnerFields from './V2HardwarePartnerFields.vue';
import { updateHardwareUnit } from '@/api/v2-hardware-library';

const props = defineProps<{ unit: HardwareUnitView; today: string; partners: HardwarePartner[] }>();
const emit = defineEmits<{ close: []; saved: [unit: HardwareUnitView] }>();
const manufacturerId = ref(props.unit.manufacturerId ?? null);
const supplierId = ref(props.unit.supplierId ?? null);
const serialNumber = ref(props.unit.serialNumber ?? '');
const notes = ref(props.unit.notes ?? '');
const lifeMonths = ref<number | null>(props.unit.usefulLifeMonths);
const residualPercent = ref<number | null>(props.unit.residualPercent);
const reference = props.unit.marketReference;
const hasReference = ref(Boolean(reference));
const amount = ref<number | null>(reference?.amount ?? null);
const kind = ref<HardwareReferenceKind>(reference?.kind ?? 'ASKING');
const source = ref(reference?.source ?? '');
const sourceUrl = ref(reference?.sourceUrl ?? '');
const observedOn = ref(reference?.observedOn ?? props.today);
const referenceKinds = Object.entries(HARDWARE_REFERENCE_KINDS).map(([value, label]) => ({ value, label }));
const saving = ref(false);
const error = ref('');

async function save() {
  if (saving.value) return;
  error.value = '';
  if (!lifeMonths.value || residualPercent.value == null) {
    error.value = '请填写估值周期和期末残值率';
    return;
  }
  const referenceAmount = amount.value;
  if (hasReference.value && (referenceAmount == null || !source.value.trim() || !observedOn.value)) {
    error.value = '请填写市场参考金额、来源和参考日期';
    return;
  }
  saving.value = true;
  try {
    const updated = await updateHardwareUnit(props.unit.id, {
      serialNumber: serialNumber.value, notes: notes.value,
      manufacturerId: manufacturerId.value !== (props.unit.manufacturerId ?? null) ? manufacturerId.value : undefined,
      supplierId: supplierId.value !== (props.unit.supplierId ?? null) ? supplierId.value : undefined,
      usefulLifeMonths: lifeMonths.value, residualPercent: residualPercent.value,
      marketReference: hasReference.value && referenceAmount != null ? {
        amount: referenceAmount, kind: kind.value, source: source.value.trim(), observedOn: observedOn.value,
        ...(sourceUrl.value.trim() ? { sourceUrl: sourceUrl.value.trim() } : {})
      } : null
    });
    emit('saved', updated);
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
#hardware-unit-form { display: grid; gap: 16px; }
.unit-identity { display: grid; gap: 3px; color: #204267; }
.unit-identity span { color: #5f7185; font-size: 13px; }
.unit-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px; }
label { min-width: 0; display: grid; gap: 5px; color: #334d65; font-size: 13px; }
.reference-fields { padding-top: 14px; border-top: 1px solid #e2e9f1; }
.reference-fields .unit-grid { margin-top: 10px; }
.source-url { grid-column: 1 / -1; }
.native-date { border: 1px solid #dce4ed; border-radius: 5px; min-height: 34px; padding: 0 9px; width: 100%; background: #fff; color: #213a52; }
.edit-actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
