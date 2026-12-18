<template>
  <section class="personal-board">
    <div class="summary">
      <strong>{{ staff.length }} 名员工</strong
      ><span>已设规则 {{ configured }} 人</span>
    </div>
    <n-empty v-if="!staff.length" description="本店暂无在职员工" />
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
          @click="emit('edit', item.job, day.date)"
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
        <div class="setup">
          <label
            >统一设置岗位<n-select
              :value="basePosition"
              :options="positions"
              :disabled="saving"
              @update:value="setPosition"
          /></label>
          <label
            >统一设置班次<n-select
              :value="baseShift"
              :options="shifts"
              placeholder="选择班次"
              :disabled="saving"
              @update:value="setShift"
          /></label>
        </div>
        <div class="row-head">
          <strong>循环 {{ steps.length }} 天</strong>
          <div class="inline">
            首日从<n-select
              class="phase"
              v-model:value="phase"
              :options="phases"
              :disabled="saving"
            />开始
          </div>
        </div>
        <span class="muted">每天可单独换岗、换班或设为休息</span>
        <div class="steps">
          <div v-for="(step, i) in steps" :key="i" class="step">
            <span>第 {{ i + 1 }} 天</span>
            <n-select
              v-if="step.shiftId !== null"
              :value="step.positionId || null"
              :options="positions"
              placeholder="岗位"
              :disabled="saving"
              @update:value="
                step.positionId = $event;
                preset = '';
              "
            />
            <span v-else class="muted">休息</span>
            <n-select
              :value="step.shiftId === null ? 'REST' : step.shiftId || null"
              :options="shiftChoices"
              placeholder="班次"
              :disabled="saving"
              @update:value="
                step.shiftId = $event === 'REST' ? null : $event;
                preset = '';
              "
            />
            <button
              class="remove"
              :aria-label="'移除第' + (i + 1) + '天'"
              :disabled="steps.length === 1 || saving"
              @click="remove(i)"
            >
              ×
            </button>
          </div>
        </div>
        <div class="inline">
          <n-button
            secondary
            :disabled="steps.length >= 31 || saving"
            @click="add(false)"
            >＋ 工作日</n-button
          >
          <n-button
            secondary
            :disabled="steps.length >= 31 || saving"
            @click="add(true)"
            >＋ 休息日</n-button
          >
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
            {{ selected.days[0]?.date }}
            起按天循环，跨月接着排。只更新本人的草稿，遇到后续新规则即停止。
          </p>
          <n-checkbox
            v-if="manualCount"
            v-model:checked="replaceManual"
            :disabled="saving"
            >覆盖本期已有的 {{ manualCount }} 天手动或批量安排</n-checkbox
          >
        </div>
      </div>
      <template #footer>
        <p v-if="error" role="alert" class="warning">{{ error }}</p>
        <n-space justify="end"
          ><n-button :disabled="saving" @click="visible = false">取消</n-button>
          <n-button type="primary" :loading="saving" @click="save"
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
import { NSelect } from '@/components/Select';
import {
  savePersonalSchedule,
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
const emit = defineEmits<{ saved: []; edit: [job: Job, date: string] }>();
const message = useMessage();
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
  return props.staff.map((job) => {
    const rule = props.period.personalRules?.find(
      (r) => r.employeeId === job.employee.id
    );
    const days = props.dates
      .filter(
        (d) =>
          d >= job.startedOn.slice(0, 10) &&
          (!job.endedOn || d <= job.endedOn.slice(0, 10))
      )
      .map((date) => ({
        date,
        assignment: assignments.get(job.employee.id + ':' + date)
      }));
    return {
      job,
      rule,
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
    label:
      s.name +
      ' ' +
      s.startsAt +
      '–' +
      (s.spansNextDay ? '次日' : '') +
      s.endsAt
  }))
);
const shiftChoices = computed(() => [
  { label: '休息', value: 'REST' },
  ...shifts.value
]);
const phases = computed(() =>
  steps.value.map((_, i) => ({ label: '第 ' + (i + 1) + ' 天', value: i }))
);
const manualCount = computed(
  () =>
    selected.value?.days.filter(
      (d) => d.assignment && !d.assignment.personalRuleId
    ).length ?? 0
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
  const day = props.options.shifts.find((s) =>
    /day|早|白/i.test(s.code + s.name)
  )?.id;
  const night = props.options.shifts.find((s) =>
    /night|晚|夜/i.test(s.code + s.name)
  )?.id;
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
function open(item: (typeof people.value)[number]) {
  selected.value = item;
  error.value = '';
  replaceManual.value = false;
  const first = item.rule?.cycle.find((d) => d.shiftId);
  basePosition.value =
    positions.value.find((p) => p.value === first?.positionId)?.value ??
    positions.value.find((p) => p.value === item.job.position.id)?.value ??
    '';
  baseShift.value =
    shifts.value.find((s) => s.value === first?.shiftId)?.value ??
    props.options.shifts.find((s) => /day|早|白/i.test(s.code + s.name))?.id ??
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
        (Date.parse(item.days[0].date) -
          Date.parse(item.rule.anchorOn.slice(0, 10))) /
          86400000
      ) % steps.value.length;
  } else apply(templates[0]);
  visible.value = true;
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
  phase.value = Math.min(phase.value, steps.value.length - 1);
  preset.value = '';
}
function add(rest: boolean) {
  steps.value.push({
    positionId: basePosition.value,
    shiftId: rest ? null : (baseShift.value ?? '')
  });
  preset.value = '';
}
const preview = computed(
  () =>
    selected.value?.days.map((day, i) => {
      const d = steps.value[(phase.value + i) % steps.value.length],
        a = day.assignment;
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
  const first = steps.value.find((d) => d.shiftId);
  if (!first) return (error.value = '请选择至少一个工作日和班次');
  const cycle = steps.value.map((d) =>
    d.shiftId === null ? { ...d, positionId: first.positionId } : d
  );
  if (cycle.some((d) => !d.positionId || d.shiftId === ''))
    return (error.value = '请补全每天的岗位和班次');
  saving.value = true;
  try {
    const result = await savePersonalSchedule(props.period.id, {
      employmentId: item.rule?.employmentId ?? item.job.id,
      cycle,
      phase: phase.value,
      expectedRuleId: item.rule?.id ?? 0,
      replaceManual: replaceManual.value
    });
    visible.value = false;
    message.success(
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
.setup {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
  gap: 10px;
}
.setup label {
  display: grid;
  min-width: 0;
  gap: 6px;
}
.inline .phase {
  width: 104px;
}
.steps {
  display: grid;
  gap: 8px;
}
.step {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) minmax(0, 1.5fr) 38px;
  gap: 8px;
  align-items: center;
}
.step > span {
  color: var(--bc-muted);
  font-size: 13px;
}
.remove {
  height: 40px;
  color: #52647c;
  font-size: 20px;
}
.remove:disabled {
  opacity: 0.3;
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
  .setup {
    grid-template-columns: 1fr;
  }
  .step {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) 34px;
    gap: 4px;
  }
  .step > span:first-child {
    grid-column: 1/-1;
  }
  .step :deep(.n-select) {
    min-width: 0;
  }
  .remove {
    min-height: 44px;
  }
  .row-head {
    gap: 6px;
  }
  .preview .strip {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
