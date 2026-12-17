<template>
  <n-modal :show="true" preset="card" :title="batch ? '按批次录入' : '单条录入'"
    style="--bc-modal-width: 880px" :mask-closable="false" :closable="!saving" :close-on-esc="!saving"
    @update:show="(show: boolean) => !show && emit('close')">
    <form id="hardware-purchase-form" @submit.prevent="save">
      <div class="purchase-summary">
        <label>采购批次编号
          <n-input v-model:value="batchNumber" :maxlength="64" placeholder="留空自动生成" :input-props="{ 'aria-label': '采购批次编号' }" />
        </label>
        <label>采购日期
          <input v-model="purchasedOn" aria-label="采购日期" class="native-date" type="date" :max="today" required />
        </label>
      </div>

      <section v-for="(line, index) in lines" :key="line.key" class="purchase-line" :aria-label="'采购明细 ' + (index + 1)">
        <div v-if="batch" class="purchase-line-heading">
          <strong>采购明细 {{ index + 1 }}</strong>
          <div class="footer-actions">
            <n-button text type="primary" :disabled="lines.length >= 100 || saving" @click="addLine(line)">复制明细</n-button>
            <n-button v-if="lines.length > 1" text :disabled="saving" @click="lines.splice(index, 1)">移除</n-button>
          </div>
        </div>
        <div class="purchase-grid">
          <label>硬件类型<n-select v-model:value="line.type" :input-props="{ 'aria-label': '硬件类型' }" :options="types" placeholder="选择类型" /></label>
          <label>型号<n-input v-model:value="line.model" :maxlength="120" placeholder="完整型号" :input-props="{ 'aria-label': '型号' }" /></label>
          <label>采购单价（元）<n-input-number v-model:value="line.unitPrice" placeholder="输入单价" :input-props="{ 'aria-label': '采购单价（元）' }" :min="0" :max="999999999999" :precision="2" :show-button="false" /></label>
          <label v-if="batch">数量<n-input-number v-model:value="line.quantity" placeholder="件数" :input-props="{ 'aria-label': '数量' }" :min="1" :max="HARDWARE_BATCH_LIMIT" :precision="0" :show-button="false" /></label>
        </div>
        <v2-hardware-partner-fields class="line-partners" :partners="partners" v-model:manufacturer-id="line.manufacturerId"
          v-model:supplier-id="line.supplierId" />
        <details>
          <summary>品牌、规格与残值参数</summary>
          <div class="purchase-grid details-grid">
            <label>品牌<n-input v-model:value="line.brand" :input-props="{ 'aria-label': '品牌' }" :maxlength="80" /></label>
            <label>规格<n-input v-model:value="line.specification" :input-props="{ 'aria-label': '规格' }" :maxlength="200" /></label>
            <label>估值周期（月）<n-input-number v-model:value="line.usefulLifeMonths" :input-props="{ 'aria-label': '估值周期（月）' }" :min="1" :max="180" :precision="0" :show-button="false" /></label>
            <label>期末残值率（%）<n-input-number v-model:value="line.residualPercent" :input-props="{ 'aria-label': '期末残值率（%）' }" :min="0" :max="100" :precision="2" :show-button="false" /></label>
            <label v-if="line.quantity === 1">序列号<n-input v-model:value="line.serialNumber" :input-props="{ 'aria-label': '序列号' }" :maxlength="120" /></label>
            <label>备注<n-input v-model:value="line.notes" :input-props="{ 'aria-label': '备注' }" :maxlength="400" /></label>
          </div>
        </details>
      </section>
      <n-button v-if="batch" secondary class="add-line" :disabled="lines.length >= 100" @click="addLine()">＋ 增加采购明细</n-button>
      <n-alert v-if="error" type="error" :bordered="false" class="purchase-error">{{ error }}</n-alert>
    </form>

    <template #footer>
      <div class="purchase-footer">
        <div>将生成 <strong>{{ count }}</strong> 件并自动生成资产编码 · 采购合计 <strong>{{ money(total) }}</strong></div>
        <div class="footer-actions">
          <n-button :disabled="saving" @click="emit('close')">取消</n-button>
          <n-button type="primary" attr-type="submit" form="hardware-purchase-form" :loading="saving">登记入库</n-button>
        </div>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { NInputNumber } from 'naive-ui';
import {
  HARDWARE_BATCH_LIMIT, HARDWARE_TYPES, HARDWARE_TYPE_KEYS, type HardwarePartner, type HardwarePurchaseLine, type HardwareType
} from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import { createHardwarePurchase } from '@/api/v2-hardware-library';
import V2HardwarePartnerFields from './V2HardwarePartnerFields.vue';
import { browserUuid } from '@/utils/uuid';

