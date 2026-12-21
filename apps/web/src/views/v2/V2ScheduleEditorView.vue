<template>
  <div class="page-stack schedule-page">
    <div class="schedule-head">
      <div>
        <n-button text @click="backToStore">← 返回门店工作台</n-button>
        <h1>{{ schedule ? storeDisplayName(schedule.store) : '排班管理' }}</h1>
        <p v-if="schedule">
          {{ shortDate(schedule.startsOn) }} 至 {{ shortDate(schedule.endsOn) }}
          <n-tag size="small" :type="statusType">{{ statusText }}</n-tag>
        </p>
      </div>
      <n-space v-if="schedule && options && !loadError && !loading">
        <n-button v-if="canManage" @click="openShifts">班次设置</n-button>
        <n-button
          v-if="canManage && schedule.status !== 'LOCKED'"
          @click="staffingOpen = true"
          >岗位人数</n-button
        >
        <n-button v-if="canManage" @click="successionOpen = true"
          >工作继承</n-button
        >
        <n-button
          v-if="canManage && schedule?.status === 'DRAFT'"
          secondary
          @click="copyPrevious"
          >复制上月排班</n-button
        >
        <n-button
          v-if="canManage && schedule?.status === 'DRAFT'"
          type="primary"
          secondary
          @click="openBatch"
          >批量排班</n-button
        >
        <n-button
          v-if="canManage && schedule?.status === 'DRAFT'"
          type="primary"
          @click="publish"
          >发布排班</n-button
        >
        <n-button
          v-if="canManage && schedule?.status === 'PUBLISHED'"
          type="warning"
          @click="lock"
          >锁定排班</n-button
        >
      </n-space>
    </div>

    <n-alert
      v-if="schedule?.status === 'LOCKED'"
      type="warning"
      :bordered="false"
    >
      该周期已锁定，历史排班和已产生考勤的班次不可修改。
    </n-alert>
    <n-alert v-else-if="matrixMode" type="info" :bordered="false">
      收银、外场建议每组 3
      人套用「白白夜夜休休」；客服、吧员和机动岗先配置本店班次，再按实际高峰期排班。
    </n-alert>

    <div v-if="matrixMode" class="metric-strip schedule-metrics">
      <div>
        <span>排班天数</span><strong>{{ allDates.length }}</strong>
      </div>
      <div>
        <span>在岗员工</span><strong>{{ employeeRows.length }}</strong>
      </div>
      <div>
        <span>工作班次</span><strong>{{ workCount }}</strong>
      </div>
      <div>
        <span>休息安排</span><strong>{{ restCount }}</strong>
      </div>
      <div :class="{ 'metric-warning': missingCount }">
        <span>未排日</span><strong>{{ missingCount }}</strong
        ><small>空白不等于休息</small>
      </div>
    </div>

    <n-card :bordered="false" class="schedule-board-card">
      <div class="board-toolbar">
        <n-radio-group v-model:value="viewMode" size="small">
          <n-radio-button value="PERSON">个人排班</n-radio-button>
          <n-radio-button value="POSITION">岗位排班</n-radio-button>
          <n-radio-button value="WEEK">周表</n-radio-button>
          <n-radio-button value="MONTH">月表</n-radio-button>
        </n-radio-group>
        <n-space v-if="viewMode === 'WEEK'" align="center">
          <n-button
            size="small"
            :disabled="weekStart === 0"
            @click="weekStart = Math.max(0, weekStart - 7)"
            >上一周</n-button
          >
          <span class="week-label">{{ weekLabel }}</span>
          <n-button
            size="small"
            :disabled="weekStart + 7 >= allDates.length"
            @click="weekStart += 7"
            >下一周</n-button
          >
        </n-space>
        <n-space>
          <n-button size="small" secondary @click="load">刷新</n-button>
          <n-button
            v-if="canManage && schedule?.status !== 'LOCKED' && matrixMode"
            size="small"
            type="primary"
            @click="openAdd"
            >添加单条</n-button
          >
        </n-space>
      </div>

      <n-alert v-if="loadError" type="error"
        >{{ loadError }} <n-button text @click="load">重试</n-button></n-alert
      >
      <n-spin v-else :show="loading">
        <PersonalScheduleBoard
          v-if="viewMode === 'PERSON' && options && schedule"
          :period="schedule"
          :options="options"
          :staff="employeeRows"
          :dates="allDates"
          :editable="canManage && !loading && !saving"
          @saved="load"
          @settings="openShifts"
          @edit="openCell"
        />
        <PositionScheduleBoard
          v-else-if="viewMode === 'POSITION' && options && schedule"
          v-model="selectedDate"
          :show-month="!!initialMonth"
          :dates="allDates"
          :positions="options.positions"
          :active-employees="activeEmployees"
          :available="available"
          :assignments="schedule.assignments"
          :editable="
            canManage && schedule.status !== 'LOCKED' && !loading && !saving
          "
          @add="chooseEmployee"
          @assign="openCell"
          @edit="adjustAssignment"
        />
        <template v-else-if="matrixMode">
          <div class="matrix-wrap">
            <table
              class="schedule-matrix"
              :class="{ monthly: viewMode === 'MONTH' }"
            >
              <thead>
                <tr>
                  <th class="employee-column">员工 / 岗位</th>
                  <th
                    v-for="date in visibleDates"
                    :key="date"
                    :class="{ weekend: isWeekend(date) }"
                  >
                    <span>{{ dayNumber(date) }}</span
                    ><small>{{ weekday(date) }}</small>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in employeeRows" :key="row.employee.id">
                  <th class="employee-column">
                    <strong>{{ row.employee.name }}</strong>
                    <small>
                      {{ row.position.name }} · 休
                      {{ employeeRestCount(row.employee.id) }} 天
                      <b
                        v-if="
                          positionRestTarget(row.position.name) &&
                          !schedule?.personalRules?.some(
                            (r) => r.employeeId === row.employee.id
                          )
                        "
                        :class="{
                          'rest-alert': employeeRestCount(row.employee.id) !== 4
                        }"
                        >/ 4</b
                      >
                    </small>
                  </th>
                  <td
                    v-for="date in visibleDates"
                    :key="date"
                    :title="cellFor(row.employee.id, date)?.shift?.startsAt"
                    :class="
                      employmentActiveOn(row, date)
                        ? cellClass(cellFor(row.employee.id, date))
                        : 'is-inactive'
                    "
                    @click="
                      canManage &&
                      employmentActiveOn(row, date) &&
                      openCell(row, date)
                    "
                  >
                    <template v-if="cellFor(row.employee.id, date)?.isRest">
                      <span class="cell-name">休息</span>
                    </template>
                    <template v-else-if="cellFor(row.employee.id, date)">
                      <span class="cell-name">{{
                        cellFor(row.employee.id, date)?.shift?.name
                      }}</span>
                      <small>{{
                        cellFor(row.employee.id, date)?.position.name
                      }}</small>
                      <small v-if="viewMode === 'WEEK'">{{
                        cellFor(row.employee.id, date)?.shift?.startsAt
                      }}</small>
                    </template>
                    <span
                      v-else-if="employmentActiveOn(row, date)"
                      class="cell-empty"
                      >+</span
                    >
                    <span
                      v-if="overtimeFor(row.employee.id, date)"
                      class="overtime-mark"
                      >加</span
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <n-empty v-if="!employeeRows.length" description="本店暂无在岗员工" />
        </template>
      </n-spin>
      <div v-if="matrixMode" class="matrix-legend">
        <span><i class="day" />早班 / 白班</span>
        <span><i class="night" />晚班 / 夜班</span>
        <span><i class="custom" />自定义班次</span>
        <span><i class="rest" />休息</span>
        <span><i class="missing" />未排</span>
      </div>
    </n-card>

    <StaffingSettings
      v-if="staffingOpen && options && schedule"
      :positions="options.positions"
      :store-id="schedule.storeId"
      :store-name="storeDisplayName(schedule.store)"
      @close="staffingOpen = false"
      @saved="
        staffingOpen = false;
        load();
      "
    />
    <n-modal
      v-model:show="cellOpen"
      preset="card"
      :title="cellForm.assignmentId ? '调整当日排班' : '安排当日班次'"
      class="bc-modal-sm"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      content-style="overflow-y:auto;max-height:calc(100dvh - 230px)"
    >
      <n-form label-placement="top" :disabled="saving">
        <p class="schedule-date">
          {{ cellForm.workDate }} · 周{{ weekday(cellForm.workDate) }}
        </p>
        <n-form-item label="当班岗位">
          <n-select
            v-model:value="cellForm.positionId"
            :options="positionOptions"
            placeholder="选择本店岗位"
          />
        </n-form-item>
        <n-form-item label="员工">
          <n-select
            v-if="pickingEmployee"
            :value="cellForm.employmentId || null"
            filterable
            :options="availableOptions"
            placeholder="选择当天未排班的员工"
            @update:value="selectEmployee"
          />
          <n-input v-else :value="cellEmployeeLabel" disabled />
        </n-form-item>
        <ScheduleChoices
          v-if="options"
          class="cell-choices"
          :options="options"
          :show-positions="false"
          :disabled="saving"
          v-model:shift="cellForm.shiftValue"
        />
        <n-form-item label="备注" :show-feedback="false"
          ><n-input
            v-model:value="cellForm.note"
            placeholder="可选，填写本次安排说明"
            type="textarea"
            maxlength="500"
        /></n-form-item>
      </n-form>
      <template #footer>
        <div v-if="cellError" class="schedule-error" role="alert">
          {{ cellError }}
        </div>
        <n-space justify="space-between">
          <n-space>
            <n-button
              v-if="cellForm.assignmentId"
              type="error"
              secondary
              :loading="saving"
              @click="removeCell"
              >删除安排</n-button
            >
            <n-button
              v-if="
                cellForm.employeeId &&
                (cellForm.isRest ||
                  !cellForm.assignmentId ||
                  overtimeFor(cellForm.employeeId, cellForm.workDate))
              "
              type="warning"
              secondary
              :disabled="saving"
              @click="openOvertime"
            >
              {{
                overtimeFor(cellForm.employeeId, cellForm.workDate)
                  ? '调整加班'
                  : '安排加班'
              }}
            </n-button>
          </n-space>
          <n-space
            ><n-button :disabled="saving" @click="cellOpen = false"
              >取消</n-button
            ><n-button
              type="primary"
              :loading="saving"
              :disabled="
                !cellForm.shiftValue ||
                !cellForm.employeeId ||
                !cellForm.positionId
              "
              @click="saveCell"
              >保存</n-button
            ></n-space
          >
        </n-space>
      </template>
    </n-modal>

    <n-modal
      v-model:show="overtimeOpen"
      preset="card"
      title="加班排班"
      class="edit-modal"
      content-style="overflow-y:auto;max-height:calc(100dvh - 210px)"
    >
      <n-alert type="warning" :bordered="false"
        >当日已排普通工作班的员工不能再排加班。加班同样需要打上下班卡。</n-alert
      >
      <n-form label-placement="top">
        <n-form-item label="员工 / 日期"
          ><n-input
            :value="`${cellEmployeeLabel} · ${cellForm.workDate}`"
            disabled
        /></n-form-item>
        <n-form-item label="加班岗位"
          ><n-select
            v-model:value="overtimeForm.positionId"
            :options="positionOptions"
        /></n-form-item>
        <n-form-item label="加班班次"
          ><n-select
            v-model:value="overtimeForm.shiftId"
            :options="shiftOptions"
        /></n-form-item>
        <n-form-item label="备注"
          ><n-input
            v-model:value="overtimeForm.note"
            placeholder="可选，填写加班说明"
            type="textarea"
            maxlength="500"
        /></n-form-item>
      </n-form>
      <template #footer
        ><n-space justify="space-between"
          ><n-button
            v-if="overtimeForm.assignmentId"
            type="error"
            secondary
            :loading="saving"
            @click="removeOvertime"
            >删除加班</n-button
          ><span v-else /><n-space
            ><n-button @click="overtimeOpen = false">取消</n-button
            ><n-button
              type="warning"
              :loading="saving"
              :disabled="!overtimeForm.positionId || !overtimeForm.shiftId"
              @click="saveOvertime"
              >保存加班</n-button
            ></n-space
          ></n-space
        ></template
      >
    </n-modal>

    <n-modal
      v-model:show="batchOpen"
      preset="card"
      title="批量套用排班"
      class="wide-modal"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      content-style="overflow-y:auto;max-height:calc(100dvh - 180px)"
    >
      <n-form label-placement="top" :disabled="saving">
        <n-form-item label="排班方式">
          <n-radio-group v-model:value="batchMode">
            <n-radio-button value="ROTATION">白白夜夜休休</n-radio-button>
            <n-radio-button value="SINGLE">固定班次铺满</n-radio-button>
          </n-radio-group>
        </n-form-item>
        <n-alert v-if="batchMode === 'ROTATION'" type="info" :bordered="false">
          请按第 1、2、3 组的顺序选择 3 名员工，系统会自动错开 0、2、4
          天，形成三班轮换。
        </n-alert>
        <n-form-item label="当班岗位">
          <n-select
            v-model:value="batchPositionId"
            clearable
            :options="positionOptions"
            placeholder="沿用各自任职岗位"
          />
        </n-form-item>
        <n-form-item label="员工 / 任职岗位">
          <n-select
            v-model:value="batchEmploymentIds"
            multiple
            filterable
            :options="batchOptions"
            placeholder="选择需要套用的员工"
          />
        </n-form-item>
        <template v-if="batchMode === 'ROTATION'">
          <n-form-item label="白班"
            ><n-select v-model:value="dayShiftId" :options="shiftOptions"
          /></n-form-item>
          <n-form-item label="晚班 / 夜班"
            ><n-select v-model:value="nightShiftId" :options="shiftOptions"
          /></n-form-item>
        </template>
        <n-form-item v-else label="固定班次"
          ><n-select v-model:value="singleShiftId" :options="shiftOptions"
        /></n-form-item>
        <n-alert type="warning" :bordered="false">
          批量套用仅用于未设个人规则的员工，会覆盖本周期普通排班，保留加班。已有考勤或锁定记录时系统会拒绝操作。
        </n-alert>
      </n-form>
      <template #footer
        ><n-space justify="end"
          ><n-button :disabled="saving" @click="batchOpen = false"
            >取消</n-button
          ><n-button
            type="primary"
            :loading="saving"
            :disabled="batchDisabled"
            @click="applyBatch"
            >确认套用</n-button
          ></n-space
        ></template
      >
    </n-modal>

    <n-modal
      v-model:show="shiftOpen"
      preset="card"
      title="本店班次设置"
      class="bc-modal-md"
      :mask-closable="false"
      :closable="!saving"
      :close-on-esc="!saving"
      content-style="overflow-y:auto;max-height:calc(100dvh - 196px)"
    >
      <div ref="shiftEditor" class="shift-editor">
        <n-space size="small">
          <n-button
            :disabled="saving"
            secondary
            size="small"
            @click="newShift('白班')"
            >＋ 白班</n-button
          >
          <n-button
            :disabled="saving"
            secondary
            size="small"
            @click="newShift('晚班')"
            >＋ 晚班</n-button
          >
          <n-button
            :disabled="saving"
            secondary
            size="small"
            @click="newShift('')"
            >自定义</n-button
          >
        </n-space>
        <label
          >{{ shiftForm.id ? '修改班次' : '新增班次' }}
          <n-input
            v-model:value="shiftForm.name"
            :disabled="saving"
            maxlength="60"
            placeholder="如 白班、晚班、周末晚班"
          />
        </label>
        <div class="shift-form-grid">
          <label
            >开始时间<input
              type="time"
              v-model="shiftForm.startsAt"
              :disabled="saving"
          /></label>
          <label
            >结束时间<input
              type="time"
              v-model="shiftForm.endsAt"
              :disabled="saving"
          /></label>
        </div>
        <div class="timing" aria-live="polite">{{ timePreview }}</div>
        <details>
          <summary>班次编码 · {{ shiftForm.code || '自动生成' }}</summary>
          <n-input
            v-model:value="shiftForm.code"
            :disabled="!!shiftForm.id || saving"
            maxlength="40"
            placeholder="可选，留空自动生成"
          />
        </details>
        <small v-if="shiftForm.id"
          >已排班次保留原时间。修改后，请为引用旧班次的个人循环重新选班。</small
        >
        <strong>本店可选班次</strong>
      </div>
      <div class="shift-list">
        <div
          v-for="shift in options?.shifts || []"
          :key="shift.id"
          class="shift-item"
        >
          <span
            ><strong>{{ shift.name }}</strong>
            <small
              >{{ shift.startsAt }} — {{ shift.spansNextDay ? '次日 ' : ''
              }}{{ shift.endsAt }}</small
            >
          </span>
          <n-space size="small">
            <n-button size="small" :disabled="saving" @click="editShift(shift)"
              >修改</n-button
            >
            <n-popconfirm @positive-click="disableShift(shift.id)">
              <template #trigger
                ><n-button
                  size="small"
                  type="error"
                  :disabled="saving"
                  secondary
                  >停用</n-button
                ></template
              >
              停用后不再用于新排班，历史排班仍保留。使用此班次的个人循环需重新选班。
            </n-popconfirm>
          </n-space>
        </div>
      </div>
      <template #footer>
        <p v-if="shiftError" class="schedule-error" role="alert">
          {{ shiftError }}
        </p>
        <n-space justify="end">
          <n-button :disabled="saving" @click="shiftOpen = false"
            >返回排班</n-button
          >
          <n-button
            type="primary"
            :loading="saving"
            :disabled="shiftDisabled"
            @click="saveShift"
            >保存班次</n-button
          >
        </n-space>
      </template>
    </n-modal>

    <n-modal
      v-model:show="successionOpen"
      preset="card"
      title="排班工作继承"
      class="wide-modal"
    >
      <n-alert type="info" :bordered="false"
        >员工离职后，可将其原排班从指定日期起交给新员工。后续复制上月排班时会自动替换，无需重新逐日排班。</n-alert
      >
      <div v-if="options?.successions.length" class="succession-list">
        <div
          v-for="item in options.successions"
          :key="item.id"
          class="succession-item"
        >
          <span
            ><strong>{{
              formerEmployeeName(item.predecessorEmployeeId)
            }}</strong
            ><b>→</b
            ><strong>{{
              item.successorEmployment?.employee.name || '已失效员工'
            }}</strong
            ><small>{{ shortDate(item.effectiveFrom) }} 起生效</small></span
          >
          <n-popconfirm @positive-click="removeSuccession(item.id)"
            ><template #trigger
              ><n-button size="tiny" type="error" secondary
                >删除</n-button
              ></template
            >确认删除该工作继承？</n-popconfirm
          >
        </div>
      </div>
      <n-divider />
      <n-form label-placement="top">
        <n-form-item label="原员工"
          ><n-select
            v-model:value="successionForm.predecessorEmployeeId"
            filterable
            :options="formerEmployeeOptions"
            placeholder="选择有历史排班的员工"
        /></n-form-item>
        <n-form-item label="接班员工 / 岗位"
          ><n-select
            v-model:value="successionForm.successorEmploymentId"
            filterable
            :options="employmentOptions"
            placeholder="选择当前在岗员工"
        /></n-form-item>
        <n-form-item label="生效日期"
          ><n-date-picker
            v-model:formatted-value="successionForm.effectiveFrom"
            value-format="yyyy-MM-dd"
            type="date"
        /></n-form-item>
      </n-form>
      <template #footer
        ><n-space justify="end"
          ><n-button @click="successionOpen = false">关闭</n-button
          ><n-button
            type="primary"
            :loading="saving"
            :disabled="successionDisabled"
            @click="saveSuccession"
            >保存工作继承</n-button
          ></n-space
        ></template
      >
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NDivider,
  NInput,
  NPopconfirm,
  NRadioButton,
  NRadioGroup,
  useDialog,
  useMessage
} from 'naive-ui';
import { NSelect } from '@/components/Select';
import {
  applyV2ScheduleCycle,
  copyPreviousV2Schedule,
  createV2ScheduleAssignment,
  deleteV2ScheduleAssignment,
  deleteV2ScheduleSuccession,
  deleteV2StoreShift,
  getV2Schedule,
  getV2ScheduleOptions,
  inheritV2Shifts,
  lockV2Schedule,
  publishV2Schedule,
  saveV2StoreShift,
  saveV2ScheduleSuccession,
  updateV2ScheduleAssignment,
  type V2ScheduleDetail,
  type V2ScheduleOptions
} from '@/api/v2-operations';
import ScheduleChoices from './ScheduleChoices.vue';
import StaffingSettings from './StaffingSettings.vue';
import { eligibleOn } from './schedule-date-plan';
import PersonalScheduleBoard from './PersonalScheduleBoard.vue';
import { shiftBucket, type CoverageShift } from './position-month';
import PositionScheduleBoard from './PositionScheduleBoard.vue';
import { storeDisplayName } from '@/utils/store-display';
import { useAuthStore } from '@/stores/auth';

