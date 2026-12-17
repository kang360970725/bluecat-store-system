<template>
  <div class="partner-fields">
    <label>厂商<n-select v-model:value="manufacturerId" :options="manufacturers" filterable clearable
      placeholder="选择生产厂商" /></label>
    <label>采购供应商<n-select v-model:value="supplierId" :options="suppliers" filterable clearable
      placeholder="选择实际供货方" /></label>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { HardwarePartner } from '@bluecat/shared';
import { NSelect } from '@/components/Select';

const props = defineProps<{ partners: HardwarePartner[] }>();
const manufacturerId = defineModel<string | null>('manufacturerId', { required: true });
const supplierId = defineModel<string | null>('supplierId', { required: true });

function options(role: 'MANUFACTURER' | 'SUPPLIER', selected: string | null) {
  return props.partners
    .filter((partner) => partner.id === selected || (partner.active && (partner.role === role || partner.role === 'BOTH')))
    .map((partner) => ({ value: partner.id, label: partner.name + (partner.active ? '' : '（已停用）') }));
}

const manufacturers = computed(() => options('MANUFACTURER', manufacturerId.value));
const suppliers = computed(() => options('SUPPLIER', supplierId.value));
</script>

<style scoped>
.partner-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
label { min-width: 0; display: grid; gap: 5px; color: #334d65; font-size: 13px; }
</style>
