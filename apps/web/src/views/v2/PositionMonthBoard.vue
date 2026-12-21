<template>
  <section class="position-month" aria-label="岗位月表">
    <div class="filters">
      <n-select
        v-model:value="positionId"
        class="job-select"
        :options="positionOptions"
        filterable
        aria-label="筛选岗位"
      />
      <n-checkbox v-model:checked="gapsOnly">只看缺人日期</n-checkbox>
    </div>
    <div class="coverage" aria-live="polite">
      <strong>{{ heading }}</strong>
      <span
        >白班缺 <b>{{ coverage.dayGaps }}</b> 人次</span
      >
      <span
        >晚班缺 <b>{{ coverage.nightGaps }}</b> 人次</span
      >
    </div>
    <p class="hint">
      按本店岗位人数核对，其他班次单列。{{
        editable ? '点「缺人」可补排，点姓名看当天。' : '点日期或姓名查看当天。'
      }}
    </p>
    <n-empty v-if="!coverage.columns.length" description="本月暂无排班岗位" />
    <n-empty
      v-else-if="!rows.length"
      description="当前范围内白晚班人数已满足"
    />
    <div
      v-else
      ref="wrap"
      class="month-scroll"
      :class="{ single: coverage.columns.length === 1 }"
      tabindex="0"
      aria-label="按日期和岗位查看排班"
    >
      <table>
        <thead>
          <tr>
            <th class="corner" scope="col">日期</th>
            <th
              v-for="position in coverage.columns"
              :key="position.id"
              scope="col"
            >
              <strong
                >{{ position.name
                }}{{ position.active ? '' : ' · 已停用' }}</strong
              >
              <div class="labels">
                <span v-for="kind in kinds" :key="kind"
                  >{{ kind === 'day' ? '白班' : '晚班'
                  }}{{
                    position.active
                      ? ' · ' + requiredStaff(position, kind) + '人'
                      : ''
                  }}</span
                >
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.date"
            :class="{ current: row.date === selectedDate }"
          >
            <th
              scope="row"
              class="date-cell"
              :class="{ weekend: ['六', '日'].includes(row.weekday) }"
            >
              <button
                :aria-label="row.date + ' 当日排班'"
                @click="emit('open', row.date)"
              >
                <b>{{ row.date.slice(8) }}日</b><span>周{{ row.weekday }}</span>
                <small v-if="row.gaps" class="gap-count"
                  >缺 {{ row.gaps }} 人次</small
                >
              </button>
              <div class="mobile-labels">
                <span>岗位</span><span>白班</span><span>晚班</span>
              </div>
            </th>
            <td v-for="cell in row.cells" :key="cell.position.id">
              <div class="job-line">
                <strong class="mobile-job"
                  >{{ cell.position.name
                  }}<small v-if="!cell.position.active">已停用</small></strong
                >
                <div
                  v-for="kind in kinds"
                  :key="kind"
                  class="slot"
                  :class="kind"
                >
                  <button
                    v-if="cell[kind].length"
                    class="names"
                    :aria-label="
                      label(row.date, cell.position.name, kind) +
                      ' ' +
                      cell[kind].map((a) => a.employee.name).join('、')
                    "
                    @click="emit('open', row.date, cell.position.id)"
                  >
                    <span
                      v-for="a in cell[kind]"
                      :key="a.id"
                      :title="describe(a)"
                    >
                      {{ a.employee.name }}<small v-if="a.overtime">加班</small>
                    </span>
                  </button>
                  <button
                    v-if="cell.gaps[kind]"
                    class="gap"
                    :aria-label="
                      label(row.date, cell.position.name, kind) +
                      ' 缺 ' +
                      cell.gaps[kind] +
                      ' 人'
                    "
                    @click="emit('open', row.date, cell.position.id, kind)"
                  >
                    缺 {{ cell.gaps[kind] }} 人
                  </button>
                  <span v-else-if="!cell[kind].length" class="inactive">{{
                    cell.position.active ? '无需排' : '—'
                  }}</span>
                </div>
                <button
                  v-if="cell.other.length"
                  class="other"
                  @click="emit('open', row.date, cell.position.id)"
                >
                  <span v-for="a in cell.other" :key="a.id" :title="describe(a)"
                    >{{ a.shift?.name || '其他' }} · {{ a.employee.name
                    }}{{ a.overtime ? '（加班）' : '' }}</span
                  >
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NCheckbox } from 'naive-ui';
import { NSelect } from '@/components/Select';
import type { V2ScheduleDetail, V2ScheduleOptions } from '@/api/v2-operations';
import {
  buildPositionMonth,
  monthCoverage,
  requiredStaff,
  type CoverageShift
} from './position-month';
type Assignment = V2ScheduleDetail['assignments'][number];
const props = defineProps<{
  dates: string[];
  positions: V2ScheduleOptions['positions'];
  assignments: Assignment[];
  editable: boolean;
  selectedDate: string;
}>();
const emit = defineEmits<{
  open: [date: string, positionId?: string, kind?: CoverageShift];
}>();
const kinds = ['day', 'night'] as const;
const positionId = ref('');
const gapsOnly = ref(false);
const wrap = ref<HTMLElement>();
const month = computed(() =>
  buildPositionMonth(props.dates, props.positions, props.assignments)
);
const positionOptions = computed(() => [
  { value: '', label: '全部岗位' },
  ...month.value.columns.map((p) => ({
    value: p.id,
    label: p.name + (p.active ? '' : ' · 已停用')
  }))
]);
const coverage = computed(() => monthCoverage(month.value, positionId.value));
const rows = computed(() =>
  coverage.value.rows.filter((row) => !gapsOnly.value || row.gaps)
);
const heading = computed(() => {
  const first = props.dates[0],
    last = props.dates.at(-1);
  if (!first || !last) return '';
  const monthName = first.slice(0, 7).replace('-', ' 年 ') + ' 月';
  return first.endsWith('-01') &&
    new Date(Date.parse(last) + 86400000).getUTCDate() === 1
    ? monthName
    : monthName + ' ' + first.slice(8) + '–' + last.slice(8) + '日';
});
watch(positionOptions, (items) => {
  if (!items.some((p) => p.value === positionId.value)) positionId.value = '';
});
watch([positionId, gapsOnly, heading], () => wrap.value?.scrollTo(0, 0));
function label(date: string, position: string, kind: CoverageShift) {
  return [date, position, kind === 'day' ? '白班' : '晚班'].join(' ');
}
function describe(a: Assignment) {
  return a.shift
    ? a.shift.name +
        ' ' +
        a.shift.startsAt +
        '–' +
        (a.shift.spansNextDay ? '次日 ' : '') +
        a.shift.endsAt
    : '未关联班次';
}
</script>
<style scoped>
.position-month {
  container-type: inline-size;
  min-width: 0;
  color: var(--bc-text);
  font-size: 14px;
}
.filters,
.coverage {
  display: flex;
  align-items: center;
  gap: 10px 18px;
  flex-wrap: wrap;
}
.job-select {
  width: 210px;
  max-width: 100%;
}
.coverage {
  margin: 16px 0 6px;
  color: var(--bc-muted);
  font-size: 13px;
  gap: 6px 16px;
}
.coverage strong {
  color: var(--bc-text);
  font-size: 15px;
}
.coverage b,
.gap-count {
  color: #9a450c;
  font-variant-numeric: tabular-nums;
}
.hint {
  margin: 0 0 12px;
  color: #52647c;
  font-size: 13px;
  line-height: 1.6;
}
.month-scroll {
  overflow: auto;
  max-height: 68dvh;
  border: 1px solid var(--bc-border);
  border-radius: 12px;
  isolation: isolate;
}
table {
  width: 100%;
  border-spacing: 0;
  border-collapse: separate;
  text-align: center;
  font-size: 14px;
}
th,
td {
  padding: 0;
  background: white;
  border-bottom: 1px solid var(--bc-border);
  border-right: 1px solid var(--bc-border);
  overflow-wrap: anywhere;
}
tr > *:last-child {
  border-right: 0;
}
thead {
  position: sticky;
  top: 0;
  z-index: 3;
}
thead th {
  background: #f4f7fb;
  min-width: 184px;
}
thead strong {
  display: block;
  padding: 10px 6px;
}
.labels {
  display: grid;
  grid-template-columns: 1fr 1fr;
  font-size: 12px;
}
.labels span {
  padding: 6px;
  background: #eaf2ff;
  color: #204da1;
}
.labels span + span {
  background: #f1edff;
  color: #564396;
}
.corner,
.date-cell {
  position: sticky;
  left: 0;
  width: 76px;
  min-width: 76px;
  background: #f8fafc;
  z-index: 1;
}
.date-cell button {
  font-variant-numeric: tabular-nums;
  display: grid;
  gap: 1px;
  justify-items: center;
  padding: 6px 0;
}
.date-cell span,
.mobile-job small {
  font-size: 12px;
  color: #52647c;
  font-weight: 400;
}
.weekend button span {
  color: #a2450e;
}
.current .date-cell {
  box-shadow: inset 3px 0 var(--bc-primary);
  background: #edf4ff;
}
.gap-count,
.mobile-job,
.mobile-labels {
  display: none;
}
button {
  width: 100%;
  cursor: pointer;
  color: inherit;
  min-height: 44px;
  overflow-wrap: anywhere;
}
button:focus-visible {
  outline: 2px solid var(--bc-primary);
  outline-offset: -2px;
}
button:hover {
  box-shadow: inset 0 0 0 1px var(--bc-primary);
}
.job-line {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
}
.slot {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  min-width: 0;
  min-height: 48px;
}
.slot.night {
  border-left: 1px solid var(--bc-border);
}
.names,
.other {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  flex-wrap: wrap;
  padding: 6px;
  font-weight: 500;
}
.names span,
.other span {
  max-width: 100%;
}
.day .names {
  color: #214f9c;
}
.night .names {
  color: #51449b;
}
.names small {
  font-size: 11px;
  padding-left: 3px;
  color: #864414;
}
.slot .names + .gap {
  min-height: 32px;
}
.gap {
  color: #93440d;
  background: #fff7ed;
  font-size: 13px;
}
.inactive {
  align-self: center;
  color: #65758b;
  font-size: 12px;
}
.other {
  grid-column: 1/-1;
  min-height: 32px;
  border-top: 1px dashed var(--bc-border);
  color: #475569;
  font-size: 12px;
}
@container (max-width:680px) {
  .filters {
    gap: 8px;
  }
  .job-select {
    flex: 1 1 106px;
    min-width: 106px;
  }
  .coverage {
    gap: 6px 12px;
    margin-top: 12px;
  }
  .coverage strong {
    font-size: 14px;
  }
  .month-scroll.single table {
    table-layout: fixed;
  }
  .month-scroll {
    max-height: 66dvh;
  }
  thead th {
    min-width: 0;
  }
  .corner,
  .date-cell {
    min-width: 60px;
    width: 60px;
  }
  .names,
  .other {
    font-size: 13px;
    padding: 6px 3px;
  }
  .month-scroll:not(.single) table,
  .month-scroll:not(.single) tbody,
  .month-scroll:not(.single) tr,
  .month-scroll:not(.single) td {
    display: block;
  }
  .month-scroll:not(.single) thead {
    display: none;
  }
  .month-scroll:not(.single) .date-cell {
    display: block;
    width: 100%;
    position: sticky;
    top: 0;
    z-index: 2;
    background: #eaf0f9;
    border-right: 0;
  }
  .month-scroll:not(.single) .date-cell button {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 38px;
    padding: 6px 10px;
  }
  .month-scroll:not(.single) .gap-count {
    display: block;
    margin-left: auto;
    font-size: 12px;
  }
  .month-scroll:not(.single) .job-line {
    grid-template-columns: minmax(58px, 0.86fr) 1fr 1fr;
  }
  .month-scroll:not(.single) .mobile-job {
    display: grid;
    place-content: center;
    font-size: 13px;
    line-height: 1.4;
    padding: 4px;
    border-right: 1px solid var(--bc-border);
  }
  .month-scroll:not(.single) td {
    border-right: 0;
  }
  .month-scroll:not(.single) .mobile-labels {
    display: grid;
    grid-template-columns: minmax(58px, 0.86fr) 1fr 1fr;
    background: white;
    align-items: center;
    font-size: 12px;
  }
  .mobile-labels span {
    padding: 5px 0;
  }
  .mobile-labels span:nth-child(2) {
    color: #204da1;
    background: #eff6ff;
  }
  .mobile-labels span:last-child {
    color: #564396;
    background: #f3f0ff;
  }
  .month-scroll:not(.single) .slot button {
    flex: 1;
  }
  .month-scroll:not(.single) .other {
    grid-column: 2/-1;
  }
}
</style>