type Assignment = V2ScheduleDetail['assignments'][number];
type Employment = V2ScheduleOptions['employments'][number];
const route = useRoute();
const router = useRouter();
const message = useMessage();
const dialog = useDialog();
const auth = useAuthStore();
const schedule = ref<V2ScheduleDetail | null>(null);
const options = ref<V2ScheduleOptions | null>(null);
const loading = ref(false);
const saving = ref(false);
const initialMonth =
  typeof route.query.positionMonth === 'string' &&
  /^\d{4}-(0[1-9]|1[0-2])$/.test(route.query.positionMonth)
    ? route.query.positionMonth
    : undefined;
const viewMode = ref<'PERSON' | 'POSITION' | 'WEEK' | 'MONTH'>(
  initialMonth ? 'POSITION' : 'PERSON'
);
const matrixMode = computed(
  () => viewMode.value === 'WEEK' || viewMode.value === 'MONTH'
);
const staffingOpen = ref(false);
const selectedDate = ref('');
const pickingEmployee = ref(false);
const batchPositionId = ref<string | null>(null);
const loadError = ref('');
const cellError = ref('');
const weekStart = ref(0);
const cellOpen = ref(false);
const overtimeOpen = ref(false);
const batchOpen = ref(false);
const shiftOpen = ref(false);
const successionOpen = ref(false);
const batchMode = ref<'ROTATION' | 'SINGLE'>('ROTATION');
const batchEmploymentIds = ref<string[]>([]);
const dayShiftId = ref<string | null>(null);
const nightShiftId = ref<string | null>(null);
const singleShiftId = ref<string | null>(null);
const cellForm = reactive({
  assignmentId: '',
  employmentId: '',
  employeeId: '',
  positionId: '',
  workDate: '',
  shiftValue: '',
  note: '',
  isRest: false
});
const overtimeForm = reactive({
  assignmentId: '',
  positionId: '',
  shiftId: '',
  note: ''
});
const shiftEditor = ref<HTMLElement>();
const shiftError = ref('');
const shiftForm = reactive({
  id: '',
  name: '',
  code: '',
  startsAt: '',
  endsAt: ''
});
const overnight = computed(
  () => !!shiftForm.endsAt && shiftForm.endsAt < shiftForm.startsAt
);
const timePreview = computed(() => {
  const { startsAt, endsAt } = shiftForm;
  if (!startsAt || !endsAt) return '自选起止时间，跨夜自动标为次日';
  if (startsAt === endsAt) return '开始和结束时间不能相同';
  const minutes = (value: string) =>
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const duration = (minutes(endsAt) - minutes(startsAt) + 1440) % 1440;
  const hours = Math.floor(duration / 60),
    rest = duration % 60;
  return (
    startsAt +
    ' – ' +
    (overnight.value ? '次日 ' : '') +
    endsAt +
    ' · ' +
    (hours ? hours + ' 小时' : '') +
    (rest ? ' ' + rest + ' 分钟' : '')
  );
});
const successionForm = reactive({
  predecessorEmployeeId: '',
  successorEmploymentId: '',
  effectiveFrom: ''
});

