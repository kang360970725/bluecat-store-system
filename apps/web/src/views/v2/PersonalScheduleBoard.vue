<template>
  <section class="personal-board">
    <div class="summary">
      <strong>{{ staff.length }} 名员工</strong
      ><span>已设规则 {{ configured }} 人</span>
      <button class="expand layout-switch" @click="compact = !compact">
        {{ compact ? '切换员工卡片' : '查看全员月表' }}
      </button>
    </div>
    <n-empty v-if="!staff.length" description="本店暂无在职员工" />
    <template v-else-if="compact">
      <div v-if="dates.length > 7" class="jump">
        <span>跳到</span>
        <button
          v-for="(date, i) in dates.filter((_, i) => i % 7 === 0)"
          :key="date"
          @click="jumpTo(i * 7)"
        >
          {{ shortDate(date) }}
        </button>
      </div>
      <div
        ref="roster"
        class="roster-scroll"
        tabindex="0"
        aria-label="全员月表"
      >
        <table :style="{ '--days': dates.length }">
          <thead>
            <tr>
              <th>员工</th>
              <th
                v-for="date in dates"
                :key="date"
                :class="{ weekend: weekday(date) >= 5 }"
              >
                {{ Number(date.slice(8))
                }}<small>{{ weekdays[weekday(date)] }}</small>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in people" :key="item.job.id">
              <th scope="row">
                <button
                  class="employee-name"
                  :disabled="
                    !editable || period.status !== 'DRAFT' || !item.days.length
                  "
                  :aria-label="item.job.employee.name + ' 设置排班'"
                  @click="open(item)"
                >
                  {{ item.job.employee.name
                  }}<small :class="{ warning: item.rule?.problem }">{{
                    item.rule?.problem
                      ? '检查规则'
                      : '上 ' + item.work + ' 休 ' + item.rest
                  }}</small>
                </button>
              </th>
              <td v-for="d in item.calendar" :key="d.date" :class="d.tone">
                <button
                  :disabled="
                    !editable ||
                    !d.eligible ||
                    period.status === 'LOCKED' ||
                    !!d.assignment?.lockedAt
                  "
                  :title="d.description"
                  :aria-label="d.description"
                  @click="
                    period.status === 'DRAFT'
                      ? open(item, d.date)
                      : emit('edit', item.job, d.date)
                  "
                >
                  {{ d.label }}<small v-if="d.jobName">{{ d.jobName }}</small
                  ><sup v-if="d.overtime">加</sup>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted roster-tip">
        <span v-if="editable && period.status === 'DRAFT'"
          >点姓名设置循环，点日期安排班次或从当天起排。</span
        >
        <span v-else-if="editable && period.status !== 'LOCKED'"
          >已发布，可点日期补排或调整单日班次。</span
        >
        <span v-if="people.some((p) => p.days.length !== dates.length)"
          >灰色「—」表示当日本店无有效任职，请核对任职日期。</span
        >
      </p>
    </template>
    <template v-else>
      <article
        v-for="item in people"
        :key="item.job.employee.id"
        class="person-row"
      >
        <div class="row-head">
          <div class="identity">
            <strong>{{ item.job.employee.name }}</strong>
            <span
              >{{ item.job.position.name }} ·
              {{ item.job.employee.employeeNo }}</span
            >
          </div>
          <n-button
            v-if="editable && period.status === 'DRAFT'"
            secondary
            type="primary"
            :disabled="!item.days.length"
            @click="open(item)"
          >
            {{ item.rule ? '调整规则' : '设置排班' }}
          </n-button>
        </div>
        <p v-if="item.rule?.problem" class="warning">
          {{ item.rule.problem }}，请调整个人规则。
        </p>
        <div class="summary">
          <span>{{ item.rule ? describe(item.rule.cycle) : '未设循环' }}</span>
          <span
            >上 {{ item.work }} 天 · 休 {{ item.rest }} 天 · 未排
            {{ item.days.length - item.work - item.rest }} 天</span
          >
        </div>
        <div v-if="item.days.length" class="strip">
          <button
            v-for="day in item.days.slice(
              0,
              expanded.has(item.job.employee.id) ? undefined : 7
            )"
            :key="day.date"
            :class="{
              off: day.assignment?.isRest,
              filled: day.assignment && !day.assignment.isRest
            }"
            :disabled="
              !editable ||
              period.status === 'LOCKED' ||
              !!day.assignment?.lockedAt
            "
            @click="
              period.status === 'DRAFT'
                ? open(item, day.date)
                : emit('edit', item.job, day.date)
            "
          >
            <small>{{ shortDate(day.date) }}</small>
            <b>{{
              day.assignment?.isRest
                ? '休息'
                : day.assignment?.position.name || '未排'
            }}</b>
            <small v-if="day.assignment?.shift">{{
              day.assignment.shift.name
            }}</small>
          </button>
        </div>
        <small v-else>本期尚未入职</small>
        <button
          v-if="item.days.length > 7"
          class="expand"
          :aria-expanded="expanded.has(item.job.employee.id)"
          @click="toggleMonth(item.job.employee.id)"
        >
          {{
            expanded.has(item.job.employee.id) ? '收起整月安排' : '查看整月安排'
          }}
        </button>
      </article>
    </template>
    <n-modal
      v-model:show="visible"
      preset="card"
      class="bc-modal-md"
      :title="selected?.job.employee.name + ' · 个人排班'"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      content-style="overflow-y:auto;max-height:calc(100dvh - 210px)"
    >
      <div v-if="selected" class="cycle-form">
        <div class="mode" role="group" aria-label="排班方式">
          <button
            :aria-pressed="mode === 'dates'"
            :disabled="saving"
            @click="switchMode('dates')"
          >
            按班次
          </button>
          <button
            :aria-pressed="mode === 'cycle'"
            :disabled="saving"
            @click="switchMode('cycle')"
          >
            按周期
          </button>
        </div>
        <template v-if="mode === 'dates'">
          <span v-if="selected.days.length !== dates.length" class="muted"
            >「无任职」日期不能补排，请核对员工在本店的任职日期。</span
          >
          <ScheduleChoices
            :options="options"
            :disabled="saving"
            :position="datePosition"
            @update:position="pickPosition"
            :shift="dateShift"
            @update:shift="pickShift"
            @settings="emit('settings')"
          />
          <div class="date-panel">
            <div class="row-head">
              <strong>{{ dateHeading }}</strong>
              <span class="muted">{{ dateHint }}</span>
            </div>
            <div class="shortcuts">
              <button
                :disabled="saving || !anchorDate || !canPaint"
                @click="selectDates('weekday')"
              >
                每周{{ weekdayLabel }}
              </button>
              <button
                :disabled="saving || !emptyCount || !canPaint"
                @click="selectDates('empty')"
              >
                未排的 {{ emptyCount }} 天
              </button>
              <button :disabled="saving || !history.length" @click="undo">
                撤销
              </button>
              <button :disabled="saving || !picked.length" @click="clearPlan">
                清空
              </button>
            </div>
            <div class="calendar">
              <small v-for="w in weekdays" :key="w">{{ w }}</small>
              <button
                v-for="(day, i) in selected.calendar"
                :key="day.date"
                :style="
                  i === 0 ? { gridColumnStart: weekday(day.date) + 1 } : {}
                "
                :disabled="
                  saving || !day.eligible || !!day.assignment?.lockedAt
                "
                :aria-pressed="!!plan[day.date] || pending.has(day.date)"
                :class="dayClass(day)"
                :title="dayDescription(day)"
                :aria-label="dayDescription(day)"
                @click="toggleDate(day.date)"
              >
                <b>{{ day.date.slice(8, 10) }}</b>
                <small>{{ dayLabel(day) }}</small>
                <small
                  v-if="plan[day.date] && plan[day.date].shiftValue !== 'REST'"
                  >{{ positionName(plan[day.date].positionId) }}</small
                >
              </button>
            </div>
            <p class="muted">换班后点日期改班，再点同一日期恢复原安排。</p>
            <button
              v-if="picked.length === 1"
              class="expand"
              :disabled="saving"
              @click="openDetail"
            >
              单日详情、备注与加班 →
            </button>
          </div>
        </template>
        <template v-else>
          <div class="cycle-origin">
            <strong>循环从哪天开始</strong>
            <n-select
              v-model:value="cycleStart"
              :options="startOptions"
              :disabled="saving"
              aria-label="循环开始日期"
              @update:value="resetStart"
            />
          </div>
          <div class="templates">
            <button
              v-for="t in templates"
              :key="t.name"
              :aria-pressed="preset === t.name"
              :disabled="saving"
              @click="apply(t)"
            >
              {{ t.name }}
            </button>
          </div>
          <div class="row-head">
            <strong>{{ steps.length }} 天循环</strong>
            <div class="inline">
              轮次<n-select
                class="phase"
                v-model:value="phase"
                :options="phases"
                :disabled="saving"
              />
            </div>
          </div>
          <div
            class="cycle-days"
            :class="{ four: steps.length === 4 }"
            role="group"
            aria-label="选择循环日"
          >
            <button
              v-for="(step, i) in steps"
              :key="i"
              :aria-pressed="activeDay === i"
              :disabled="saving"
              @click="activeDay = i"
            >
              <small>第 {{ i + 1 }} 天</small>
              <strong>{{
                step.shiftId === null ? '休息' : positionName(step.positionId)
              }}</strong>
              <small v-if="step.shiftId !== null">{{
                shiftName(step.shiftId)
              }}</small>
            </button>
          </div>
          <div class="row-head">
            <strong>编辑第 {{ activeDay + 1 }} 天</strong>
            <button
              class="text-action"
              :disabled="saving || steps.length === 1"
              @click="remove(activeDay)"
            >
              移除这天
            </button>
          </div>
          <ScheduleChoices
            :options="options"
            :disabled="saving"
            :position="activeStep.positionId"
            :shift="activeStep.shiftId ?? 'REST'"
            @update:position="changePosition"
            @update:shift="changeShift"
            @settings="emit('settings')"
          />
          <div class="shortcuts cycle-actions">
            <button
              :disabled="saving || !activeStep.positionId"
              @click="setPosition(activeStep.positionId)"
            >
              工作日同岗位
            </button>
            <button
              :disabled="saving || !activeStep.shiftId"
              @click="activeStep.shiftId && setShift(activeStep.shiftId)"
            >
              工作日同班次
            </button>
            <button
              :disabled="saving || steps.length >= 31"
              @click="add(false)"
            >
              ＋ 工作日
            </button>
            <button :disabled="saving || steps.length >= 31" @click="add(true)">
              ＋ 休息日
            </button>
          </div>
          <div class="preview">
            <strong
              >本期预览 · 上 {{ previewWork }} 天，休
              {{ preview.length - previewWork }} 天</strong
            >
            <div class="strip">
              <span
                v-for="d in preview.slice(0, 7)"
                :key="d.date"
                :class="d.off ? 'off' : 'filled'"
                ><small>{{ shortDate(d.date) }}</small
                ><b>{{ d.name }}</b
                ><small>{{ d.shift }}</small></span
              >
            </div>
            <p>
              从
              {{ cycleStart }}
              起循环，之前的日期保持不变。跨月接着排，仅更新本人草稿，遇到后续新规则即停止。
            </p>
            <n-checkbox
              v-if="manualCount"
              v-model:checked="replaceManual"
              :disabled="saving"
              >覆盖本期已有的 {{ manualCount }} 天手动或批量安排</n-checkbox
            >
          </div>
        </template>
      </div>
      <template #footer>
        <n-checkbox
          v-if="mode === 'dates' && visitedCycle && Object.keys(plan).length"
          v-model:checked="includeCycle"
          :disabled="saving"
          >同时应用 {{ cycleStart }} 起的循环</n-checkbox
        >
        <div v-if="mode === 'dates'" class="result" aria-live="polite">
          <span>{{ changeSummary || '仅修改本期选中的日期' }}</span>
          <span v-if="changed.length"
            >新增 {{ added }} 天 · 修改 {{ changed.length - added }} 天</span
          >
        </div>
        <div v-else-if="selected" class="result">
          <span>{{ cycleStart }} 起跨月循环</span>
          <span v-if="changed.length"
            >同时保存 {{ changed.length }} 天单独安排，单独安排优先</span
          >
          <span v-if="manualCount"
            >{{ replaceManual ? '覆盖本期' : '保留' }}
            {{ manualCount }} 天原安排</span
          >
        </div>
        <p v-if="error" role="alert" class="warning">{{ error }}</p>
        <n-space justify="end"
          ><n-button :disabled="saving" @click="visible = false">取消</n-button>
          <n-button
            v-if="mode === 'dates'"
            type="primary"
            :loading="saving"
            :disabled="!changed.length"
            @click="includeCycle ? save() : saveDates()"
            >{{
              includeCycle ? '保存班次和循环' : '保存 ' + changed.length + ' 天'
            }}</n-button
          >
          <n-button
            v-else
            type="primary"
            :loading="saving"
            :disabled="!cycleStart"
            @click="save"
            >应用个人排班</n-button
          ></n-space
        >
      </template>
    </n-modal>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useMessage } from 'naive-ui';
