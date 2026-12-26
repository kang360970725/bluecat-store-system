<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton } from 'naive-ui';
import { auditSummary } from './audit-summary';
import { basePath } from './floor-client';
type Policy = {
  lead: number;
  audit: number;
  review: number;
  final: number;
  days: number;
  revision: number;
};
type Event = {
  at: number;
  by: string;
  label: string;
  detail: string;
  imageId?: string;
};
type Entry = {
  id: string;
  title: string;
  owner: string;
  kind: string;
  status: string;
  due?: number;
  original?: number;
  shift?: number;
  rule: number;
  ref?: string;
  tier?: string;
  form?: string;
  receipt?: string;
  version: number;
  trackId: string;
  tracking?: boolean;
  escalated?: boolean;
  follow?: (Event & { due?: number; owner: string })[];
  delta?: string;
  open: boolean;
  trail: Event[];
  alerts?: {
    recipient: string;
    at: number;
    ack: number | null;
    closed: number | null;
  }[];
};
type Picture = {
  open: boolean;
  id: string;
  at: number;
  by: string;
  state: string;
  until: number;
  digest: string;
  intact: boolean;
  version: number;
  refs: { id: string; label: string }[];
  changes: Event[];
};
type Sheet = {
  entries: Entry[];
  now: number;
  enabled: boolean;
  trackingEnabled?: boolean;
  evidence: Picture[];
  unbound: number;
  policy: Policy;
  history: (Event & { policy: Policy })[];
};
const props = defineProps<{ mode: 'ledger' | 'gaps' | 'vault' | 'policy' }>();
defineEmits<{ open: [shift: number, id: string]; review: [] }>();
const titles = {
  ledger: '督导复核台账',
  gaps: '钱物差异',
  vault: '巡检证据',
  policy: '提醒与留存设置'
};
const labels = {
  lead: '超期后提醒店长（分钟）',
  audit: '超期后升级督导（分钟）',
  review: '交回店长复查（分钟）',
  final: '送督导终核（分钟）',
  days: '证据留存（天）'
};
const sheet = ref<Sheet>(),
  form = ref<Policy>(),
  busy = ref(false),
  error = ref(''),
  notice = ref(''),
  query = ref(''),
  state = ref('全部'),
  kind = ref('全部'),
  date = ref(''),
  reason = ref(''),
  days = ref(30),
  minutes = ref(30),
  closing = ref(false),
  editing = ref(''),
  photo = ref(''),
  picture = ref('');
const stamp = (n: number) =>
  new Date(n + 28800000).toISOString().slice(0, 16).replace('T', ' ');
const match = (text: string) =>
  text.toLowerCase().includes(query.value.trim().toLowerCase());
const filtered = computed(() =>
  (sheet.value?.entries ?? []).filter(
    (r) =>
      (kind.value === '全部' || kind.value === r.kind) &&
      (state.value === '全部' ||
        (state.value === '未结' && r.open) ||
        (state.value === '已结' && !r.open) ||
        (state.value === '追踪中' && r.tracking) ||
        (state.value === '待销项' && r.tracking && !r.open) ||
        (state.value === '追踪超期' && late(r)) ||
        (state.value === '超期' && overdue(r))) &&
      (!date.value ||
        [...r.trail, ...(r.follow ?? [])].some((t) =>
          stamp(t.at).startsWith(date.value)
        )) &&
      match(
        [
          r.title,
          r.kind,
          r.id,
          r.owner,
          r.status,
          r.ref,
          r.form,
          r.receipt,
          r.tier,
          ...(r.follow ?? []).map((t) => t.detail),
          ...r.trail.map((t) => t.by + t.label + t.detail)
        ].join(' ')
      )
  )
);
const late = (r: Entry) =>
  r.tracking && (r.follow?.at(-1)?.due ?? Infinity) < (sheet.value?.now ?? 0);