const statusText = computed(
  () =>
    ({ DRAFT: '草稿', PUBLISHED: '已发布', LOCKED: '已锁定' })[
      schedule.value?.status || ''
    ] || ''
);
const canManage = computed(() =>
  Boolean(
    auth.user?.roles.includes('super_admin') ||
    auth.user?.permissions.includes('schedule:update')
  )
);
const statusType = computed(() =>
  schedule.value?.status === 'LOCKED'
    ? 'warning'
    : schedule.value?.status === 'PUBLISHED'
      ? 'success'
      : 'default'
);
const allDates = computed(() => {
  if (!schedule.value) return [];
  const dates: string[] = [];
  const end = new Date(schedule.value.endsOn);
  for (
    const date = new Date(schedule.value.startsOn);
    date <= end;
    date.setUTCDate(date.getUTCDate() + 1)
  )
    dates.push(date.toISOString().slice(0, 10));
  return dates;
});
const visibleDates = computed(() =>
  viewMode.value === 'MONTH'
    ? allDates.value
    : allDates.value.slice(weekStart.value, weekStart.value + 7)
);
const employments = computed(
  () =>
    options.value?.employments.filter((e) => e.employee.status === 'ACTIVE') ??
    []
);
// 员工兼岗时同日仍只有一条普通安排，优先使用最早生效的任职。
const employeeRows = computed(() => {
  const people = new Map<string, Employment>();
  for (const e of employments.value) {
    const prior = people.get(e.employee.id);
    if (!prior || prior.startedOn > e.startedOn) people.set(e.employee.id, e);
  }
  return [...people.values()];
});
const activeEmployees = computed(() =>
  employeeRows.value.filter((e) => employmentActiveOn(e, selectedDate.value))
);
const available = computed(() =>
  activeEmployees.value.filter(
    (e) =>
      !cellFor(e.employee.id, selectedDate.value) &&
      !overtimeFor(e.employee.id, selectedDate.value)
  )
);
const availableOptions = computed(() =>
  available.value.map((e) => ({
    label:
      e.employee.name + ' · ' + e.employee.employeeNo + ' · ' + e.position.name,
    value: e.id
  }))
);
const regularAssignments = computed(
  () => schedule.value?.assignments.filter((item) => !item.overtime) ?? []
);
const assignmentMap = computed(
  () =>
    new Map(
      regularAssignments.value.map((item) => [
        `${item.employee.id}:${item.workDate.slice(0, 10)}`,
        item
      ])
    )
);
const overtimeMap = computed(
  () =>
    new Map(
      (schedule.value?.assignments.filter((item) => item.overtime) ?? []).map(
        (item) => [`${item.employee.id}:${item.workDate.slice(0, 10)}`, item]
      )
    )
);
const workCount = computed(
  () => regularAssignments.value.filter((item) => !item.isRest).length
);
const restCount = computed(
  () => regularAssignments.value.filter((item) => item.isRest).length
);
const applicableSlotCount = computed(() =>
  employeeRows.value.reduce(
    (total, employment) =>
      total +
      allDates.value.filter((date) => employmentActiveOn(employment, date))
        .length,
    0
  )
);
const missingCount = computed(() =>
  Math.max(0, applicableSlotCount.value - regularAssignments.value.length)
);
const shiftOptions = computed(
  () =>
    options.value?.shifts.map((item) => ({
      label: `${item.name} ${item.startsAt}–${item.spansNextDay ? '次日 ' : ''}${item.endsAt}`,
      value: item.id
    })) ?? []
);
const employmentOptions = computed(() =>
  employments.value.map((item) => ({
    label: `${item.employee.name} · ${item.position.name}`,
    value: item.id
  }))
);
const batchOptions = computed(() =>
  employmentOptions.value.filter(
    (o) =>
      !schedule.value?.personalRules?.some(
        (r) =>
          r.employeeId ===
          employments.value.find((e) => e.id === o.value)?.employee.id
      )
  )
);
const positionOptions = computed(
  () =>
    options.value?.positions.map((item) => ({
      label: item.name,
      value: item.id
    })) ?? []
);
const formerEmployeeOptions = computed(
  () =>
    options.value?.formerEmployees.map((item) => ({
      label: `${item.name} · ${item.employeeNo}`,
      value: item.id
    })) ?? []
);
const cellEmployeeLabel = computed(
  () =>
    employmentOptions.value.find((item) => item.value === cellForm.employmentId)
      ?.label ?? ''
);
const weekLabel = computed(() =>
  visibleDates.value.length
    ? `${visibleDates.value[0].slice(5)} 至 ${visibleDates.value.at(-1)?.slice(5)}`
    : ''
);
const batchDisabled = computed(
  () =>
    !batchEmploymentIds.value.length ||
    (batchMode.value === 'ROTATION'
      ? batchEmploymentIds.value.length !== 3 ||
        !dayShiftId.value ||
        !nightShiftId.value
      : !singleShiftId.value)
);
const shiftDisabled = computed(
  () =>
    !shiftForm.name.trim() ||
    !shiftForm.startsAt ||
    !shiftForm.endsAt ||
    shiftForm.startsAt === shiftForm.endsAt
);
const successionDisabled = computed(
  () =>
    !successionForm.predecessorEmployeeId ||
    !successionForm.successorEmploymentId ||
    !successionForm.effectiveFrom
);