import {
  eligibleOn,
  paintDates,
  dateChanges,
  type DatePlan
} from './schedule-date-plan';
import { shiftBucket } from './position-month';
import ScheduleChoices from './ScheduleChoices.vue';
import { NSelect } from '@/components/Select';
import {
  savePersonalSchedule,
  saveScheduleDates,
  type V2ScheduleDetail,
  type V2ScheduleOptions,
  type PersonalScheduleDay
} from '@/api/v2-operations';
type Job = V2ScheduleOptions['employments'][number];
type Step = PersonalScheduleDay;
const props = defineProps<{
  period: V2ScheduleDetail;
  options: V2ScheduleOptions;
  staff: Job[];
  dates: string[];
  editable: boolean;
}>();
const emit = defineEmits<{
  saved: [];
  settings: [];
  edit: [
    job: Job,
    date: string,
    selection?: { positionId: string; shiftValue: string }
  ];
}>();
const message = useMessage();
const roster = ref<HTMLElement>();
function jumpTo(index: number) {
  const box = roster.value;
  const header = box?.querySelectorAll<HTMLTableCellElement>('thead th');
  if (box && header?.[index + 1])
    box.scrollLeft = header[index + 1].offsetLeft - header[1].offsetLeft;
}
const compact = ref(true);
const expanded = ref(new Set<string>());
function toggleMonth(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id);
  else expanded.value.add(id);
}
function shortDate(date: string) {
  return props.period.startsOn.slice(0, 7) === props.period.endsOn.slice(0, 7)
    ? date.slice(8, 10) + '日'
    : date.slice(5);
}
const people = computed(() => {
  const assignments = new Map(
    props.period.assignments
      .filter((a) => !a.overtime)
      .map((a) => [a.employee.id + ':' + a.workDate.slice(0, 10), a])
  );
  const extras = new Map(
    props.period.assignments
      .filter((a) => a.overtime)
      .map((a) => [a.employee.id + ':' + a.workDate.slice(0, 10), a])
  );
  return props.staff.map((job) => {
    const rule = props.period.personalRules?.find(
      (r) => r.employeeId === job.employee.id
    );
    const calendar = props.dates.map((date) => {
      const key = job.employee.id + ':' + date;
      const assignment = assignments.get(key);
      const overtime = extras.get(key);
      const eligible = eligibleOn(job, date, props.period.previousEmployments);
      const entry = overtime ?? assignment;
      const label = entry?.isRest
        ? '休'
        : (entry?.shift?.name ?? (eligible ? '未排' : '—'));
      const jobName = entry && !entry.isRest ? entry.position.name : '';
      const tone = !eligible
        ? 'inactive'
        : !entry
          ? 'empty'
          : entry.isRest
            ? 'rest'
            : shiftBucket(entry.shift);
      const shift = entry?.shift;
      const description = [
        job.employee.name,
        date,
        label,
        jobName,
        shift &&
          shift.startsAt +
            '–' +
            (shift.spansNextDay ? '次日' : '') +
            shift.endsAt,
        overtime && '加班',
        !eligible && '当日本店无有效任职',
        assignment?.lockedAt && '已锁定'
      ]
        .filter(Boolean)
        .join(' ');
      return {
        date,
        assignment,
        eligible,
        label,
        jobName,
        tone,
        description,
        overtime
      };
    });
    const days = calendar.filter((d) => d.eligible);
    return {
      job,
      rule,
      calendar,
      days,
      work: days.filter((d) => d.assignment && !d.assignment.isRest).length,
      rest: days.filter((d) => d.assignment?.isRest).length
    };
  });
});
const configured = computed(() => people.value.filter((p) => p.rule).length);
const selected = ref<(typeof people.value)[number]>();
const visible = ref(false),
  saving = ref(false),
  error = ref(''),
  replaceManual = ref(false);
