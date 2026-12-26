<script setup lang="ts">
import { computed, ref, onMounted, nextTick } from 'vue';
import { NButton } from 'naive-ui';
import Photo from './Photo.vue';
import { basePath, type Alert, type Action } from './floor-client';
type Row = {
  id: string;
  code: string;
  name: string;
  period: string;
  day: string;
  window: string;
  start: string;
  end: string;
  title: string;
  hint: string;
  photo: boolean;
  status: string;
  result?: string;
  open: boolean;
  overdue: boolean;
  dueAt?: number;
  nextDue?: number;
  point?: string;
  owner?: string;
  firstSubmittedAt?: number;
  actions: Action[];
  trail: {
    person: string;
    time: number;
    label: string;
    proof: string;
    photo?: string;
    imageId?: string;
    reusedFrom?: string;
    details?: string;
  }[];
};
const alerts = ref<Alert[]>([]),
  photo = ref(''),
  photoKey = ref('');
const list = ref<Row[]>([]),
  day = ref(''),
  tab = ref('DAY'),
  selected = ref(''),
  busy = ref(false),
  notice = ref(''),
  error = ref(''),
  edit = ref<Action>(),
  values = ref<Record<string, string>>({});
const days = computed(() =>
  Array.from(new Set(list.value.map((r) => r.day)))
    .sort()
    .reverse()
);
const tabs = computed(() =>
  ['DAY', 'PEAK', 'NIGHT', 'OPEN'].map((period, i) => {
    const rows = list.value.filter((r) =>
      i === 3 ? r.open : r.day === selected.value && r.period === period
    );
    return {
      period,
      name: ['日检', '高峰巡场', '夜巡', '整改复查'][i],
      rows,
      count:
        i === 3
          ? rows.length
          : rows.filter((r) => r.trail.length).length + '/' + rows.length,
      time: i === 3 ? '跨轮未结' : rows[0]?.start + '–' + rows[0]?.end
    };
  })
);
const visible = computed(
  () => tabs.value.find((t) => t.period === tab.value)?.rows ?? []
);
const time = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai'
});
let requestId = '';
function reset() {
  edit.value = undefined;
  values.value = {};
  error.value = '';
  requestId = '';
}
async function begin(a: Action) {
  reset();
  edit.value = a;
  notice.value = '';
  await nextTick();
  document
    .querySelector<HTMLElement>(
      '.inspection-form input,.inspection-form select'
    )
    ?.focus();
}
async function api(body?: object, path = '/inspections') {
  const response = await fetch(basePath + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Bluecat-Uat': 'floor-v1',
      'X-Uat-Operator':
        document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
          ?.content ?? ''
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.message);
  return result;
}
const uploadPhoto = (payload: object) => api(payload, '/evidence');
async function showImage(id: string) {
  if (photoKey.value === id) {
    photoKey.value = '';
    photo.value = '';
    return;
  }
  try {
    const data = await api(undefined, '/evidence/' + id);
    photoKey.value = id;
    photo.value = 'data:image/jpeg;base64,' + data.image;
  } catch {
    error.value = '无法查看凭据，请刷新';
  }
}
async function ack(a: Alert) {
  try {
    await api(a, '/alerts/ack');
    await load();
  } catch {
    error.value = '请刷新提醒';
  }
}
async function load() {
  const data = await api();
  list.value = data.rows;
  alerts.value = data.alerts;
  day.value = data.day;
  if (!selected.value) selected.value = day.value;
}
async function run(save = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const a = edit.value;
    if (save && a) {
      requestId ||= 'w-' + crypto.randomUUID();
      const operation: Record<string, string | number> = {
        lineId: a.lineId!,
        version: a.version,
        type: a.type
      };
      for (const f of a.fields)
        operation[f.key] = (values.value[f.key] ?? '').trim();
      const receipt = await api({ operationId: requestId, operation });
      notice.value =
        a.label +
        '已记录 · ' +
        receipt.personId +
        ' · 第 ' +
        receipt.version +
        ' 次记录';
    }
    reset();
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请刷新核对回执';
  } finally {
    busy.value = false;
  }
}
onMounted(() => run());
</script>
<template>
  <section class="inspection">
    <div class="line">
      <h2>巡场与整改</h2>
      <n-button :loading="busy" @click="run()">刷新巡场</n-button>
    </div>
    <p>
      {{ day }} · 上海时间 ·
      时段外可演练，单独标记。进度按已登记项统计，异常另行跟进。
    </p>
    <label v-if="days.length > 1"
      >查看日期<select
        v-model="selected"
        @change="
          reset();
          tab = 'DAY';
        "
      >
        <option v-for="d in days" :key="d">{{ d }}</option>
      </select></label
    >
    <p v-for="a in alerts" :key="a.item + a.level" class="warn">
      {{ a.item }} · 超期提醒　{{ a.recipient }}
      {{ a.ackAt ? '已知悉' : '待处理' }}
      <n-button
        size="small"
        v-if="a.recipient === '值班经理' && !a.ackAt"
        @click="ack(a)"
        >知悉提醒</n-button
      >
    </p>
    <div class="tabs">
      <button
        v-for="t in tabs"
        :key="t.period"
        :aria-pressed="t.period === tab"
        :disabled="busy"
        @click="
          tab = t.period;
          reset();
          notice = '';
        "
      >
        <b>{{ t.name }}　{{ t.count }}</b
        ><span>{{ t.time }}</span>
      </button>
    </div>
    <p v-if="notice" class="ok" role="status">{{ notice }}</p>
    <p v-if="error && !edit" class="warn" role="alert">{{ error }}</p>
    <p v-if="!busy && !error && !visible.length">当前没有未结整改。</p>
    <article v-for="r in visible" :key="r.id">
      <div class="line">
        <h3>
          {{ tab === 'OPEN' ? r.day.slice(5) + ' ' + r.name + ' · ' : ''
          }}{{ r.code.startsWith('W') ? '周专项 · ' : '' }}{{ r.code }}　{{
            r.title
          }}
        </h3>
        <b :class="{ warn: r.open, ok: !r.open && r.trail.length }"
          >{{ r.overdue ? '逾期 · ' : '' }}{{ r.status }}</b
        >
      </div>
      <p>{{ r.window }} · {{ r.hint }} {{ r.photo ? ' · 需本轮影像' : '' }}</p>
      <p v-if="r.owner && r.dueAt" class="assign">
        {{ r.point }} · {{ r.owner }}　原期限 {{ time.format(r.dueAt) }}　{{
          r.nextDue ? '下次 ' + time.format(r.nextDue) : ''
        }}{{
          r.firstSubmittedAt ? ' 首交 ' + time.format(r.firstSubmittedAt) : ''
        }}
      </p>
      <details v-if="r.trail.length">
        <summary>
          现场记录 {{ r.trail.length }} 条 · {{ r.trail.at(-1)?.proof }}
        </summary>
        <p v-for="(t, i) in r.trail" :key="i">
          {{ time.format(t.time) }}　{{ t.person }} · {{ t.label }} ·
          {{ t.proof }}
          <n-button
            size="small"
            v-if="t.imageId"
            @click="showImage(t.imageId)"
            >{{ t.reusedFrom ? '查看引用照片' : '查看现场照片' }}</n-button
          ><span v-else-if="t.photo">原凭据 {{ t.photo }}</span>
          <img
            v-if="photoKey === t.imageId && photo"
            style="display: block; max-width: 100%; max-height: 300px"
            :src="photo"
            alt="当轮现场凭据"
          />
          {{ t.details }}
        </p>
      </details>
      <form
        v-if="edit?.lineId === r.id && edit"
        class="inspection-form"
        @submit.prevent="run(true)"
        @input="requestId = ''"
      >
        <label v-for="f in edit.fields" :key="f.key"
          >{{ f.title }}
          <Photo
            v-if="f.camera"
            :action="edit"
            :field="f"
            v-model="values[f.key]"
            :upload="uploadPhoto"
            @update:model-value="requestId = ''"
          />
          <select
            v-else-if="f.options"
            v-model="values[f.key]"
            required
            :disabled="busy"
          >
            <option disabled :value="undefined">请选择</option>
            <option v-for="opt in f.options" :key="opt">{{ opt }}</option>
          </select>
          <input
            v-else
            v-model.trim="values[f.key]"
            required
            maxlength="200"
            :disabled="busy"
            :placeholder="
              f.key === 'photo' ? '虚构原图编号，如 DAY-001' : '仅填虚构内容'
            "
          />
        </label>
        <p v-if="error" class="warn" role="alert">{{ error }}</p>
        <div class="actions">
          <n-button type="primary" attr-type="submit" :loading="busy"
            >确认{{ edit.label }}</n-button
          ><n-button :disabled="busy" @click="reset">取消</n-button>
        </div>
      </form>
      <div v-else-if="r.actions.length" class="actions">
        <n-button
          v-for="(a, i) in r.actions"
          :key="a.type"
          :disabled="busy || !!edit"
          :type="i === 0 ? 'primary' : 'default'"
          @click="begin(a)"
          >{{ a.label }}</n-button
        >
      </div>
    </article>
  </section>