const summaryStats = computed(() => auditSummary(filtered.value, date.value));
const pictures = computed(() =>
  (sheet.value?.evidence ?? []).filter(
    (p) =>
      (state.value === '全部' || p.state === state.value) &&
      (!date.value || stamp(p.at).startsWith(date.value)) &&
      match([p.id, p.by, ...p.refs.map((r) => r.label + r.id)].join(' '))
  )
);
const overdue = (r: Entry) =>
  r.open && !!r.due && r.due < (sheet.value?.now ?? 0);
async function call(path: string, body?: object) {
  const response = await fetch(basePath + '/' + path, {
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
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  return data;
}
let retry = '',
  last = '';
async function run(op?: object, id?: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  const close = id && id === photo.value;
  picture.value = '';
  photo.value = '';
  try {
    if (id) {
      if (!close) {
        const p = await call(
          (props.mode === 'ledger' ? 'audit/' : '') + 'evidence/' + id
        );
        picture.value = 'data:image/jpeg;base64,' + p.image;
        photo.value = id;
      }
      return;
    }
    if (op) {
      const payload = JSON.stringify(op);
      if (!retry || last !== payload) {
        retry = 'w-' + crypto.randomUUID();
        last = payload;
      }
      const result = await call(
        props.mode === 'ledger' ? 'office/audit' : 'register',
        {
          operationId: retry,
          operation: op
        }
      );
      notice.value = result.personId + ' · 已登记第 ' + result.version + ' 版';
      retry = '';
    }
    const response: Sheet = await call(
      props.mode === 'ledger' ? 'ledger' : 'register'
    );
    sheet.value = response;
    form.value = { ...response.policy };
    reason.value = '';
    editing.value = '';
  } catch (e) {
    if (!id && !op) sheet.value = undefined;
    error.value = e instanceof Error ? e.message : '读取失败，请刷新核对';
  } finally {
    busy.value = false;
  }
}
function summary(p: Policy) {
  return (
    '超期 ' +
    p.lead +
    ' / ' +
    p.audit +
    ' 分钟升级 · 复查 ' +
    p.review +
    ' 分钟 · 终核 ' +
    p.final +
    ' 分钟 · 留存 ' +
    p.days +
    ' 天'
  );
}
onMounted(() => run());
</script>
<template>
  <section class="register">
    <div class="tools">
      <h2>{{ titles[mode] }}</h2>
      <n-button :loading="busy" @click="run()">刷新记录</n-button>
    </div>
    <p v-if="notice" class="ok" role="status">{{ notice }}</p>
    <p v-if="error" class="warn" role="alert">{{ error }}</p>
    <template v-if="sheet">
      <template v-if="mode === 'policy' && form">
        <p>
          蓝猫演练店 · 当前演练组 · V{{ sheet.policy.revision }}　{{
            summary(sheet.policy)
          }}
        </p>
        <p>
          新规则仅对保存后新增的事项生效。紧急钱物立即同时提醒店长和督导。站内提醒需刷新查看。
        </p>
        <form
          v-if="sheet.enabled"
          @submit.prevent="
            run({
              type: 'SET_RULES',
              lineId: 'RULES',
              version: form.revision,
              lead: form.lead,
              audit: form.audit,
              review: form.review,
              final: form.final,
              days: form.days,
              reason
            })
          "
        >
          <div class="settings">
            <label v-for="(text, k) in labels" :key="k"
              >{{ text
              }}<input
                type="number"
                min="1"
                :max="k === 'days' ? 3650 : 1440"
                required
                v-model.number="form[k]"
            /></label>
            <label
              >变更依据<input
                required
                maxlength="200"
                v-model.trim="reason"
                placeholder="填写演练依据"
            /></label>
          </div>
          <p>保存后　{{ summary(form) }}</p>
          <n-button
            attr-type="submit"
            type="primary"
            :disabled="busy || !reason"
            >保存新版本</n-button
          >
        </form>
        <p v-else>历史组保持原规则。</p>
        <h3>变更记录</h3>
        <p v-if="!sheet.history.length">当前沿用默认规则。</p>
        <article v-for="h in sheet.history" :key="h.policy.revision">
          <b>V{{ h.policy.revision }} · {{ stamp(h.at) }} · {{ h.by }}</b>
          <p>{{ summary(h.policy) }}</p>
          {{ h.detail }}
        </article>
      </template>
      <template v-else>
        <p v-if="mode === 'gaps'">
          按原差异追踪跨班进度。核查和审批保留原始点数，不自动扣款、改账或核销。
        </p>
        <p v-if="mode === 'ledger'">
          按办理日期查询历史。钱物仅列审批进度。需到场办理的事项请进入督导复核。
        </p>
        <p v-if="mode === 'vault'">
          按照片汇总引用。未结保护期间持续保留，结案后重新计时。到期封存，延长需留依据。未绑定
          {{ sheet.unbound }} 张。
        </p>
        <div class="filters">
          <input
            type="search"
            v-model="query"
            aria-label="搜索记录"
            placeholder="编号、点位或人员"
          />
          <input type="date" aria-label="办理日期" v-model="date" />
          <select v-if="mode === 'ledger'" aria-label="业务分类" v-model="kind">
            <option
              v-for="v in [
                '全部',
                '巡检整改',
                '管理接管',
                '钱物差异',
                '证据归档'
              ]"
              :key="v"
            >
              {{ v }}
            </option>
          </select>
          <select v-model="state" aria-label="状态">
            <option
              v-for="v in mode === 'vault'
                ? [
                    '全部',
                    '未结保护',
                    '留存中',
                    '到期封存',
                    '待复核',
                    '已归档',
                    '销毁待复核',
                    '销毁退回',
                    '已批准待销毁',
                    '已销毁'
                  ]
                : [
                    '全部',
                    '未结',
                    '已结',
                    '超期',
                    ...(mode === 'ledger'
                      ? ['追踪中', '追踪超期', '待销项']
                      : [])
                  ]"
              :key="v"
            >
              {{ v }}
            </option>
          </select>
        </div>
        <template v-if="mode === 'vault'">
          <p>匹配 {{ pictures.length }} 张</p>
          <article v-for="p in pictures" :key="p.id">
            <div class="tools">
              <b>{{ p.refs[0]?.label }}</b
              ><strong>{{ p.state }}</strong>
            </div>
            <p>
              {{ p.by }} · {{ stamp(p.at) }} ·
              {{ p.open ? '未结，暂不封存' : '封存时间 ' + stamp(p.until) }} ·
              关联 {{ p.refs.length }} 条
            </p>
            <p v-if="p.state === '已销毁'">原图已清除，保留摘要及审批记录。</p>
            <p v-else-if="!p.intact" class="warn">
              原件缺失或摘要不一致，请核对。
            </p>
            <details>
              <summary>引用与留存记录</summary>
              <p>{{ p.id }} · SHA-256 {{ p.digest }}</p>
              <p v-for="r in p.refs" :key="r.id">{{ r.label }}</p>
              <p v-for="e in p.changes" :key="e.at">
                {{ stamp(e.at) }} · {{ e.by }} · {{ e.detail }}
              </p>
            </details>
            <img v-if="photo === p.id" :src="picture" alt="巡检证据" />
            <div class="tools">
              <n-button
                v-if="['未结保护', '留存中'].includes(p.state) && p.intact"
                :disabled="busy"
                @click="run(undefined, p.id)"
                >{{ photo === p.id ? '收起照片' : '核验并查看' }}</n-button
              >
              <n-button
                v-if="
                  sheet.enabled &&
                  ['到期封存', '留存中', '未结保护'].includes(p.state)
                "
                :disabled="busy"
                @click="
                  editing = editing === p.id ? '' : p.id;
                  reason = '';
                  days = 30;
                "
                >延长留存</n-button
              >
            </div>
            <form
              v-if="editing === p.id"
              @submit.prevent="
                run({
                  type: 'EXTEND',
                  lineId: 'KEEP-' + p.id,
                  version: p.version,
                  days,
                  reason
                })
              "
            >
              <label
                >追加天数<input
                  v-model.number="days"
                  type="number"
                  required
                  min="1"
                  max="3650" /></label
              ><label
                >延长依据<input
                  v-model.trim="reason"
                  required
                  maxlength="200" /></label
              ><n-button
                attr-type="submit"
                :disabled="busy || !reason"
                type="primary"
                >确认延长</n-button
              >
            </form>
          </article>
        </template>
        <template v-else>
          <template v-if="mode === 'ledger'">
            <div class="metrics">
              <div
                v-for="(value, k) in {
                  督导决定: summaryStats.total,
                  通过次数: summaryStats.accepted,
                  退回次数: summaryStats.returned,
                  通过率: summaryStats.rate,
                  追踪中: summaryStats.tracked,
                  待销项: summaryStats.waiting
                }"
                :key="k"
              >
                {{ k }}<b>{{ value }}</b>
              </div>
            </div>
            <p>
              统计当前筛选范围内巡检、接管、差异及归档的督导决定。通过率按通过次数除以通过与退回总次数计算。追踪按事项计，原单办结后另核销项。
            </p>
          </template>
          <div class="tools">
            <p>
              匹配 {{ filtered.length }} 条　未结
              {{ filtered.filter((r) => r.open).length }}　超期
              {{ filtered.filter(overdue).length }}
            </p>
            <n-button v-if="mode === 'ledger'" @click="$emit('review')"
              >进入督导复核</n-button
            >
          </div>
          <article v-for="r in filtered" :key="r.id + r.trail[0].at">
            <div class="tools">
              <b>{{ r.kind }} · {{ r.title }}</b
              ><strong :class="{ warn: overdue(r) }"
                >{{ r.status }}{{ overdue(r) ? ' · 超期' : '' }}</strong
              >
            </div>
            <p>
              {{ r.id }} · {{ r.owner }} · V{{ r.rule }}
              <span v-if="r.original"> · 原限 {{ stamp(r.original) }}</span
              ><span v-if="r.due && r.open"> · 回查 {{ stamp(r.due) }}</span>
            </p>
            <p v-if="r.tier">
              {{ r.tier }}　{{ r.form ? '处理单 ' + r.form : '' }}　{{
                r.receipt ? '回执 ' + r.receipt : ''
              }}
            </p>
            <p v-if="r.delta">{{ r.delta }}</p>
            <p v-if="r.ref">原凭据 {{ r.ref }}</p>
            <details :open="r.open">
              <summary>办理记录 · {{ r.trail.length }} 条</summary>
              <p v-for="(t, i) in r.trail" :key="i">
                {{ stamp(t.at) }}　{{ t.by }} · {{ t.label }}　{{ t.detail }}
                <n-button
                  size="small"
                  v-if="t.imageId"
                  :disabled="busy"
                  @click="run(undefined, t.imageId)"
                  >{{ photo === t.imageId ? '收起照片' : '查看照片' }}</n-button
                >
                <img
                  v-if="t.imageId && photo === t.imageId"
                  :src="picture"
                  alt="复核照片"
                />
              </p>
              <p v-for="(a, i) in r.alerts" :key="'a' + i">
                {{ stamp(a.at) }}　提醒 {{ a.recipient }} ·
                {{ a.ack ? '知悉 ' + stamp(a.ack) : '未知悉' }} ·
                {{ a.closed ? '解除 ' + stamp(a.closed) : '仍在跟进' }}
              </p>
            </details>
            <template v-if="mode === 'ledger' && sheet.trackingEnabled">
              <p v-for="(e, i) in r.follow" :key="i">
                {{ stamp(e.at) }} · {{ e.by }} {{ e.label }} ·
                {{ e.detail }}　{{ e.due ? '回查 ' + stamp(e.due) : '' }}
              </p>
              <p v-if="r.tracking" :class="{ warn: late(r) }">
                {{
                  !r.open
                    ? '原单已结，待督导销项'
                    : late(r)
                      ? '回查已超期'
                      : '异常追踪中'
                }}
              </p>
              <p v-if="r.escalated" class="warn">
                已升级，等待本店管理员响应。
              </p>
              <form
                v-else-if="editing === r.trackId"
                @submit.prevent="
                  run({
                    lineId: r.trackId,
                    version: r.version,
                    type: closing ? 'RESOLVE' : 'FOLLOW',
                    proof: reason,
                    ...(closing ? {} : { minutes })
                  })
                "
              >
                <label v-if="!closing"
                  >下次回查（分钟）<input
                    v-model.number="minutes"
                    type="number"
                    required
                    min="1"
                    max="1440"
                /></label>
                <label
                  >{{ closing ? '核实销项依据' : '处置进展和下一步'
                  }}<input required maxlength="200" v-model.trim="reason"
                /></label>
                <div class="tools">
                  <n-button
                    attr-type="submit"
                    type="primary"
                    :disabled="busy || !reason"
                    >{{ closing ? '确认销项' : '登记跟进' }}</n-button
                  ><n-button :disabled="busy" @click="editing = ''"
                    >取消</n-button
                  >
                </div>
              </form>
              <n-button
                v-else-if="r.open || r.tracking"
                :disabled="busy"
                @click="
                  editing = r.trackId;
                  closing = !r.open;
                  reason = '';
                  minutes = 30;
                "
                >{{
                  !r.open ? '核实销项' : r.tracking ? '追加跟进' : '发起追踪'
                }}</n-button
              >
            </template>
            <n-button
              v-if="mode === 'gaps' && r.open && r.shift !== undefined"
              @click="$emit('open', r.shift, r.id.slice(2))"
              >查看与审批</n-button
            >
          </article>
        </template>
        <p v-if="!(mode === 'vault' ? pictures.length : filtered.length)">
          当前范围暂无记录。
        </p>
      </template>
    </template>
  </section>