function shortDate(value: string) {
  return value.slice(0, 10);
}
function dayNumber(value: string) {
  return String(Number(value.slice(8, 10)));
}
function weekday(value: string) {
  return ['日', '一', '二', '三', '四', '五', '六'][
    new Date(`${value}T00:00:00Z`).getUTCDay()
  ];
}
function isWeekend(value: string) {
  return [0, 6].includes(new Date(`${value}T00:00:00Z`).getUTCDay());
}
function cellFor(employeeId: string, date: string) {
  return assignmentMap.value.get(`${employeeId}:${date}`);
}
function overtimeFor(employeeId: string, date: string) {
  return overtimeMap.value.get(`${employeeId}:${date}`);
}
function employeeRestCount(employeeId: string) {
  return regularAssignments.value.filter(
    (item) => item.employee.id === employeeId && item.isRest
  ).length;
}
function positionRestTarget(positionName: string) {
  return /(吧员|机动|客服)/.test(positionName);
}
function employmentActiveOn(employment: Employment, date: string) {
  return eligibleOn(employment, date, schedule.value?.previousEmployments);
}
function cellClass(item?: Assignment) {
  if (!item) return 'is-missing';
  if (item.isRest) return 'is-rest';
  const bucket = shiftBucket(item.shift);
  return bucket === 'other' ? 'is-custom' : 'is-' + bucket;
}