const props = defineProps<{ batch: boolean; today: string; initialType?: HardwareType; partners: HardwarePartner[] }>();
const emit = defineEmits<{ close: []; saved: [result: { batchNumber: string; unitCount: number; replayed: boolean; assetCodes?: string[] }] }>();
const batchNumber = ref('');
const submissionId = browserUuid();
const purchasedOn = ref(props.today);
const error = ref('');
const saving = ref(false);
const types = HARDWARE_TYPE_KEYS.map((value) => ({ value, label: HARDWARE_TYPES[value] }));
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const money = (value: number) => currency.format(value);

type Draft = Omit<HardwarePurchaseLine, 'type' | 'unitPrice' | 'quantity' | 'usefulLifeMonths' | 'residualPercent'> & {
  manufacturerId: string | null; supplierId: string | null; key: number; type: HardwareType | null; unitPrice: number | null; quantity: number | null;
  usefulLifeMonths: number | null; residualPercent: number | null;
};
let nextKey = 0;
function blank(): Draft {
  return {
    key: ++nextKey, type: props.initialType ?? null, model: '', brand: '', specification: '', manufacturerId: null, supplierId: null,
    unitPrice: null, quantity: 1, usefulLifeMonths: 36, residualPercent: 10, serialNumber: '', notes: ''
  };
}
const lines = ref([blank()]);
const count = computed(() => lines.value.reduce((sum, line) => sum + (line.quantity ?? 0), 0));
const total = computed(() => lines.value.reduce((sum, line) => sum + (line.quantity ?? 0) * (line.unitPrice ?? 0), 0));
async function addLine(source?: Draft) {
  const line = blank();
  if (source) {
    Object.assign(line, source, { key: line.key, serialNumber: '', notes: '', quantity: 1 });
  }
  lines.value.push(line);
  await nextTick();
  const last = document.querySelector<HTMLElement>('#hardware-purchase-form .purchase-line:last-of-type');
  last?.scrollIntoView({ block: 'nearest' });
  last?.querySelector<HTMLInputElement>('input[aria-label="型号"]')?.select();
}

async function save() {
  if (saving.value) return;
  error.value = '';
  if (!purchasedOn.value) {
    error.value = '请填写采购日期';
    return;
  }
  if (count.value > HARDWARE_BATCH_LIMIT) {
    error.value = `单批最多登记 ${HARDWARE_BATCH_LIMIT} 件`;
    return;
  }
  const input: HardwarePurchaseLine[] = [];
  for (const [index, line] of lines.value.entries()) {
    if (!line.type || !line.model.trim() || line.unitPrice == null || !line.quantity ||
      !line.usefulLifeMonths || line.residualPercent == null) {
      error.value = `请补齐第 ${index + 1} 条明细的类型、型号、采购单价、数量和残值参数`;
      return;
    }
    input.push({
      type: line.type, brand: line.brand, model: line.model, specification: line.specification,
      unitPrice: line.unitPrice, quantity: line.quantity, usefulLifeMonths: line.usefulLifeMonths,
      residualPercent: line.residualPercent, notes: line.notes,
      manufacturerId: line.manufacturerId, supplierId: line.supplierId,
      ...(line.quantity === 1 && line.serialNumber ? { serialNumber: line.serialNumber } : {})
    });
  }
  saving.value = true;
  try {
    emit('saved', await createHardwarePurchase({
      batchNumber: batchNumber.value.trim() || undefined, submissionId, purchasedOn: purchasedOn.value, lines: input
    }));
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '入库失败，请重试';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
#hardware-purchase-form { max-height: min(64vh, 660px); overflow: auto; padding: 1px 3px 2px; }
.purchase-summary, .purchase-grid { display: grid; grid-template-columns: minmax(130px, 1fr) minmax(130px, 1fr); gap: 12px; }
.purchase-grid { grid-template-columns: minmax(115px, 1fr) minmax(160px, 1.55fr) minmax(105px, .85fr) minmax(75px, .58fr); }
label { min-width: 0; display: grid; gap: 5px; color: #334d65; font-size: 13px; }
.native-date { border: 1px solid #dce4ed; border-radius: 5px; min-height: 34px; padding: 0 9px; width: 100%; background: #fff; color: #213a52; }
.purchase-line { margin-top: 14px; padding: 16px; border: 1px solid #dce6ef; border-radius: 10px; }
.purchase-line-heading { display: flex; align-items: center; justify-content: space-between; margin: -16px -16px 14px; padding: 10px 16px; background: #f2f6fc; border-radius: 10px 10px 0 0; color: #213a52; }
details, .line-partners { margin-top: 10px; }
summary { width: fit-content; color: #456785; font-size: 13px; cursor: pointer; }
.details-grid { margin-top: 10px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.add-line, .purchase-error { margin-top: 12px; }
.purchase-footer, .footer-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.purchase-footer { color: #3b536b; }
.purchase-footer strong { color: #1d4266; font-variant-numeric: tabular-nums; }
@media (max-width: 680px) {
  .purchase-grid, .details-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .purchase-summary { grid-template-columns: minmax(0, 1fr); }
}
</style>