</template>
<style scoped>
.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(125px, 100%), 1fr));
  gap: 8px;
  margin: 16px 0;
}
.metrics div {
  background: #f2f6fc;
  color: #455d7e;
  padding: 12px;
  border-radius: 8px;
}
.metrics b {
  display: block;
  font-size: 22px;
  color: #133b77;
  font-variant-numeric: tabular-nums;
  margin-top: 6px;
}
.register {
  padding: 18px;
  background: white;
  border: 1px solid #dce4ef;
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.tools,
.filters {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
}
.filters > * {
  flex: 1 1 134px;
}
.settings {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
}
article,
form {
  border-top: 1px solid #dce4ef;
  padding: 16px 0;
}
p {
  color: #455b78;
  line-height: 1.6;
  margin: 9px 0;
}
h2 {
  font-size: 18px;
  margin: 0;
}
b {
  font-size: 16px;
}
strong,
.ok {
  color: #116951;
}
.warn {
  color: #a53813;
}
img {
  display: block;
  max-width: 100%;
  max-height: 360px;
  margin: 12px 0;
}
summary {
  cursor: pointer;
  color: #275aa6;
}
details {
  margin: 10px 0;
}
input,
select {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid #bdcbe0;
  border-radius: 7px;
  min-height: 40px;
  font: inherit;
  color: inherit;
  padding: 6px;
  background: white;
}
label {
  display: block;
  line-height: 2;
  margin-bottom: 6px;
}
@media (max-width: 520px) {
  .register {
    padding: 12px;
  }
}
</style>
