<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { NButton } from 'naive-ui';
import { officeRequest } from './office-api';
type Rule = {
  version: number;
  first: number;
  second: number;
  finance: boolean;
  audit: boolean;
  link: boolean;
};
type Log = { at: number; by: string; label: string; detail: string };
type Price = {
  origin?: string;
  document?: string;
  until?: number;
  stopped?: boolean;
  price: number;
  version: number;
  proof: string;
  by: string;
  at: number;
};
type Quote = {
  active: boolean;
  id: string;
  name: string;
  unit: string;
  version: number;
  history: Price[];
};
type Row = {
  dispute?: { cause: string; plan: string; proof: string; by: string };
  hold?: boolean;
  price?: Price;
  valuation?: string;
  exception?: string;
  id: string;
  version: number;
  title: string;
  status: string;
  history: Log[];
  by?: string;
  until?: number;
  owner?: string;
  due?: number;
  lineVersion?: number;
  round?: string;
  tier?: string;
  unit?: string;
  amount?: string;
  form?: string;
  compare?: string;
  source?: string;
  blocked?: boolean;
};
type Result = {
  governed: boolean;
  modern: boolean;
  catalog?: Quote[];
  attempts?: {
    operationId: string;
    formCode: string;
    actor: string;
    receipt?: string;
    createdAt: string;
    result: string;
    observed: {
      outcome: string;
      proof: string;
      code?: string;
      quantity?: number;
      unit?: string;
      cents?: number;
      reasons: string[];
      due?: number;
    };
  }[];
  now: number;
  rule: Rule;
  items?: Row[];
  photos?: Row[];
  lead?: boolean;
  history?: (Log & { rule: Rule })[];
  forms?: {
    adjustments?: Log[];
    valuation?: {
      origin?: string;
      document?: string;
      cents: number;
      price?: number;
      unit?: string;
      version?: number;
      proof?: string;
    };
    gapId: string;
    code: string;
    state: string;
    delta: string;
    receipt?: string;
    actor: string;
    proof: string;
    createdAt: string;
  }[];
  alerts?: { item: string; ackAt?: string; cycle: number; level: string }[];
};
const props = defineProps<{
  mode: 'admin' | 'finance' | 'audit' | 'manager';
}>();
const names = {
  admin: '审批权限与金额分级',
  finance: '财务终审与处理单',
  audit: '督导审批与归档复核',
  manager: '证据到期处置'
};
const labels: Record<string, string> = {
  PROPOSE: '提交调处',
  ACCEPT_PLAN: '核准调处',
  RETURN_PLAN: '退回调处',
  VALUE: '补核单价',
  MATCH: '录入回执对账',
  CHASE: '跟进异常回执',
  DESTROY_REQUEST: '申请销毁',
  DESTROY_APPROVE: '核准销毁',
  DESTROY_REJECT: '退回销毁',
  PASS: '通过审批',
  BACK: '退回补证',
  LINK: '关联处理单',
  VOID: '解除误关联',
  FINISH: '确认财务回执',
  ARCHIVE: '申请归档',
  REJECT: '退回申请',
  CONFIRM: '核准归档'
};
const formStatus: Record<string, string> = {
  EXCEPTION: '异常回执',
  LINKED: '待回执',
  UNLINKED: '已解除',
  CONFIRMED: '已核对'
};
const stamp = (v: number) =>
  new Date(v + 28800000).toISOString().slice(0, 16).replace('T', ' ');
const flags = {
  audit: '区域督导 · 二级及以上复核',
  finance: '验收财务 · 三级终审',
  link: '验收财务 · 单据关联、解除及回执核对'
};
const fmt = (p: Rule) =>
  '一级 ≤ ' +
  (p.first / 100).toFixed(2) +
  ' 元　　二级 ≤ ' +
  (p.second / 100).toFixed(2) +
  ' 元　　其余三级';
const data = ref<Result>(),
  busy = ref(false),
  error = ref(''),
  notice = ref(''),
  query = ref(''),
  edit = ref(''),
  kind = ref('');
