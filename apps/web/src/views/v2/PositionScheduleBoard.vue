<template>
  <section class="day-board" aria-label="按岗位排班">
    <div class="board-mode">
      <n-radio-group v-model:value="mode" aria-label="岗位排班范围">
        <n-radio-button value="day">按日</n-radio-button>
        <n-radio-button value="month">按月</n-radio-button>
      </n-radio-group>
      <div v-if="mode === 'month' && months.length > 1" class="months">
        <n-select
          v-model:value="month"
          :options="months"
          aria-label="排班月份"
        />
      </div>
    </div>
    <PositionMonthBoard
      v-if="monthVisited"
      v-show="mode === 'month'"
      :dates="monthDates"
      :selected-date="date"
      :assignments="assignments"
      :positions="positions"
      :editable="editable"
      @open="openFromMonth"
    />
    <div v-if="mode === 'day'" ref="daily">
      <div class="date-tools">
        <n-button :disabled="index <= 0" @click="date = dates[index - 1]"
          >前一天</n-button
        >
        <n-select
          v-model:value="date"
          :options="dateOptions"
          aria-label="排班日期"
        />
        <n-button
          :disabled="index >= dates.length - 1"
          @click="date = dates[index + 1]"
          >后一天</n-button
        >
      </div>
      <div class="totals" aria-live="polite">
        <span
          >已排班 <b>{{ working.length }}</b> 人</span
        >
        <span
          >休息 <b>{{ offDutyCount }}</b> 人</span
        >
        <span
          >未排 <b>{{ available.length }}</b> 人</span
        >
      </div>
      <div
        v-for="group in groups"
        :key="group.id"
        class="position"
        :class="{ focused: focusId === group.id }"
        tabindex="-1"
      >
        <div class="heading">
          <strong>{{ group.name }}</strong>
          <small
            >{{ group.items.length }} 人{{
              group.active ? '' : ' · 已停用'
            }}</small
          >
          <button
            v-if="editable && group.active"
            :disabled="!available.length"
            :aria-label="'给' + group.name + '安排员工'"
            @click="emit('add', group.id)"
          >
            ＋ 排班
          </button>
        </div>
        <div v-if="group.active" class="staffing">
          <span
            v-for="slot in group.staffing"
            :key="slot.kind"
            :class="{ shortage: slot.gap }"
          >
            {{ slot.kind === 'day' ? '白班' : '晚班' }} {{ slot.count }} /
            {{ slot.required }} 人
            <b v-if="slot.gap">缺 {{ slot.gap }} 人</b>
          </span>
        </div>
        <div v-for="item in group.items" :key="item.id" class="shift">
          <div class="person">
            {{ item.employee.name }}<small v-if="item.overtime">加班</small>
          </div>
          <div class="time">
            {{ item.shift?.name
            }}<small v-if="item.shift"
              >{{ item.shift.startsAt }} –
              {{ item.shift.spansNextDay ? '次日 ' : ''
              }}{{ item.shift.endsAt }}</small
            >
          </div>
          <button v-if="canAdjust(item)" @click="emit('edit', item)">
            调整
          </button>
          <small v-else-if="item.lockedAt">已锁定</small>
        </div>
      </div>
      <n-empty v-if="!groups.length" description="本店暂无排班岗位" />
      <div class="roster" v-if="resting.length">
        <strong>休息</strong>
        <button
          v-for="item in resting"
          :key="item.id"
          :disabled="!canAdjust(item)"
          @click="emit('edit', item)"
        >
          {{ item.employee.name
          }}{{
            working.some((a) => a.employee.id === item.employee.id)
              ? '（另有加班）'
              : ''
          }}
        </button>
      </div>
      <div v-if="available.length" class="roster">
        <strong>未排</strong>
        <button
          v-for="row in available"
          :key="row.employee.id"
          :disabled="!editable"
          @click="emit('assign', row, date)"
        >
          {{ row.employee.name }}
        </button>
      </div>
      <p v-if="!available.length && editable" class="note">
        {{
          activeEmployees.length
            ? '当日员工均已有安排，可在对应班次调整。'
            : '当日暂无在职员工。'
        }}
      </p>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, nextTick, watch } from 'vue';
import { NRadioGroup, NRadioButton } from 'naive-ui';
import PositionMonthBoard from './PositionMonthBoard.vue';
import {
  requiredStaff,
  shiftBucket,
  staffingGap,
  type CoverageShift
} from './position-month';
import { NSelect } from '@/components/Select';
import type { V2ScheduleDetail, V2ScheduleOptions } from '@/api/v2-operations';
type Assignment = V2ScheduleDetail['assignments'][number];
type Employment = V2ScheduleOptions['employments'][number];
const props = defineProps<{
  dates: string[];
  showMonth?: boolean;
  assignments: Assignment[];
  positions: V2ScheduleOptions['positions'];
  activeEmployees: Employment[];
  available: Employment[];
  editable: boolean;
}>();
const date = defineModel<string>({ required: true });
const emit = defineEmits<{
  add: [positionId: string, kind?: CoverageShift];
  edit: [assignment: Assignment];
  assign: [employment: Employment, date: string];
}>();
const mode = ref(props.showMonth ? 'month' : 'day');
const daily = ref<HTMLElement>();
const focusId = ref('');
const months = computed(() =>
  [...new Set(props.dates.map((d) => d.slice(0, 7)))].map((value) => ({
    value,
    label: value.replace('-', ' 年 ') + ' 月'
  }))
);
const monthVisited = ref(props.showMonth);
watch(mode, (value) => {
  if (value === 'month') monthVisited.value = true;
});
const month = computed({
  get: () => date.value.slice(0, 7),
  set: (value: string) => {
    const first = props.dates.find((d) => d.startsWith(value));
    if (first) date.value = first;
  }
});
const monthDates = computed(() =>
  props.dates.filter((d) => d.startsWith(month.value))
);
watch(date, () => {
  focusId.value = '';
});
async function openFromMonth(
  value: string,
  positionId?: string,
  kind?: CoverageShift
) {
  date.value = value;
  await nextTick();
  if (kind && positionId && props.editable && props.available.length) {
    emit('add', positionId, kind);
    return;
  }
  focusId.value = positionId ?? '';
  mode.value = 'day';
  await nextTick();
  const target = daily.value?.querySelector<HTMLElement>('.focused');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}