async function load() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = '';
  try {
    schedule.value = await getV2Schedule(String(route.params.id));
    options.value = await getV2ScheduleOptions(schedule.value.storeId);
    if (!allDates.value.includes(selectedDate.value)) {
      const today = new Date(Date.now() + 8 * 3600000)
        .toISOString()
        .slice(0, 10);
      const dates = initialMonth
        ? allDates.value.filter((d) => d.startsWith(initialMonth))
        : allDates.value;
      selectedDate.value = dates.includes(today)
        ? today
        : (dates[0] ?? allDates.value[0]);
    }
    const day = options.value.shifts.find((item) =>
      /day|早|白/i.test(`${item.code}${item.name}`)
    );
    const night = options.value.shifts.find((item) =>
      /night|夜|晚/i.test(`${item.code}${item.name}`)
    );
    const valid = (id: string | null) =>
      options.value?.shifts.some((s) => s.id === id);
    if (!valid(dayShiftId.value)) dayShiftId.value = day?.id ?? null;
    if (!valid(nightShiftId.value)) nightShiftId.value = night?.id ?? null;
    if (!valid(singleShiftId.value))
      singleShiftId.value = options.value.shifts[0]?.id ?? null;
    successionForm.effectiveFrom ||= schedule.value.startsOn.slice(0, 10);
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '读取排班失败，请重试';
  } finally {
    loading.value = false;
  }
}