const steps = ref<Step[]>([]),
  phase = ref(0),
  preset = ref(''),
  basePosition = ref(''),
  baseShift = ref<string | null>(null);
const templates = [
  { name: '上4休2', work: 4, rest: 2 },
  { name: '上3休1', work: 3, rest: 1 },
  { name: '白白夜夜休休', work: 4, rest: 2 },
  { name: '固定班', work: 1, rest: 0 }
];
const positions = computed(() =>
  props.options.positions.map((p) => ({ value: p.id, label: p.name }))
);
const shifts = computed(() =>
  props.options.shifts.map((s) => ({
    value: s.id,
    label: s.name
  }))
);
const phases = computed(() =>
  steps.value.map((_, i) => ({ label: '第 ' + (i + 1) + ' 天', value: i }))
);
const cycleStart = ref('');
const includeCycle = ref(false),
  visitedCycle = ref(false);
const startOptions = computed(
  () =>
    selected.value?.days
      .filter(
        (d) =>
          d.date >= selected.value!.job.startedOn.slice(0, 10) &&
          !d.assignment?.lockedAt
      )
      .map((d) => ({
        value: d.date,
        label: d.date + ' 周' + weekdays[weekday(d.date)]
      })) ?? []
);
function resetStart() {
  phase.value = 0;
  replaceManual.value = false;
}
const cycleDays = computed(
  () => selected.value?.days.filter((d) => d.date >= cycleStart.value) ?? []
);
const manualCount = computed(
  () =>
    cycleDays.value.filter(
      (d) => d.assignment && !d.assignment.personalRuleId && !plan.value[d.date]
    ).length
);
function describe(cycle: Step[]) {
  const n = cycle.filter((d) => d.shiftId !== null).length;
  const multi =
    new Set(cycle.filter((d) => d.shiftId !== null).map((d) => d.positionId))
      .size > 1;
  return (
    (multi ? '多岗轮换 · ' : '') +
    (n === 1 && cycle.length === 1
      ? '固定班'
      : cycle.length + ' 天循环 · 上 ' + n + ' 休 ' + (cycle.length - n))
  );
}
function apply(t: (typeof templates)[number]) {
  const day = props.options.shifts.find((s) => shiftBucket(s) === 'day')?.id;
  const night = props.options.shifts.find(
    (s) => shiftBucket(s) === 'night'
  )?.id;
  activeDay.value = 0;
  preset.value = t.name;
  phase.value = 0;
  steps.value = Array.from({ length: t.work + t.rest }, (_, i) => ({
    positionId: basePosition.value,
    shiftId:
      i >= t.work
        ? null
        : t.name === '白白夜夜休休'
          ? ((i >= 2 ? night : day) ?? '')
          : (baseShift.value ?? '')
  }));
}
function open(item: (typeof people.value)[number], date?: string) {
  activeDay.value = 0;
  selected.value = item;
  mode.value = date || !startOptions.value.length ? 'dates' : 'cycle';
  visitedCycle.value = mode.value === 'cycle';
  includeCycle.value = false;
  const firstDay = startOptions.value[0]?.value ?? '';
  const priorStart = item.rule?.cycleStartsOn?.slice(0, 10);
  cycleStart.value =
    date && date >= firstDay
      ? date
      : priorStart && startOptions.value.some((s) => s.value === priorStart)
        ? priorStart
        : firstDay;
  error.value = '';
  replaceManual.value = false;
  const first = item.rule?.cycle.find((d) => d.shiftId);
  basePosition.value =
    positions.value.find((p) => p.value === first?.positionId)?.value ??
    positions.value.find((p) => p.value === item.job.position.id)?.value ??
    '';
  baseShift.value =
    shifts.value.find((s) => s.value === first?.shiftId)?.value ??
    props.options.shifts.find((s) => shiftBucket(s) === 'day')?.id ??
    shifts.value[0]?.value ??
    null;
  if (item.rule) {
    preset.value = '';
    steps.value = item.rule.cycle.map((d) => ({
      positionId: positions.value.some((p) => p.value === d.positionId)
        ? d.positionId
        : '',
      shiftId:
        d.shiftId === null
          ? null
          : shifts.value.some((s) => s.value === d.shiftId)
            ? d.shiftId
            : ''
    }));
    phase.value =
      Math.floor(
        (Date.parse(cycleStart.value || item.days[0].date) -
          Date.parse(item.rule.anchorOn.slice(0, 10))) /
          86400000
      ) % steps.value.length;
  } else apply(templates[0]);
  if (date) phase.value = 0;
  const start =
    item.days.find((d) => d.date === date) ??
    item.days.find((d) => !d.assignment) ??
    item.days.find((d) => !d.assignment?.lockedAt);
  anchorDate.value = start?.date ?? '';
  pending.value = new Set(date ? [date] : []);
  plan.value = {};
  history.value = [];
  datePosition.value =
    positions.value.find((p) => p.value === start?.assignment?.position.id)
      ?.value ?? basePosition.value;
  dateShift.value = '';
  visible.value = true;
}
const activeDay = ref(0);
const activeStep = computed(() => steps.value[activeDay.value]);
function changePosition(id: string) {
  activeStep.value.positionId = id;
  basePosition.value = id;
}
function changeShift(id: string) {
  activeStep.value.shiftId = id === 'REST' ? null : id;
  if (id !== 'REST') baseShift.value = id;
  preset.value = '';
}
function positionName(id: string) {
  return positions.value.find((p) => p.value === id)?.label ?? '待选岗位';
}
function shiftName(id: string) {
  return props.options.shifts.find((s) => s.id === id)?.name ?? '待选班次';
}