const draft = ref({
  first: '',
  second: '',
  audit: false,
  finance: false,
  link: false,
  reason: ''
});
const blank = () => ({
  origin: '采购入库单',
  document: '',
  days: 30,
  plan: '补正回执',
  cause: '录入有误',
  proof: '',
  delta: '',
  code: '',
  receipt: '',
  outcome: '成功',
  amount: '',
  quantity: '',
  minutes: 60
});
const input = ref(blank());
const money = (c: number) => (c / 100).toFixed(2);
const totals = computed(() => {
  const active = (data.value?.forms ?? []).filter(
    (f) => f.state !== 'UNLINKED'
  );
  const sum = (state?: string) =>
    money(
      active.reduce(
        (n, f) =>
          !state || f.state === state ? n + (f.valuation?.cents ?? 0) : n,
        0
      )
    );
  return {
    net: sum(),
    matched: sum('CONFIRMED'),
    count: active.filter((f) => f.state === 'EXCEPTION').length,
    waiting: active.filter((f) => f.state === 'LINKED').length
  };
});
const attemptsByCode = computed(() => {
  const groups = new Map<string, NonNullable<Result['attempts']>>();
  for (const item of data.value?.attempts ?? []) {
    const group = groups.get(item.formCode) ?? [];
    group.push(item);
    groups.set(item.formCode, group);
  }
  return groups;
});
function matchForm(code: string, gap: string, receipt?: string) {
  return [
    code,
    gap,
    receipt,
    ...(attemptsByCode.value.get(code) ?? []).flatMap((a) => [
      a.receipt,
      a.observed.code,
      ...a.observed.reasons
    ])
  ]
    .join(' ')
    .toLowerCase()
    .includes(query.value.toLowerCase());
}
const rows = computed(() =>
  [...(data.value?.items ?? []), ...(data.value?.photos ?? [])].filter(
    (x) =>
      (x.form && matchForm(x.form, x.id)) ||
      [x.title, x.id, x.by, x.owner, x.form, x.status]
        .join(' ')
        .toLowerCase()
        .includes(query.value.trim().toLowerCase())
  )
);
function options(r: Row) {
  if (r.blocked) return [];
  if (r.id.startsWith('KEEP-')) {
    if (
      props.mode === 'manager' &&
      ['到期封存', '暂存超时', '退回'].includes(r.status)
    )
      return ['ARCHIVE'];
    if (props.mode === 'audit' && r.status === '待复核')
      return ['CONFIRM', 'REJECT'];
    if (data.value?.modern) {
      if (
        props.mode === 'manager' &&
        !r.hold &&
        ['已归档', '销毁退回'].includes(r.status)
      )
        return ['DESTROY_REQUEST'];
      if (props.mode === 'audit' && r.status === '销毁待复核')
        return r.hold
          ? ['DESTROY_REJECT']
          : ['DESTROY_APPROVE', 'DESTROY_REJECT'];
    }
    return [];
  }
  if (r.status === '待核单价') return r.price ? ['VALUE'] : [];
  if (data.value?.governed) {
    if (r.status === '异常回执') return ['PROPOSE', 'CHASE'];
    if (r.status === '调处待复核') return ['ACCEPT_PLAN', 'RETURN_PLAN'];
    if (r.status === '待补正回执') return ['MATCH'];
    if (r.status === '待解除错单') return ['VOID'];
  }
  if (r.status === '异常回执') return ['MATCH', 'CHASE', 'VOID'];
  if (r.status === '待财务回执' && data.value?.modern) return ['MATCH', 'VOID'];
  return r.status === '待财务回执'
    ? ['FINISH', 'VOID']
    : r.status === '待关联处理单'
      ? ['LINK']
      : ['PASS', 'BACK'];
}
function begin(r: Row, type: string) {
  edit.value = r.id;
  kind.value = type;
  input.value = blank();
  error.value = '';
  notice.value = '';
}
let key = '',
  prev = '';