function backToStore() {
  if (schedule.value)
    void router.push({
      path: `/v2/stores/${schedule.value.storeId}`,
      query: { tab: 'schedules' }
    });
}
function chooseEmployee(positionId: string, kind?: CoverageShift) {
  const matches = kind
    ? (options.value?.shifts.filter((s) => shiftBucket(s) === kind) ?? [])
    : [];
  if (!available.value.length) return;
  pickingEmployee.value = true;
  cellError.value = '';
  Object.assign(cellForm, {
    assignmentId: '',
    employeeId: '',
    employmentId: '',
    positionId,
    workDate: selectedDate.value,
    shiftValue: matches.length === 1 ? matches[0].id : '',
    note: '',
    isRest: false
  });
  cellOpen.value = true;
}
function selectEmployee(id: string) {
  const e = available.value.find((item) => item.id === id);
  cellForm.employmentId = e?.id ?? '';
  cellForm.employeeId = e?.employee.id ?? '';
}
function adjustAssignment(item: Assignment) {
  const e = activeEmployees.value.find(
    (e) => e.employee.id === item.employee.id
  );
  if (!e || item.lockedAt) return;
  openCell(e, selectedDate.value);
  if (item.overtime && cellOpen.value) openOvertime();
}
function openCell(
  employment: Employment,
  date: string,
  selection?: { positionId: string; shiftValue: string }
) {
  if (schedule.value?.status === 'LOCKED') return;
  const current = cellFor(employment.employee.id, date);
  if (current?.lockedAt) return;
  pickingEmployee.value = false;
  cellError.value = '';
  Object.assign(cellForm, {
    assignmentId: current?.id ?? '',
    employmentId: employment.id,
    employeeId: employment.employee.id,
    positionId:
      selection?.positionId ?? current?.position.id ?? employment.position.id,
    workDate: date,
    shiftValue:
      selection?.shiftValue ??
      (current?.isRest ? 'REST' : (current?.shift?.id ?? '')),
    note: current?.note ?? '',
    isRest: Boolean(current?.isRest)
  });
  cellOpen.value = true;
}
function openAdd() {
  const date = visibleDates.value[0];
  const first = employeeRows.value.find(
    (e) =>
      employmentActiveOn(e, date) &&
      !cellFor(e.employee.id, date) &&
      !overtimeFor(e.employee.id, date)
  );
  if (!first)
    return message.warning('当前首日暂无可排员工，请在表格中选择日期和员工');
  selectedDate.value = date;
  chooseEmployee(first.position.id);
  selectEmployee(first.id);
}
async function saveCell() {
  if (
    saving.value ||
    !schedule.value ||
    !cellForm.shiftValue ||
    !cellForm.employeeId ||
    !cellForm.positionId
  )
    return;
  cellError.value = '';
  if (
    cellForm.shiftValue !== 'REST' &&
    overtimeFor(cellForm.employeeId, cellForm.workDate)
  ) {
    cellError.value = '该员工当天已有加班，请先调整加班。';
    return;
  }
  saving.value = true;
  try {
    const body = {
      positionId: cellForm.positionId,
      shiftId: cellForm.shiftValue === 'REST' ? undefined : cellForm.shiftValue,
      isRest: cellForm.shiftValue === 'REST',
      note: cellForm.note
    };
    if (cellForm.assignmentId)
      await updateV2ScheduleAssignment(cellForm.assignmentId, body);
    else
      await createV2ScheduleAssignment({
        periodId: schedule.value.id,
        workDate: cellForm.workDate,
        employeeId: cellForm.employeeId,
        ...body
      });
    cellOpen.value = false;
    await load();
    message.success('排班已保存');
  } catch (e) {
    cellError.value = e instanceof Error ? e.message : '保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
async function removeCell() {
  if (!cellForm.assignmentId) return;
  saving.value = true;
  try {
    await deleteV2ScheduleAssignment(cellForm.assignmentId);
    cellOpen.value = false;
    await load();
    message.success('已删除该日安排');
  } finally {
    saving.value = false;
  }
}
function openOvertime() {
  const current = overtimeFor(cellForm.employeeId, cellForm.workDate);
  Object.assign(overtimeForm, {
    assignmentId: current?.id ?? '',
    positionId: current?.position.id ?? cellForm.positionId,
    shiftId: current?.shift?.id ?? '',
    note: current?.note ?? ''
  });
  cellOpen.value = false;
  overtimeOpen.value = true;
}
async function saveOvertime() {
  if (!schedule.value || !overtimeForm.positionId || !overtimeForm.shiftId)
    return;
  saving.value = true;
  try {
    const body = {
      shiftId: overtimeForm.shiftId,
      positionId: overtimeForm.positionId,
      note: overtimeForm.note,
      isRest: false
    };
    if (overtimeForm.assignmentId)
      await updateV2ScheduleAssignment(overtimeForm.assignmentId, body);
    else
      await createV2ScheduleAssignment({
        periodId: schedule.value.id,
        workDate: cellForm.workDate,
        employeeId: cellForm.employeeId,
        overtime: true,
        ...body
      });
    overtimeOpen.value = false;
    await load();
    message.success('加班排班已保存');
  } finally {
    saving.value = false;
  }
}
async function removeOvertime() {
  if (!overtimeForm.assignmentId) return;
  saving.value = true;
  try {
    await deleteV2ScheduleAssignment(overtimeForm.assignmentId);
    overtimeOpen.value = false;
    await load();
    message.success('加班排班已删除');
  } finally {
    saving.value = false;
  }
}
function openBatch() {
  batchPositionId.value = null;
  batchEmploymentIds.value = [];
  batchOpen.value = true;
}
async function applyBatch() {
  if (saving.value || !schedule.value || batchDisabled.value) return;
  const cycle =
    batchMode.value === 'ROTATION'
      ? [
          dayShiftId.value,
          dayShiftId.value,
          nightShiftId.value,
          nightShiftId.value,
          null,
          null
        ]
      : [singleShiftId.value];
  saving.value = true;
  try {
    await applyV2ScheduleCycle(schedule.value.id, {
      employmentIds: batchEmploymentIds.value,
      positionId: batchPositionId.value ?? undefined,
      cycle,
      stagger: batchMode.value === 'ROTATION'
    });
    batchOpen.value = false;
    await load();
    message.success(
      batchMode.value === 'ROTATION'
        ? '三人错相轮班已生成'
        : '固定班次已生成，请手动标记休息日'
    );
  } finally {
    saving.value = false;
  }
}

function formerEmployeeName(id: string) {
  return (
    options.value?.formerEmployees.find((item) => item.id === id)?.name ??
    '历史员工'
  );
}
function copyPrevious() {
  if (!schedule.value) return;
  dialog.warning({
    title: '复制上月排班',
    content:
      '将覆盖未设个人规则员工的普通排班与休息安排，保留个人规则员工和已排加班。如有员工变动，请先设置工作继承。',
    positiveText: '确认复制',
    negativeText: '取消',
    onPositiveClick: async () => {
      await copyPreviousV2Schedule(schedule.value!.id);
      await load();
      message.success('已沿用上一个已发布排班');
    }
  });
}
async function saveSuccession() {
  if (!schedule.value || successionDisabled.value) return;
  saving.value = true;
  try {
    await saveV2ScheduleSuccession(schedule.value.storeId, {
      ...successionForm
    });
    Object.assign(successionForm, {
      predecessorEmployeeId: '',
      successorEmploymentId: '',
      effectiveFrom: schedule.value.startsOn.slice(0, 10)
    });
    await load();
    message.success('工作继承已保存');
  } finally {
    saving.value = false;
  }
}
async function removeSuccession(id: string) {
  if (!schedule.value) return;
  await deleteV2ScheduleSuccession(schedule.value.storeId, id);
  await load();
  message.success('工作继承已删除');
}

function openShifts() {
  newShift('');
  shiftOpen.value = true;
}
function newShift(label: string) {
  shiftError.value = '';
  let name = label,
    n = 2;
  while (label && options.value?.shifts.some((s) => s.name === name))
    name = label + ' ' + n++;
  Object.assign(shiftForm, {
    id: '',
    name,
    code: '',
    startsAt: '',
    endsAt: ''
  });
}
function editShift(shift: V2ScheduleOptions['shifts'][number]) {
  const { id, name, code, startsAt, endsAt } = shift;
  shiftError.value = '';
  Object.assign(shiftForm, { id, name, code, startsAt, endsAt });
  shiftEditor.value?.parentElement?.scrollTo({ top: 0 });
}
async function saveShift() {
  if (saving.value || !schedule.value || shiftDisabled.value) return;
  shiftError.value = '';
  const code =
    shiftForm.code.trim().toUpperCase() ||
    'SHIFT_' + Date.now().toString(36).toUpperCase();
  if (
    options.value?.shifts.some((s) => s.code === code && s.id !== shiftForm.id)
  ) {
    shiftError.value = '班次编码已被使用，请更换或留空自动生成';
    return;
  }
  saving.value = true;
  try {
    await saveV2StoreShift(schedule.value.storeId, {
      ...shiftForm,
      code,
      spansNextDay: overnight.value
    });
    newShift('');
    await load();
    message.success('班次已保存');
  } catch (e) {
    shiftError.value = e instanceof Error ? e.message : '班次保存失败，请重试';
  } finally {
    saving.value = false;
  }
}
async function disableShift(id: string) {
  if (!schedule.value || saving.value) return;
  shiftError.value = '';
  saving.value = true;
  try {
    await deleteV2StoreShift(schedule.value.storeId, id);
    if (shiftForm.id === id) newShift('');
    await load();
    message.success('班次已停用');
  } catch (e) {
    shiftError.value = e instanceof Error ? e.message : '停用失败，请重试';
  } finally {
    saving.value = false;
  }
}
async function ensureDefaultShifts() {
  if (!schedule.value || options.value?.shifts.length) return;
  await inheritV2Shifts(schedule.value.storeId);
  await load();
}
function publish() {
  if (!schedule.value) return;
  dialog.warning({
    title: '发布排班',
    content: missingCount.value
      ? `当前仍有 ${missingCount.value} 个未排日（空白不等于休息）。确认继续发布？`
      : '发布后员工可在小程序查看并打卡，仍可在锁定前调整。',
    positiveText: '确认发布',
    negativeText: '取消',
    onPositiveClick: async () => {
      await publishV2Schedule(schedule.value!.id);
      await load();
      message.success('排班已发布');
    }
  });
}
function lock() {
  if (!schedule.value) return;
  dialog.warning({
    title: '锁定排班',
    content: '锁定后本周期及全部排班不可再修改。',
    positiveText: '确认锁定',
    negativeText: '取消',
    onPositiveClick: async () => {
      await lockV2Schedule(schedule.value!.id);
      await load();
    }
  });
}

onMounted(async () => {
  await load();
  if (
    !loadError.value &&
    canManage.value &&
    schedule.value?.status !== 'LOCKED'
  )
    await ensureDefaultShifts();
});
</script>

<style scoped>
.cell-choices {
  margin-bottom: 16px;
}
.schedule-error {
  color: #b42318;
  margin-bottom: 8px;
  max-height: 12dvh;
  overflow: auto;
}
.schedule-date {
  margin: 0 0 16px;
  color: var(--bc-muted);
}
.schedule-page {
  max-width: none;
}
.schedule-head,
.board-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}
.schedule-head h1 {
  font-size: 22px;
  font-weight: 600;
  margin: 8px 0 4px;
}
.schedule-head p {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--bc-muted);
}
.schedule-metrics {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.schedule-metrics small {
  display: block;
  margin-top: 4px;
  color: var(--bc-muted);
  font-size: 11px;
}
.metric-warning strong {
  color: #d67a15 !important;
}
.schedule-board-card {
  overflow: hidden;
}
.board-toolbar {
  margin-bottom: 18px;
}
.week-label {
  min-width: 118px;
  text-align: center;
  color: var(--bc-muted);
  font-size: 13px;
}
.matrix-wrap {
  overflow: auto;
  max-height: calc(100vh - 330px);
  border: 1px solid #e5eaf1;
  border-radius: 12px;
}
.schedule-matrix {
  width: 100%;
  min-width: 860px;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
}
.schedule-matrix.monthly {
  min-width: 974px;
}
.schedule-matrix.monthly .employee-column {
  width: 104px;
  min-width: 104px;
}
.schedule-matrix.monthly td,
.schedule-matrix.monthly th {
  height: 46px;
  padding: 2px 1px;
  font-size: 12px;
  line-height: 1.3;
}
.schedule-matrix.monthly td small {
  margin-top: 2px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 11px;
}
@media (max-width: 760px) {
  .schedule-matrix.monthly {
    min-width: 1530px;
  }
}
.schedule-matrix th,
.schedule-matrix td {
  height: 74px;
  padding: 6px;
  border-right: 1px solid #e8edf3;
  border-bottom: 1px solid #e8edf3;
  text-align: center;
}
.schedule-matrix thead th {
  position: sticky;
  z-index: 3;
  top: 0;
  height: 58px;
  background: #f7f9fc;
  color: #40516a;
}
.schedule-matrix thead th span,
.schedule-matrix thead th small {
  display: block;
}
.schedule-matrix thead th small {
  margin-top: 3px;
  color: #8794a7;
}
.schedule-matrix .employee-column {
  position: sticky;
  z-index: 2;
  left: 0;
  width: 150px;
  min-width: 150px;
  background: #fff;
  text-align: left;
}
.schedule-matrix thead .employee-column {
  z-index: 4;
  background: #f4f7fb;
}
.schedule-matrix .employee-column strong,
.schedule-matrix .employee-column small {
  display: block;
}
.schedule-matrix .employee-column small {
  margin-top: 4px;
  color: #8794a7;
  font-weight: 400;
}
.schedule-matrix .employee-column small b {
  color: #23845e;
  font-weight: 600;
}
.schedule-matrix .employee-column small b.rest-alert {
  color: #d67a15;
}
.schedule-matrix td {
  position: relative;
  cursor: pointer;
  transition: 0.16s ease;
}
.schedule-matrix td:hover {
  outline: 2px solid #6e99d6;
  outline-offset: -2px;
}
.cell-name {
  display: block;
  overflow: hidden;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.schedule-matrix td small {
  display: block;
  margin-top: 4px;
  opacity: 0.72;
}
.is-day {
  background: #e4f0ff;
  color: #285f9e;
}
.is-night {
  background: #fff0ce;
  color: #8d5a05;
}
.is-custom {
  background: #e5f7ef;
  color: #28775a;
}
.is-rest {
  background: #f1f3f6;
  color: #7d8795;
}
.is-missing {
  background: #fff;
  color: #b5bfcb;
}
.cell-empty {
  font-size: 20px;
  font-weight: 300;
}
.overtime-mark {
  position: absolute;
  top: 4px;
  right: 4px;
  padding: 1px 5px;
  border-radius: 6px;
  background: #ed6c4f;
  color: #fff;
  font-size: 10px;
}
.schedule-matrix td.is-inactive {
  background: repeating-linear-gradient(
    135deg,
    #f7f8fa,
    #f7f8fa 5px,
    #eef1f4 5px,
    #eef1f4 10px
  );
  cursor: not-allowed;
}
.schedule-matrix td.is-inactive:hover {
  outline: 0;
}
.matrix-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  margin-top: 15px;
  color: var(--bc-muted);
  font-size: 12px;
}
.matrix-legend span {
  display: flex;
  align-items: center;
  gap: 7px;
}
.matrix-legend i {
  width: 13px;
  height: 13px;
  border-radius: 4px;
}
.matrix-legend .day {
  background: #dbeaff;
}
.matrix-legend .night {
  background: #ffebbd;
}
.matrix-legend .custom {
  background: #d9f1e6;
}
.matrix-legend .rest {
  background: #e7eaee;
}
.matrix-legend .missing {
  border: 1px solid #d8dee7;
  background: #fff;
}
.shift-editor {
  display: grid;
  gap: 12px;
}
.shift-editor label {
  display: grid;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.shift-editor summary,
.shift-editor small {
  font-size: 13px;
  color: #52647c;
  overflow-wrap: anywhere;
}
.shift-editor summary {
  cursor: pointer;
}
.shift-editor .timing {
  font-size: 14px;
  background: #eff6ff;
  color: #1d4ed8;
  padding: 10px 12px;
  border-radius: 10px;
}
.shift-editor input[type='time'] {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--bc-border);
  border-radius: 10px;
  min-height: 42px;
  padding: 6px 10px;
  background: white;
  color: var(--bc-text);
  font-size: 16px;
}
.shift-list {
  display: grid;
  gap: 9px;
  max-height: 260px;
  margin-top: 16px;
  overflow: auto;
}
.shift-item {
  display: flex;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #e5eaf1;
  border-radius: 10px;
}
.shift-item span {
  display: grid;
  gap: 3px;
}
.shift-item small {
  color: var(--bc-muted);
}
.shift-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.succession-list {
  display: grid;
  gap: 9px;
  max-height: 240px;
  margin-top: 16px;
  overflow: auto;
}
.succession-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #e5eaf1;
  border-radius: 10px;
}
.succession-item span {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.succession-item b {
  color: #4f7db9;
}
.succession-item small {
  width: 100%;
  color: var(--bc-muted);
}
@media (max-width: 900px) {
  .schedule-head {
    gap: 10px;
  }
  .board-toolbar {
    flex-wrap: wrap;
    gap: 8px;
  }
  .schedule-board-card :deep(.n-card__content) {
    padding: 14px;
  }
  .board-toolbar :deep(.n-radio-button) {
    padding: 0 9px;
    min-height: 40px;
    display: inline-flex;
    align-items: center;
  }
  .schedule-head :deep(.n-button) {
    padding: 0 10px;
  }

  .schedule-head {
    align-items: stretch;
    flex-direction: column;
  }
  .schedule-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .shift-form-grid {
    gap: 8px;
  }
}
</style>