type Day = (typeof people.value)[number]['days'][number];
const mode = ref<'cycle' | 'dates'>('cycle');
const plan = ref<DatePlan>({});
const pending = ref(new Set<string>());
const history = ref<DatePlan[]>([]);
const anchorDate = ref('');
const datePosition = ref('');
const dateShift = ref('');
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const weekday = (date: string) => (new Date(date).getUTCDay() + 6) % 7;
const weekdayLabel = computed(() => weekdays[weekday(anchorDate.value)]);
const dateHeading = computed(() => {
  const start = props.period.startsOn.slice(0, 7),
    end = props.period.endsOn.slice(0, 7);
  return start === end
    ? start.replace('-', ' 年 ') + ' 月'
    : start + ' 至 ' + end;
});
const canPaint = computed(
  () =>
    positions.value.some((p) => p.value === datePosition.value) &&
    (dateShift.value === 'REST' ||
      shifts.value.some((s) => s.value === dateShift.value))
);
const dateHint = computed(() => {
  if (!datePosition.value) return '请先选岗位';
  if (!canPaint.value)
    return pending.value.size === 1
      ? '为 ' + [...pending.value][0].slice(8) + ' 日选班次'
      : pending.value.size
        ? '为已选 ' + pending.value.size + ' 天选班次'
        : '请先选班次';
  return (
    (dateShift.value === 'REST' ? '休息' : shiftName(dateShift.value)) +
    ' · 点日期安排'
  );
});
const emptyCount = computed(
  () =>
    selected.value?.days.filter((d) => !d.assignment && !plan.value[d.date])
      .length ?? 0
);
const picked = computed(
  () =>
    selected.value?.days.filter(
      (d) => plan.value[d.date] || pending.value.has(d.date)
    ) ?? []
);
const changed = computed(() =>
  dateChanges(
    selected.value?.days ?? [],
    plan.value,
    mode.value === 'cycle' || includeCycle.value ? cycleStart.value : undefined
  )
);
const added = computed(
  () => changed.value.filter((d) => !d.assignmentId).length
);
const changeSummary = computed(() => {
  const counts = new Map<string, number>();
  for (const day of changed.value) {
    const name = day.isRest ? '休息' : shiftName(day.shiftId ?? '');
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => name + ' ' + count + ' 天')
    .join(' · ');
});
function dayLabel(d: Day) {
  if (!d.eligible) return '无任职';
  if (d.assignment?.lockedAt) return '锁定';
  const entry = plan.value[d.date];
  if (entry)
    return entry.shiftValue === 'REST' ? '休息' : shiftName(entry.shiftValue);
  if (d.assignment?.isRest) return '休息';
  return d.assignment?.shift?.name ?? '未排';
}
function dayClass(d: Day) {
  const choice = plan.value[d.date];
  if (!choice) return pending.value.has(d.date) ? 'pending' : '';
  if (choice.shiftValue === 'REST') return 'rest';
  const shift = props.options.shifts.find((s) => s.id === choice.shiftValue);
  return !shift
    ? 'invalid'
    : shift.spansNextDay || /晚|夜|night/i.test(shift.name + shift.code)
      ? 'night'
      : 'day';
}
function dayDescription(d: Day) {
  const entry = plan.value[d.date];
  const shift = entry
    ? props.options.shifts.find((s) => s.id === entry.shiftValue)
    : d.assignment?.shift;
  const position = entry
    ? positionName(entry.positionId)
    : d.assignment?.position.name;
  return [
    d.date,
    dayLabel(d),
    shift && position,
    shift &&
      shift.startsAt + '–' + (shift.spansNextDay ? '次日' : '') + shift.endsAt
  ]
    .filter(Boolean)
    .join(' ');
}
function switchMode(next: 'cycle' | 'dates') {
  if (mode.value === next) return;
  if (next === 'cycle') {
    if (!startOptions.value.length) {
      error.value = '本期无当前任职日期，请按班次补排。';
      return;
    }
    if (pending.value.size === 1) {
      const [date] = pending.value;
      if (!startOptions.value.some((d) => d.value === date)) {
        error.value = '该日属于此前任职，请按班次补排。';
        return;
      }
      cycleStart.value = date;
      resetStart();
      pending.value.clear();
    }
    visitedCycle.value = true;
  }
  mode.value = next;
  error.value = '';
}
function remember(next: DatePlan) {
  history.value.push(plan.value);
  if (history.value.length > 50) history.value.shift();
  plan.value = next;
  error.value = '';
}
function undo() {
  const previous = history.value.pop();
  if (previous) plan.value = previous;
  pending.value.clear();
  error.value = '';
}
function clearPlan() {
  if (Object.keys(plan.value).length) remember({});
  pending.value.clear();
  includeCycle.value = false;
}
function paint(dates: string[], fillOnly = false) {
  if (!canPaint.value || !dates.length) return;
  remember(
    paintDates(
      plan.value,
      dates,
      { positionId: datePosition.value, shiftValue: dateShift.value },
      fillOnly
    )
  );
}
function pickPosition(id: string) {
  datePosition.value = id;
  if (pending.value.size && canPaint.value) pickShift(dateShift.value);
}
function pickShift(id: string) {
  dateShift.value = id;
  if (canPaint.value && pending.value.size) {
    paint([...pending.value]);
    pending.value.clear();
  }
}
function toggleDate(date: string) {
  anchorDate.value = date;
  if (!canPaint.value) {
    if (pending.value.has(date)) pending.value.delete(date);
    else pending.value.add(date);
    return;
  }
  paint([date]);
}
function selectDates(type: 'weekday' | 'empty') {
  const dates =
    selected.value?.days
      .filter(
        (d) =>
          !d.assignment?.lockedAt &&
          !plan.value[d.date] &&
          (type === 'empty'
            ? !d.assignment
            : weekday(d.date) === weekday(anchorDate.value))
      )
      .map((d) => d.date) ?? [];
  if (!dates.length)
    return message.info('这些日期都已安排，点具体日期可以改班');
  paint(dates, true);
}
function openDetail() {
  if (!selected.value || picked.value.length !== 1) return;
  const date = picked.value[0].date;
  visible.value = false;
  emit('edit', selected.value.job, date, plan.value[date]);
}
async function saveDates() {
  if (!selected.value || !changed.value.length || saving.value) return;
  const invalid = changed.value.find(
    (d) => !d.isRest && !shifts.value.some((s) => s.value === d.shiftId)
  );
  if (invalid)
    return (error.value = invalid.date + ' 的班次已更改，请重新选班');
  saving.value = true;
  error.value = '';
  try {
    const result = await saveScheduleDates(props.period.id, {
      employeeId: selected.value.job.employee.id,
      days: changed.value
    });
    visible.value = false;
    message.success('已保存 ' + result.changed + ' 天，后续循环不变');
    emit('saved');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
function setPosition(id: string) {
  basePosition.value = id;
  steps.value.forEach((s) => (s.positionId = id));
}
function setShift(id: string) {
  baseShift.value = id;
  steps.value.forEach((s) => {
    if (s.shiftId !== null) s.shiftId = id;
  });
  preset.value = '';
}
function remove(i: number) {
  steps.value.splice(i, 1);
  activeDay.value = Math.min(i, steps.value.length - 1);
  phase.value = Math.min(phase.value, steps.value.length - 1);
  preset.value = '';
}
function add(rest: boolean) {
  steps.value.push({
    positionId: basePosition.value,
    shiftId: rest ? null : (baseShift.value ?? '')
  });
  activeDay.value = steps.value.length - 1;
  preset.value = '';
}
const preview = computed(
  () =>
    cycleDays.value.map((day, i) => {
      const d = steps.value[(phase.value + i) % steps.value.length],
        a = day.assignment;
      const choice = plan.value[day.date];
      if (choice)
        return {
          date: day.date,
          off: choice.shiftValue === 'REST',
          name:
            choice.shiftValue === 'REST'
              ? '休息'
              : positionName(choice.positionId),
          shift:
            choice.shiftValue === 'REST' ? '' : shiftName(choice.shiftValue)
        };
      if (!replaceManual.value && a && !a.personalRuleId)
        return {
          date: day.date,
          off: a.isRest,
          name: a.isRest ? '休息' : a.position.name,
          shift: a.shift?.name
        };
      const off = d.shiftId === null;
      return {
        date: day.date,
        off,
        name: off
          ? '休息'
          : (positions.value.find((p) => p.value === d.positionId)?.label ??
            '待选'),
        shift: props.options.shifts.find((s) => s.id === d.shiftId)?.name
      };
    }) ?? []
);
const previewWork = computed(() => preview.value.filter((d) => !d.off).length);
async function save() {
  const item = selected.value;
  if (!item || saving.value) return;
  error.value = '';
  if (!cycleStart.value) return (error.value = '请选择循环开始日期');
  const first = steps.value.find((d) => d.shiftId);
  if (!first) return (error.value = '请选择至少一个工作日和班次');
  const cycle = steps.value.map((d) =>
    d.shiftId === null ? { ...d, positionId: first.positionId } : d
  );
  if (
    cycle.some(
      (d) =>
        !d.positionId ||
        (d.shiftId !== null && !shifts.value.some((s) => s.value === d.shiftId))
    )
  )
    return (error.value = '请补全每天的岗位和班次');
  saving.value = true;
  try {
    const result = await savePersonalSchedule(props.period.id, {
      employmentId: item.job.id,
      cycle,
      phase: phase.value,
      cycleStartsOn: cycleStart.value,
      overrides: changed.value.length ? changed.value : undefined,
      expectedRuleId: item.rule?.id ?? 0,
      replaceManual: replaceManual.value
    });
    visible.value = false;
    message.success(
      (changed.value.length
        ? '单独安排 ' + changed.value.length + ' 天，'
        : '') +
        '已更新 ' +
        result.drafts +
        ' 期草稿，生成 ' +
        result.generated +
        ' 天，保留 ' +
        result.preserved +
        ' 天原安排'
    );
    emit('saved');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
.personal-board {
  container-type: inline-size;
}
.jump {
  display: none;
}
@container (max-width:940px) {
  .jump {
    display: flex;
    align-items: center;
    gap: 3px;
    margin: 0 0 12px;
    color: var(--bc-muted);
    font-size: 12px;
  }
  .jump button {
    cursor: pointer;
    flex: 1;
    padding: 8px 0;
    color: #214f9c;
    background: #eff5ff;
    border-radius: 6px;
  }
}
@media (min-width: 1024px) and (pointer: fine) {
  .personal-board .roster-scroll button {
    min-height: 36px;
    padding: 1px;
  }
  .personal-board .roster-scroll {
    max-height: 76dvh;
  }
  .personal-board .summary {
    margin: 0 0 5px;
  }
}
.layout-switch {
  margin-left: auto;
}
.roster-scroll {
  max-height: 68dvh;
  overflow: auto;
  isolation: isolate;
  border: 1px solid var(--bc-border);
  border-radius: 12px;
}
.roster-scroll table {
  width: 100%;
  min-width: calc(96px + var(--days) * 27px);
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
  text-align: center;
  font-size: 12px;
  line-height: 1.35;
}
.roster-scroll th,
.roster-scroll td {
  padding: 0;
  border-right: 1px solid #fff;
  border-bottom: 1px solid #fff;
  background: #f3f6fa;
}
.roster-scroll th:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  width: 96px;
  border-right: 1px solid var(--bc-border);
}
.roster-scroll thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 5px 0;
  font-size: 13px;
}
.roster-scroll thead th:first-child {
  z-index: 3;
}
.roster-scroll .weekend {
  color: #9a4309;
}
.roster-scroll small {
  display: block;
  font-size: 11px;
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.roster-scroll button {
  position: relative;
  display: block;
  width: 100%;
  min-height: 46px;
  padding: 4px 1px;
  font-size: 12px;
  color: inherit;
  cursor: pointer;
}
.roster-scroll .employee-name {
  font-size: 14px;
  font-weight: 600;
  color: #234979;
}
.roster-scroll button:disabled {
  cursor: default;
}
.roster-scroll button:not(:disabled):is(:focus-visible, :hover) {
  outline: 2px solid var(--bc-primary);
  outline-offset: -2px;
}
.roster-scroll .day {
  background: #e4efff;
  color: #194a98;
}
.roster-scroll .night {
  background: #ece7ff;
  color: #55388d;
}
.roster-scroll .rest {
  background: #dff6ed;
  color: #13684b;
}
.roster-scroll .empty {
  background: #fff4e5;
  color: #935207;
}
.roster-scroll .inactive {
  color: #798599;
}
.roster-scroll sup {
  position: absolute;
  right: 0;
  top: 0;
  line-height: 1;
  background: #ffedd5;
  font-size: 10px;
  color: #9a4309;
}
.roster-tip {
  margin: 10px 0 0;
}
.cycle-origin {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}
.calendar button:disabled {
  opacity: 0.6;
}
@media (max-width: 760px) {
  .roster-scroll table {
    min-width: calc(84px + var(--days) * 46px);
  }
  .roster-scroll th:first-child {
    width: 84px;
  }
  .cycle-origin {
    grid-template-columns: 1fr;
    gap: 5px;
  }
}

.personal-board,
.cycle-form {
  min-width: 0;
  overflow-wrap: anywhere;
}
.row-head,
.identity,
.summary,
.inline,
.templates {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.row-head {
  justify-content: space-between;
}
.person-row {
  padding: 16px 0 8px;
  border-top: 1px solid var(--bc-border);
}
.identity strong,
.summary strong {
  color: var(--bc-text);
  font-size: 16px;
}
.identity span,
.summary,
.muted,
.preview p {
  color: #52647c;
  font-size: 13px;
}
.summary {
  margin: 6px 0 12px;
  gap: 5px 16px;
}
.strip {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.strip > * {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  justify-content: center;
  min-width: 0;
  text-align: center;
  min-height: 68px;
  background: #f4f7fb;
  color: #52647c;
  border-radius: 9px;
  padding: 6px 2px;
}
.strip b {
  font-size: 14px;
  font-weight: 600;
}
.strip small {
  font-size: 12px;
}
.strip .filled {
  background: #eaf2ff;
  color: #214f9c;
}
.strip .off {
  background: #e4f5ef;
  color: #11684e;
}
.expand {
  border: 0;
  background: transparent;
  width: fit-content;
  cursor: pointer;
  margin-top: 6px;
  color: var(--bc-primary);
  padding: 10px 0;
  font-size: 13px;
}
button:not(:disabled) {
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--bc-primary);
}
.strip button:not(:disabled):hover {
  box-shadow: inset 0 0 0 1px var(--bc-primary);
}
.cycle-form {
  display: grid;
  gap: 16px;
}
.templates button {
  background: #f4f7fb;
  padding: 9px 14px;
  border-radius: 10px;
  color: #334155;
  min-height: 40px;
}
.templates button[aria-pressed='true'] {
  background: #e6efff;
  color: #1d4ed8;
  font-weight: 600;
}
.mode,
.cycle-days,
.calendar {
  display: grid;
  gap: 6px;
}
.mode {
  grid-template-columns: 1fr 1fr;
  background: #f1f5f9;
  border-radius: 11px;
  padding: 4px;
}
.mode button {
  min-height: 38px;
  border-radius: 8px;
  color: #52647c;
}
.mode button[aria-pressed='true'] {
  background: white;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 1px 3px #0f172a18;
}
.cycle-days {
  grid-template-columns: repeat(auto-fit, minmax(min(76px, 100%), 1fr));
}
.cycle-days button,
.calendar button {
  display: grid;
  align-content: center;
  gap: 2px;
  border-radius: 9px;
  padding: 6px 2px;
  color: #334155;
  background: #f4f7fb;
  min-width: 0;
  min-height: 50px;
}
.cycle-days small,
.calendar small {
  font-size: 12px;
}
.cycle-days button[aria-pressed='true'],
.calendar button[aria-pressed='true'] {
  background: #2563eb;
  color: white;
}
.date-panel {
  display: grid;
  gap: 8px;
}
.calendar {
  grid-template-columns: repeat(7, minmax(0, 1fr));
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.calendar > small {
  color: #52647c;
}
.calendar button small {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.calendar button.pending {
  background: #eff6ff;
  color: #1d4ed8;
  box-shadow: inset 0 0 0 2px var(--bc-primary);
}
.calendar button.night {
  background: #51449b;
  color: white;
}
.calendar button.rest {
  background: #11755a;
  color: white;
}
.calendar button.invalid {
  background: #9a3412;
  color: white;
}
.result {
  max-height: 12dvh;
  overflow: auto;
}
.date-panel p {
  margin: 0;
}
.shortcuts,
.result {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.shortcuts button,
.text-action {
  color: #1d4ed8;
  min-height: 36px;
  padding: 6px 9px;
  border-radius: 8px;
  font-size: 13px;
  background: #eff6ff;
}
.text-action {
  color: #52647c;
  background: transparent;
}
.result {
  justify-content: space-between;
  color: #334155;
  font-size: 13px;
  margin-bottom: 10px;
  overflow-wrap: anywhere;
}
button:disabled {
  opacity: 0.6;
}
.inline .phase {
  width: 104px;
}
.preview {
  border-top: 1px solid var(--bc-border);
  padding-top: 12px;
  display: grid;
  gap: 10px;
}
.preview p {
  margin: 0;
}
.warning {
  color: #b45309;
  font-size: 13px;
  margin: 8px 0;
  overflow-wrap: anywhere;
  max-height: 12dvh;
  overflow: auto;
}
@media (max-width: 640px) {
  .identity {
    display: grid;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .strip {
    gap: 3px;
  }
  .strip b {
    font-size: 12px;
  }
  .strip small {
    font-size: 11px;
  }
  .strip > * {
    padding: 5px 1px;
  }
  .templates {
    gap: 6px;
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .templates button {
    padding: 6px;
    min-height: 44px;
  }
  .cycle-days.four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }
  .date-panel {
    gap: 6px;
  }
  .calendar {
    gap: 3px;
  }
  .calendar button {
    min-height: 45px;
    padding: 4px 1px;
  }
  .calendar button small {
    line-height: 1.3;
    font-size: 11px;
  }
  .cycle-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .shortcuts button {
    padding: 5px 7px;
  }
  .cycle-form {
    gap: 9px;
  }
  .row-head {
    gap: 6px;
  }
  .preview .strip {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