const api = (body?: object) => officeRequest(props.mode, body);
async function run(row?: Row | Quote | 'config', ack?: object) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    if (ack) {
      await api({ ack });
      notice.value = '已记录知悉，原单仍需处理';
    }
    if (row && data.value) {
      const operation =
        row === 'config'
          ? {
              lineId: 'TIERS',
              type: 'TIERS',
              version: data.value.rule.version,
              ...draft.value
            }
          : 'name' in row
            ? {
                lineId: 'PRICE-' + row.id,
                type: kind.value === 'STOP_PRICE' ? 'STOP_PRICE' : 'PRICE',
                unit: row.unit,
                version: row.version,
                ...(kind.value === 'STOP_PRICE'
                  ? {}
                  : {
                      price: input.value.amount,
                      ...(data.value.governed
                        ? {
                            origin: input.value.origin,
                            document: input.value.document,
                            days: input.value.days
                          }
                        : {})
                    }),
                proof: input.value.proof
              }
            : {
                lineId: row.id,
                ...(kind.value === 'PROPOSE'
                  ? { cause: input.value.cause, plan: input.value.plan }
                  : {}),
                ...(kind.value === 'VALUE'
                  ? { priceVersion: row.price?.version }
                  : {}),
                ...(kind.value === 'LINK' && data.value.modern
                  ? {
                      amount:
                        row.unit === '元'
                          ? input.value.delta
                          : input.value.amount
                    }
                  : {}),
                ...(kind.value === 'CHASE'
                  ? { minutes: input.value.minutes }
                  : {}),
                ...(kind.value === 'MATCH'
                  ? {
                      code: input.value.code,
                      receipt: input.value.receipt,
                      outcome: input.value.outcome,
                      amount: input.value.amount,
                      quantity: input.value.quantity,
                      minutes: input.value.minutes,
                      unit: row.unit
                    }
                  : {}),
                version: row.version,
                type: kind.value,
                proof: input.value.proof,
                ...(row.round
                  ? {
                      lineVersion: row.lineVersion,
                      round: row.round,
                      ruleVersion: data.value.rule.version
                    }
                  : {}),
                ...(['LINK', 'VOID', 'FINISH'].includes(kind.value)
                  ? { code: input.value.code }
                  : {}),
                ...(kind.value === 'LINK'
                  ? { delta: input.value.delta, unit: row.unit }
                  : {}),
                ...(kind.value === 'FINISH'
                  ? { receipt: input.value.receipt }
                  : {})
              };
      const text = JSON.stringify(operation);
      if (!key || prev !== text) {
        key = 'w-' + crypto.randomUUID();
        prev = text;
      }
      const result = await api({ operation, operationId: key });
      key = '';
      notice.value =
        result.personId +
        ' · ' +
        (row === 'config'
          ? '已保存 V' + result.version
          : 'name' in row
            ? row.name +
              (kind.value === 'STOP_PRICE' ? ' · 已停用 V' : ' · 已登记 V') +
              result.version
            : row.title + ' · ' + labels[kind.value] + '已登记');
    }
    const result: Result = await api();
    data.value = result;
    edit.value = '';
    if (result.rule) {
      const p = result.rule;
      draft.value = {
        first: (p.first / 100).toFixed(2),
        second: (p.second / 100).toFixed(2),
        audit: p.audit,
        finance: p.finance,
        link: p.link,
        reason: ''
      };
    }
  } catch (e) {
    if (!row && !ack) data.value = undefined;
    error.value = e instanceof Error ? e.message : '请重新读取';
  } finally {
    busy.value = false;
  }
}
onMounted(() => run());
</script>
<template>
  <section class="office">
    <div class="bar">
      <h2>{{ names[mode] }}</h2>
      <n-button :loading="busy" @click="run()">刷新记录</n-button>
    </div>
    <p role="alert" class="warn" v-if="error">{{ error }}</p>
    <p v-if="notice" role="status" class="ok">{{ notice }}</p>
    <template v-if="data">
      <template v-if="mode === 'admin'">
        <p>当前演练组 · V{{ data.rule.version }}　{{ fmt(data.rule) }}</p>
        <div class="steps">
          <div><b>一级</b>店长核准</div>
          <div><b>二级</b>店长 → 督导</div>
          <div><b>三级</b>店长 → 督导 → 财务</div>
        </div>
        <p>
          按原交出、接班实点和实收中最大差值分级。{{
            data.modern
              ? '商品按当时单价折算，缺价须由财务补核。'
              : '未计价商品走三级。'
          }}各级均需关联处理单并核对回执。
        </p>
        <p class="tip">
          店长差异审批 · {{ data.lead ? '已授权' : '未授权' }}　从「返回交接 →
          收银 → 岗位授权」变更。下列权限仅限本组。
        </p>
        <form @submit.prevent="run('config')">
          <div class="columns">
            <label
              >一级上限（元）<input
                required
                inputmode="decimal"
                v-model.trim="draft.first" /></label
            ><label
              >二级上限（元）<input
                required
                inputmode="decimal"
                v-model.trim="draft.second"
            /></label>
          </div>
          <label v-for="(label, k) in flags" :key="k" class="check"
            ><input type="checkbox" v-model="draft[k]" /> {{ label }}</label
          >
          <label
            >变更依据<input
              v-model.trim="draft.reason"
              maxlength="200"
              required
              placeholder="填写本次变更的演练依据"
          /></label>
          <p>金额档位仅作用于新增差异。撤权立即生效，未结单保留原审批层级。</p>
          <n-button
            type="primary"
            attr-type="submit"
            :disabled="busy || !draft.reason"
            >保存审批配置</n-button
          >
        </form>
        <template v-if="data.modern">
          <h3>商品单价</h3>
          <p>
            每次登记生成新版。已计价的差异保留原单价，缺价单须由财务选用最新价并确认依据。
          </p>
          <article v-for="q in data.catalog" :key="q.id">
            <div class="bar">
              <b
                >{{ q.id }} · {{ q.name }}　{{
                  q.active && q.history[0]
                    ? money(q.history[0].price) +
                      ' 元/' +
                      q.unit +
                      ' · V' +
                      q.version
                    : q.history[0]?.stopped
                      ? '已停用'
                      : q.version
                        ? '已到期'
                        : '未登记'
                }}</b
              >
              <n-button
                :disabled="!!edit || busy"
                @click="
                  kind = 'PRICE';
                  edit = q.id;
                  input = blank();
                "
                >登记单价</n-button
              >
            </div>
            <p v-if="data.governed && q.active && q.history[0]?.until">
              {{ q.history[0].origin }} · {{ q.history[0].document }}　有效至
              {{ stamp(q.history[0].until) }}　<n-button
                size="small"
                :disabled="busy || !!edit"
                @click="
                  kind = 'STOP_PRICE';
                  input = blank();
                  edit = q.id;
                "
                >停用价目</n-button
              >
            </p>
            <details v-if="q.version">
              <summary>历次单价</summary>
              <p v-for="h in q.history" :key="h.version">
                V{{ h.version }} · {{ h.stopped ? '停用' : h.origin }}
                {{ h.document }}
                {{ h.until && !h.stopped ? '至 ' + stamp(h.until) : '' }} ·
                {{ money(h.price) }} 元/{{ q.unit }} · {{ stamp(h.at) }} ·
                {{ h.by }} · {{ h.proof }}
              </p>
            </details>
            <form v-if="edit === q.id" @submit.prevent="run(q)">
              <p v-if="kind === 'STOP_PRICE'" class="warn">
                停用后新差异暂停核价，旧单继续使用已冻结的单价。
              </p>
              <template v-else>
                <div v-if="data.governed" class="columns">
                  <label
                    >价格来源<select v-model="input.origin">
                      <option
                        v-for="s in ['采购入库单', '调拨单', '核定价表']"
                        :key="s"
                      >
                        {{ s }}
                      </option>
                    </select></label
                  ><label
                    >来源单号<input
                      required
                      maxlength="40"
                      v-model.trim="input.document"
                      placeholder="如 IN-701" /></label
                  ><label
                    >即日起有效天数<input
                      required
                      type="number"
                      min="1"
                      max="365"
                      v-model.number="input.days"
                  /></label>
                </div>
                <label
                  >单价（元/{{ q.unit }}）<input
                    required
                    inputmode="decimal"
                    v-model.trim="input.amount"
                /></label>
              </template>
              <label
                >{{ kind === 'STOP_PRICE' ? '停用原因' : '计价依据'
                }}<input required maxlength="200" v-model.trim="input.proof"
              /></label>
              <p class="warn" v-if="error">{{ error }}</p>
              <div class="buttons">
                <n-button type="primary" :disabled="busy" attr-type="submit">{{
                  kind === 'STOP_PRICE' ? '确认停用' : '保存单价'
                }}</n-button
                ><n-button @click="edit = ''">取消</n-button>
              </div>
            </form>
          </article></template
        >
        <article v-for="h in data.history" :key="h.at">
          <b>V{{ h.rule.version }}　{{ h.by }} · {{ stamp(h.at) }}</b>
          <p>{{ fmt(h.rule) }} · {{ h.detail }}</p>
          <span v-for="(label, k) in flags" :key="k"
            >{{ label }} {{ h.rule[k] ? '开' : '关' }}　</span
          >
        </article>
      </template>
      <template v-else>
        <p v-if="mode === 'finance'">
          终审 {{ data.rule.finance ? '已授权' : '未授权' }} · 关联与回执
          {{
            data.rule.link ? '已授权' : '未授权'
          }}。仅核对虚构原单，不发起扣款、调账或核销。
        </p>
        <p v-else-if="mode === 'audit'">
          差异复核
          {{
            data.rule.audit ? '已授权' : '未授权'
          }}。归档前核实引用与申请依据，退回后可由店长重新申请或办理延期。
        </p>
        <p v-else>
          列出七日内到期、已到期、未绑定超时及归档记录。未结证据自动保护。到期后申请归档，督导核准后永久锁定调阅，{{
            data.governed ? '管理员执行销毁前保留原图。' : '本机保留文件。'
          }}
        </p>
        <p
          v-if="data.modern && ['manager', 'audit'].includes(mode)"
          class="tip"
        >
          已归档证据须由店长另行申请销毁，督导独立复核。{{
            data.governed
              ? '核准后由管理员到「分店授权与审计」逐张核对并执行。'
              : '批准后停在待销毁，原文件继续封存。'
          }}
        </p>
        <div
          class="steps"
          v-if="mode === 'finance' && data.modern && data.rule.link"
        >
          <div><b>有效原单净额</b>{{ totals.net }} 元</div>
          <div><b>已核对净额</b>{{ totals.matched }} 元</div>
          <div><b>待回执</b>{{ totals.waiting }} 单</div>
          <div><b>异常回执</b>{{ totals.count }} 单</div>
        </div>
        <div v-for="a in data.alerts" :key="a.item" class="bar warn">
          超期 · {{ a.item }} <span v-if="a.ackAt">已知悉</span
          ><n-button
            v-else
            size="small"
            :disabled="busy"
            @click="run(undefined, a)"
            >我已知悉</n-button
          >
        </div>
        <input
          type="search"
          aria-label="搜索办理事项"
          placeholder="单号、回执号、状态、点位或人员"
          v-model.trim="query"
        />
        <p>
          匹配 {{ rows.length }} 条　可办理
          {{ rows.filter((r) => options(r).length).length }} 条
        </p>
        <article v-for="r in rows" :key="r.id">
          <div class="bar">
            <b>{{ r.title }}</b
            ><strong>{{ r.status }}</strong>
          </div>
          <p>
            {{ r.id }} · {{ r.owner || r.by }}　{{ r.tier }}
            <span v-if="r.due">截至 {{ stamp(r.due) }}</span
            ><span v-if="r.until">到期 {{ stamp(r.until) }}</span>
          </p>
          <p v-if="r.amount">
            {{ r.compare }} · 处理单应核 {{ r.amount }}　{{ r.form }}　{{
              r.source
            }}
          </p>
          <p v-if="r.valuation">{{ r.valuation }}</p>
          <p v-if="r.hold" class="warn">督导追踪中，暂停销毁。</p>
          <p v-if="r.exception" class="warn">
            {{ r.exception }} ·
            {{ data.governed ? '按复核方案处理，原单保留' : '核实后重新对账' }}
          </p>
          <p v-if="r.dispute" class="tip">
            {{ r.dispute.by }} · {{ r.dispute.cause }} ·
            {{ r.dispute.plan }}　{{ r.dispute.proof }}
          </p>
          <p v-if="r.price?.origin">
            {{ r.price.origin }} · {{ r.price.document }}
          </p>
          <p v-if="r.status === '待核单价'" class="tip">
            {{
              r.price
                ? '待确认 V' +
                  r.price.version +
                  ' · ' +
                  money(r.price.price) +
                  ' 元/' +
                  r.unit +
                  ' · ' +
                  r.price.proof
                : '请管理员先登记有效单价'
            }}
          </p>
          <details v-if="r.history.length" :open="r.status !== '已归档'">
            <summary>办理记录 · {{ r.history.length }} 条</summary>
            <p v-for="(e, i) in r.history" :key="i">
              {{ stamp(e.at) }} · {{ e.by }} · {{ e.label }}　{{ e.detail }}
            </p>
          </details>
          <p class="warn" v-if="r.blocked">请先完成当班接手或管理接管。</p>
          <form v-if="edit === r.id" @submit.prevent="run(r)">
            <b>{{ labels[kind] }}</b>
            <div class="columns" v-if="kind === 'PROPOSE'">
              <label
                >差异原因<select v-model="input.cause">
                  <option
                    v-for="s in [
                      '录入有误',
                      '原单选错',
                      '外部退回',
                      '未收回执',
                      '其他'
                    ]"
                    :key="s"
                  >
                    {{ s }}
                  </option>
                </select></label
              >
              <label
                >调处方案<select v-model="input.plan">
                  <option>补正回执</option>
                  <option>解除错单</option>
                </select></label
              >
            </div>
            <label v-if="['LINK', 'VOID', 'FINISH', 'MATCH'].includes(kind)"
              >财务处理单号<input
                v-model.trim="input.code"
                maxlength="40"
                required
                placeholder="核对原单，如 FIN-001"
            /></label>
            <label v-if="kind === 'LINK'"
              >原单有符号差异（{{ r.unit }}，短少填负数）<input
                v-model.trim="input.delta"
                required
            /></label>
            <label v-if="kind === 'MATCH'"
              >回执结果<select v-model="input.outcome">
                <option
                  v-for="o in ['成功', '失败', '退回', '未收到']"
                  :key="o"
                >
                  {{ o }}
                </option>
              </select></label
            >
            <label
              v-if="
                kind === 'MATCH' && input.outcome === '成功' && r.unit !== '元'
              "
              >回执数量（{{ r.unit }}，短少填负数）<input
                required
                v-model.trim="input.quantity"
            /></label>
            <label
              v-if="
                (kind === 'MATCH' && input.outcome === '成功') ||
                (kind === 'LINK' && data.modern && r.unit !== '元')
              "
              >{{
                kind === 'LINK' ? '原单' : '回执'
              }}金额（元，短少填负数）<input
                required
                v-model.trim="input.amount"
            /></label>
            <label v-if="['MATCH', 'CHASE'].includes(kind)"
              >异常回查间隔（分钟）<input
                type="number"
                min="1"
                max="1440"
                required
                v-model.number="input.minutes"
            /></label>
            <label v-if="kind === 'FINISH' || kind === 'MATCH'"
              >财务回执号<input
                v-model.trim="input.receipt"
                maxlength="40"
                :required="kind === 'FINISH' || input.outcome === '成功'"
            /></label>
            <label
              >办理依据与意见<input
                v-model.trim="input.proof"
                required
                maxlength="200"
                placeholder="仅填写虚构凭据"
            /></label>
            <p v-if="error" class="warn">{{ error }}</p>
            <div class="buttons">
              <n-button type="primary" attr-type="submit" :disabled="busy"
                >确认{{ labels[kind] }}</n-button
              ><n-button :disabled="busy" @click="edit = ''">取消</n-button>
            </div>
          </form>
          <div v-else class="buttons">
            <n-button
              v-for="(act, i) in options(r)"
              :key="act"
              :disabled="busy || !!edit"
              :type="i ? 'default' : 'primary'"
              @click="begin(r, act)"
              >{{ labels[act] }}</n-button
            >
          </div>
        </article>
        <p v-if="!rows.length">当前范围暂无办理事项。</p>
        <template v-if="mode === 'finance' && data.forms?.length"
          ><h3>财务处理单记录</h3>
          <article
            v-for="f in data.forms.filter((x) =>
              matchForm(x.code, x.gapId, x.receipt)
            )"
            :key="f.code"
          >
            <div class="bar">
              <b>{{ f.code }} · {{ f.gapId }}</b
              ><strong>{{ formStatus[f.state] }}</strong>
            </div>
            <p>
              {{ stamp(+new Date(f.createdAt)) }}　{{ f.actor }} ·
              {{ f.delta }} · {{ f.proof }}　{{
                f.receipt ? '回执 ' + f.receipt : ''
              }}
            </p>
            <p v-if="f.valuation">
              冻结金额 {{ money(f.valuation.cents) }} 元<span
                v-if="f.valuation.price"
              >
                · {{ f.valuation.origin }} {{ f.valuation.document }} V{{
                  f.valuation.version
                }}
                · {{ money(f.valuation.price) }} 元/{{ f.valuation.unit }} ·
                {{ f.valuation.proof }}</span
              >
            </p>
            <details v-if="f.adjustments?.length">
              <summary>调处记录 · {{ f.adjustments.length }} 条</summary>
              <p v-for="(h, i) in f.adjustments" :key="i">
                {{ stamp(h.at) }}　{{ h.by }} · {{ h.label }}　{{ h.detail }}
              </p>
            </details>
            <p
              v-for="a in attemptsByCode.get(f.code)"
              :key="a.operationId"
              :class="{ warn: a.result === 'EXCEPTION' }"
            >
              {{ stamp(+new Date(a.createdAt)) }} · {{ a.actor }} ·
              {{
                a.result === 'EXCEPTION'
                  ? '对账异常 · 回执' + a.observed.outcome
                  : a.result === 'MATCHED'
                    ? '对账相符'
                    : '跟进'
              }}
              {{ a.observed.code }}　{{ a.receipt }}
              <span v-if="a.observed.quantity !== undefined"
                >{{ a.observed.quantity }}{{ a.observed.unit }}</span
              >
              <span v-if="a.observed.cents !== undefined">
                {{ money(a.observed.cents) }} 元</span
              >
              {{ a.observed.reasons.join('、') }} · {{ a.observed.proof }}
              <span v-if="a.observed.due"
                >约定回查 {{ stamp(a.observed.due) }}</span
              >
            </p>
          </article></template
        >
      </template>
    </template>
  </section>
