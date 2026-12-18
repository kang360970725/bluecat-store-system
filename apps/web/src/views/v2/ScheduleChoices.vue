<template>
  <div class="choices">
    <div v-if="showPositions">
      <div class="label">当班岗位</div>
      <div class="positions" role="group" aria-label="当班岗位">
        <button
          v-for="p in options.positions"
          :key="p.id"
          type="button"
          :disabled="disabled"
          :aria-pressed="position === p.id"
          @click="emit('update:position', p.id)"
        >
          {{ p.name }}
        </button>
        <span v-if="!options.positions.length">本店暂无可用岗位</span>
      </div>
    </div>
    <div>
      <div class="label">
        班次<button
          v-if="showPositions"
          type="button"
          class="manage"
          :disabled="disabled"
          @click="emit('settings')"
        >
          班次设置
        </button>
      </div>
      <div
        class="shifts"
        :class="{ pair: options.shifts.length === 2 }"
        role="group"
        aria-label="班次"
      >
        <button
          v-for="s in options.shifts"
          :key="s.id"
          type="button"
          :disabled="disabled"
          :aria-pressed="shift === s.id"
          :class="{
            night: s.spansNextDay || /晚|夜|night/i.test(s.name + s.code)
          }"
          @click="emit('update:shift', s.id)"
        >
          <strong>{{ s.name }}</strong>
          <small
            >{{ s.startsAt }}–{{ s.spansNextDay ? '次日' : ''
            }}{{ s.endsAt }}</small
          >
        </button>
        <button
          type="button"
          class="rest"
          :disabled="disabled"
          :aria-pressed="shift === 'REST'"
          @click="emit('update:shift', 'REST')"
        >
          休息
        </button>
      </div>
      <small v-if="!options.shifts.length"
        >暂无班次，请先在「班次设置」中添加。</small
      >
    </div>
  </div>
</template>
<script setup lang="ts">
import type { V2ScheduleOptions } from '@/api/v2-operations';
withDefaults(
  defineProps<{
    options: V2ScheduleOptions;
    position?: string;
    shift: string;
    disabled: boolean;
    showPositions?: boolean;
  }>(),
  { showPositions: true }
);
const emit = defineEmits<{
  settings: [];
  'update:position': [id: string];
  'update:shift': [id: string];
}>();
</script>
<style scoped>
.choices {
  container-type: inline-size;
  display: grid;
  gap: 12px;
  min-width: 0;
  color: var(--bc-text);
}
.label {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 600;
}
.label {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.label .manage {
  min-height: 32px;
  border: 0;
  background: transparent;
  padding: 4px 0 4px 12px;
  color: var(--bc-primary);
  font-size: 13px;
}
.positions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.shifts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(118px, 100%), 1fr));
  gap: 6px;
}
@container (min-width: 298px) {
  .shifts.pair {
    grid-template-columns: 1fr 1fr minmax(54px, 0.54fr);
  }
}
@container (max-width: 297px) {
  .positions button {
    flex: 1 0 auto;
  }
  .shifts .rest {
    grid-column: 1/-1;
    min-height: 40px;
  }
}
button {
  border: 1px solid var(--bc-border);
  background: var(--bc-surface, #fff);
  color: #334155;
  border-radius: 10px;
  padding: 7px 11px;
  min-height: 40px;
  font-size: 14px;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.shifts button {
  display: grid;
  align-content: center;
  gap: 2px;
  min-height: 50px;
  padding: 6px 3px;
}
small {
  font-size: 12px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
button[aria-pressed='true'] {
  border-color: var(--bc-primary);
  color: #1d4ed8;
  background: #eff6ff;
  box-shadow: inset 0 0 0 1px var(--bc-primary);
  font-weight: 600;
}
.night[aria-pressed='true'] {
  background: #f4f1ff;
  color: #473688;
  border-color: #51449b;
  box-shadow: inset 0 0 0 1px #51449b;
}
.rest[aria-pressed='true'] {
  background: #ecfdf5;
  color: #11684e;
  border-color: #118667;
  box-shadow: inset 0 0 0 1px #118667;
}
button:focus-visible {
  outline: 2px solid var(--bc-primary);
  outline-offset: 1px;
}
button:not(:disabled):hover {
  border-color: var(--bc-primary);
}
button:disabled {
  cursor: default;
}
</style>
