<template>
  <n-modal :show="true" preset="card" title="厂商与供应商" style="--bc-modal-width: 760px"
    :mask-closable="false" :closable="!saving" :close-on-esc="!saving"
    @update:show="(show: boolean) => !show && emit('close')">
    <div class="partner-toolbar">
      <n-input v-model:value="search" clearable placeholder="搜索名称、联系人或电话" :input-props="{ 'aria-label': '搜索供应商' }" />
      <n-button type="primary" :disabled="saving" @click="edit()">新增档案</n-button>
    </div>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <form v-if="draft" class="partner-form" @submit.prevent="save">
      <label>名称<n-input v-model:value="draft.name" :maxlength="120" placeholder="企业全称或通用厂商名" /></label>
      <label>角色<n-select v-model:value="draft.role" :options="roles" /></label>
      <label>联系人<n-input v-model:value="draft.contact" :maxlength="80" /></label>
      <label>联系电话<n-input v-model:value="draft.phone" :maxlength="50" /></label>
      <label class="wide">官网／店铺链接<n-input v-model:value="draft.website" :maxlength="320" placeholder="https://" /></label>
      <label class="wide">备注<n-input v-model:value="draft.notes" type="textarea" :maxlength="400" /></label>
      <div class="partner-toolbar wide">
        <n-checkbox v-model:checked="draft.active">启用</n-checkbox>
        <div class="partner-actions">
          <n-button :disabled="saving" @click="draft = undefined">取消</n-button>
          <n-button type="primary" attr-type="submit" :loading="saving" :disabled="!draft.name.trim()">保存档案</n-button>
        </div>
      </div>
    </form>
    <n-spin :show="loading">
      <ul v-if="visible.length" class="partner-list">
        <li v-for="partner in visible" :key="partner.id">
          <div>
            <strong>{{ partner.name }}</strong>
            <small>{{ HARDWARE_PARTNER_ROLES[partner.role] }} · {{ partner.active ? '启用' : '已停用' }}
              <template v-if="partner.contact || partner.phone"> · {{ [partner.contact, partner.phone].filter(Boolean).join(' ') }}</template>
            </small>
          </div>
          <n-button text type="primary" :disabled="saving" @click="edit(partner)">编辑</n-button>
        </li>
      </ul>
      <n-empty v-else-if="!loading" description="暂无匹配档案" />
    </n-spin>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { HARDWARE_PARTNER_ROLES, type HardwarePartner, type HardwarePartnerInput } from '@bluecat/shared';
import { NSelect } from '@/components/Select';
import { saveHardwarePartner } from '@/api/v2-hardware-library';

const props = defineProps<{ partners: HardwarePartner[]; loading: boolean }>();
const emit = defineEmits<{ close: []; saved: [partner: HardwarePartner] }>();
const roles = Object.entries(HARDWARE_PARTNER_ROLES).map(([value, label]) => ({ value, label }));
const draft = ref<HardwarePartnerInput>();
const editingId = ref<string>();
const saving = ref(false);
const error = ref('');
const search = ref('');
const visible = computed(() => {
  const query = search.value.trim().toLowerCase();
  return props.partners.filter(({ name, contact, phone }) =>
    [name, contact, phone].some((value) => value?.toLowerCase().includes(query))
  );
});

function edit(partner?: HardwarePartner) {
  error.value = '';
  editingId.value = partner?.id;
  draft.value = {
    name: partner?.name ?? '', role: partner?.role ?? 'SUPPLIER', contact: partner?.contact ?? '',
    phone: partner?.phone ?? '', website: partner?.website ?? '', notes: partner?.notes ?? '', active: partner?.active ?? true
  };
}

async function save() {
  if (!draft.value?.name.trim() || saving.value) return;
  const values = draft.value;
  saving.value = true;
  error.value = '';
  try {
    const saved = await saveHardwarePartner({ ...values, website: values.website?.trim() || null }, editingId.value);
    emit('saved', saved);
    draft.value = undefined;
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '保存失败';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.partner-toolbar, .partner-actions, li { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.partner-toolbar { margin-bottom: 12px; }
.partner-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; background: #f4f7fb; padding: 12px; margin-bottom: 12px; border-radius: 8px; }
label { display: grid; gap: 4px; color: #334d65; font-size: 13px; }
.wide { grid-column: 1 / -1; }
.partner-list { list-style: none; padding: 0; max-height: 32vh; overflow: auto; }
li { padding: 9px 2px; border-bottom: 1px solid #e4edf5; }
small { display: block; color: #52667e; margin-top: 3px; }
</style>