const index = computed(() => props.dates.indexOf(date.value));
const dateOptions = computed(() =>
  props.dates.map((value) => ({
    value,
    label:
      value.slice(5) + ' 周' + '日一二三四五六'[new Date(value).getUTCDay()]
  }))
);
const day = computed(() =>
  props.assignments.filter((a) => a.workDate.slice(0, 10) === date.value)
);
const working = computed(() => day.value.filter((a) => !a.isRest));
const resting = computed(() => day.value.filter((a) => a.isRest));
// 休息日另有加班时仍保留原休息记录，人数只计入当天工作。
const offDutyCount = computed(() => {
  const workingIds = new Set(working.value.map((a) => a.employee.id));
  return resting.value.filter((a) => !workingIds.has(a.employee.id)).length;
});
const groups = computed(() => {
  const map = new Map(
    props.positions.map((p) => [
      p.id,
      { ...p, active: true, items: [] as Assignment[] }
    ])
  );
  for (const a of working.value) {
    if (!map.has(a.position.id))
      map.set(a.position.id, { ...a.position, active: false, items: [] });
    map.get(a.position.id)!.items.push(a);
  }
  return [...map.values()].map((group) => ({
    ...group,
    staffing: (['day', 'night'] as const).map((kind) => {
      const items = group.items.filter((a) => shiftBucket(a.shift) === kind);
      return {
        kind,
        count: new Set(items.map((a) => a.employee.id)).size,
        required: requiredStaff(group, kind),
        gap: staffingGap(group, kind, items)
      };
    })
  }));
});
const canAdjust = (item: Assignment) =>
  props.editable &&
  !item.lockedAt &&
  props.activeEmployees.some((e) => e.employee.id === item.employee.id);
</script>
<style scoped>
.staffing {
  display: flex;
  gap: 6px 18px;
  flex-wrap: wrap;
  color: var(--bc-muted);
  font-size: 13px;
  margin: 3px 0 8px;
}
.shortage {
  color: #98410a;
}
.board-mode {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.months {
  width: 162px;
  max-width: 100%;
}
.position.focused {
  background: #f3f7ff;
  box-shadow: inset 3px 0 var(--bc-primary);
  padding-inline: 10px;
  outline: none;
}
.day-board {
  overflow-wrap: anywhere;
}
.date-tools,
.totals,
.heading,
.roster,
.person {
  display: flex;
  align-items: center;
  gap: 12px;
}
.date-tools {
  max-width: 420px;
}
.date-tools :deep(.n-select) {
  flex: 1;
  min-width: 0;
}
.totals {
  padding: 16px 0;
  gap: 24px;
  font-size: 14px;
  color: var(--bc-muted);
  flex-wrap: wrap;
}
.totals b {
  color: var(--bc-text);
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}
.position,
.roster {
  border-top: 1px solid var(--bc-border);
  padding: 8px 0;
}
.heading {
  min-height: 44px;
  gap: 8px;
}
.heading strong {
  font-size: 16px;
}
small,
.note {
  font-size: 13px;
  color: var(--bc-muted);
}
.heading small,
.person small {
  flex: none;
}
button {
  min-height: 44px;
  padding: 0 10px;
  color: var(--bc-primary);
  font-weight: 500;
  cursor: pointer;
  border-radius: 10px;
  flex: none;
}
button:disabled {
  cursor: default;
  color: var(--bc-muted);
}
button:not(:disabled):hover,
button:not(:disabled):active {
  background: #eff6ff;
}
button:focus-visible {
  outline: 2px solid var(--bc-primary);
}
.heading button {
  margin-left: auto;
}
.shift {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto;
  align-items: center;
  gap: 12px;
  background: #f4f7fb;
  padding: 6px 10px 6px 16px;
  border-radius: 10px;
  margin-bottom: 6px;
}
.time small {
  margin-left: 12px;
}
.person {
  gap: 6px;
  flex-wrap: wrap;
}
.person small {
  color: #92400e;
}
.roster {
  flex-wrap: wrap;
  gap: 6px;
}
.roster strong {
  margin-right: 10px;
}
.roster button {
  background: #f4f7fb;
}
.note {
  margin: 12px 0 0;
}
@media (max-width: 767px) {
  .date-tools {
    gap: 6px;
    max-width: none;
  }
  .date-tools :deep(.n-button) {
    padding: 0 10px;
    min-height: 44px;
  }
  .totals {
    font-size: 13px;
    gap: 6px;
    justify-content: space-between;
  }
  .shift {
    gap: 6px;
    padding: 8px;
    grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.25fr) auto;
  }
  .time small {
    display: block;
    margin: 0;
    font-size: 12px;
  }
}
</style>
