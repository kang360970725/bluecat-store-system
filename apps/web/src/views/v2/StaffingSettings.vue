<template>
  <n-modal
    :show="true"
    preset="card"
    title="岗位人数"
    class="bc-modal-sm"
    :mask-closable="false"
    :closable="!saving"
    :close-on-esc="!saving"
    @update:show="onShow"
  >
    <strong>{{ storeName }}</strong>
    <p>
      设置每天需要的人数。填 0
      表示无需排班。保存后本店所有月份按新人数核对，已有排班保持不变。
    </p>
    <div class="staff-list">
      <div class="staff-row head">
        <span>岗位</span><span>白班</span><span>晚班</span>
      </div>
      <div v-for="row in rows" :key="row.positionId" class="staff-row">
        <strong>{{ row.name }}</strong>
        <n-input-number
          v-for="field in fields"
          :key="field.key"
          v-model:value="row[field.key]"
          :input-props="{
            'aria-label': row.name + field.name + '人数',
            inputmode: 'numeric'
          }"
          :min="0"
          :max="999"
          :precision="0"
          :disabled="saving"
        />
      </div>
      <n-empty v-if="!rows.length" description="本店暂无启用岗位" />
    </div>
    <template #footer>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <n-button :disabled="saving" @click="emit('close')">取消</n-button>
        <n-button
          type="primary"
          :loading="saving"
          :disabled="!changes.length || invalid"
          @click="save"
          >保存人数</n-button
        >
      </div>
    </template>
  </n-modal>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { NInputNumber, useMessage } from 'naive-ui';
import {
  saveScheduleStaffing,
  type V2ScheduleOptions
} from '@/api/v2-operations';
import { requiredStaff } from './position-month';
const props = defineProps<{
  storeId: string;
  storeName: string;
  positions: V2ScheduleOptions['positions'];
}>();
const emit = defineEmits<{ saved: []; close: [] }>();
const fields = [
  { key: 'dayRequired', name: '白班' },
  { key: 'nightRequired', name: '晚班' }
] as const;
const rows = ref(
  props.positions.map((p) => {
    const previousDay = requiredStaff(p, 'day'),
      previousNight = requiredStaff(p, 'night');
    return {
      positionId: p.id,
      name: p.name,
      previousDay,
      previousNight,
      dayRequired: previousDay,
      nightRequired: previousNight
    };
  })
);
const changes = computed(() =>
  rows.value.filter(
    (p) =>
      p.previousDay !== p.dayRequired || p.previousNight !== p.nightRequired
  )
);
const invalid = computed(() =>
  rows.value.some((p) => fields.some((f) => !Number.isInteger(p[f.key])))
);
const saving = ref(false),
  error = ref('');
const message = useMessage();
function onShow(show: boolean) {
  if (!show && !saving.value) emit('close');
}
async function save() {
  if (saving.value || invalid.value || !changes.value.length) return;
  saving.value = true;
  error.value = '';
  try {
    await saveScheduleStaffing(
      props.storeId,
      changes.value.map(
        ({
          positionId,
          dayRequired,
          nightRequired,
          previousDay,
          previousNight
        }) => ({
          positionId,
          dayRequired,
          nightRequired,
          previousDay,
          previousNight
        })
      )
    );
    message.success('本店岗位人数已更新');
    emit('saved');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
p {
  margin: 6px 0 14px;
  font-size: 13px;
  color: var(--bc-muted);
}
.staff-list {
  max-height: min(52dvh, calc(100dvh - 300px));
  overflow: auto;
}
.staff-row {
  display: grid;
  grid-template-columns: minmax(52px, 1fr) repeat(2, minmax(0, 1.15fr));
  gap: 8px;
  align-items: center;
  padding: 9px 0;
  border-bottom: 1px solid var(--bc-border);
  overflow-wrap: anywhere;
}
.head {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bc-surface);
  color: var(--bc-muted);
  font-size: 13px;
}
.head span + span {
  text-align: center;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
[role='alert'] {
  color: #b42318;
}
@media (max-width: 420px) {
  .staff-row {
    gap: 4px;
  }
  .staff-row :deep(.n-input .n-input-wrapper) {
    padding-inline: 4px;
  }
  .staff-row :deep(.n-input-number .n-input__input-el) {
    text-align: center;
  }
}
</style>