</template>
<style scoped>
.office {
  border-radius: 12px;
  border: 1px solid #dce4ef;
  background: white;
  padding: 18px;
  overflow-wrap: anywhere;
}
h2,
h3 {
  font-size: 18px;
  margin: 0;
}
.bar,
.buttons,
.check {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.bar {
  justify-content: space-between;
}
.steps,
.columns {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
}
.steps > div,
.tip {
  padding: 14px;
  background: #f2f6fc;
  border-radius: 9px;
  color: #1a4484;
}
.steps b {
  display: block;
  margin-bottom: 6px;
}
label {
  display: block;
  margin: 12px 0;
  line-height: 1.8;
}
article,
form {
  padding: 16px 0;
  border-top: 1px solid #dce4ef;
}
p {
  color: #435a74;
  line-height: 1.65;
}
strong,
.ok {
  color: #126d54;
}
.warn {
  color: #a33c19;
}
select,
input:not([type='checkbox']) {
  min-height: 42px;
  border-radius: 7px;
  border: 1px solid #bdcbe0;
  color: inherit;
  padding: 8px;
  width: 100%;
  box-sizing: border-box;
  font: inherit;
}
input[type='checkbox'] {
  width: 18px;
  height: 18px;
}
summary {
  cursor: pointer;
  color: #23569b;
}
details {
  margin: 12px 0;
}
@media (max-width: 520px) {
  .office {
    padding: 12px;
  }
}
</style>