</template>
<style scoped>
.inspection {
  background: white;
  padding: clamp(14px, 3vw, 26px);
  border: 1px solid var(--bc-border);
  border-radius: 16px;
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 19px;
}
h3 {
  font-size: 16px;
}
p,
summary,
label,
span {
  color: #52647c;
  font-size: 14px;
  margin: 6px 0;
}
.line,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.line {
  justify-content: space-between;
}
.actions {
  margin-top: 12px;
}
.tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin: 18px 0;
}
button[aria-pressed] {
  font: inherit;
  text-align: left;
  padding: 12px;
  border: 1px solid #d6e2ee;
  background: #f8fafc;
  border-radius: 12px;
  color: inherit;
  cursor: pointer;
}
button[aria-pressed='true'] {
  border-color: #2861cd;
  color: #174a9d;
  background: #edf4ff;
}
span,
label {
  display: block;
}
summary {
  cursor: pointer;
}
article {
  border-top: 1px solid var(--bc-border);
  padding: 18px 0;
}
input,
select {
  display: block;
  font: inherit;
  width: 100%;
  padding: 9px;
  box-sizing: border-box;
  border: 1px solid #adbed0;
  background: white;
  border-radius: 8px;
  color: #243550;
}
form {
  background: #f6f9fc;
  border-radius: 10px;
  padding: 12px;
  margin-top: 10px;
}
.warn {
  color: #a33d16;
}
.ok {
  color: #126743;
}
.assign {
  color: #2454a6;
}
@media (max-width: 710px) {
  .tabs {
    grid-template-columns: 1fr 1fr;
  }
  button[aria-pressed] {
    font-size: 14px;
    padding: 8px;
  }
}
</style>
