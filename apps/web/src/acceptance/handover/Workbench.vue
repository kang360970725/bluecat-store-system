<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { NButton, NConfigProvider, NCheckbox, NInput } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { blueCatTheme } from '@/design/theme';
import {
  handoverReceipt,
  recordHandover,
  sheetStatus,
  pendingSignChecks,
  type HandoverActor,
  type HandoverOperation,
  type HandoverPost,
  type HandoverLine
} from '@bluecat/shared';
import {
  rounds,
  samples,
  startTime,
  labels,
  posts,
  actorFor
} from './fixtures';

const roleNames = { OUT: '交班人', IN: '接班人', SUPERVISOR: '管理签字' };
const phases = {
  PREPARING: '待交出',
  RECEIVING: '待接齐',
  SIGNING: '管理待签',
  DONE: '已交妥'
};
const actions = {
  REPORT: '登记故障',
  REWORK_REPAIR: '检测未通过并返修',
  RETURN_REPAIR: '核对返件',
  CLOSE_REPAIR: '验收入库',
  RESTORE: '复机并登记旧件',
  DISPATCH_REPAIR: '登记送修',
  ADD: '登记未结',
  SEND: '本人交出',
  DISPUTE: '提出异议',
  ACCEPT: '本人接收',
  RESEND: '补充重发',
  SIGN: '管理签字',
  COMPLETE: '办理完成'
};
const recordGroups = shallowRef(
  Object.fromEntries(rounds.map((s) => [s.value, samples(s)]))
);
const round = shallowRef(rounds[0]);
const post = ref<HandoverPost>('FLOOR');
const role = ref<HandoverActor['role']>('OUT');
const group = computed(() => recordGroups.value[round.value.value]);
const record = computed(() => group.value[post.value]);
const sheet = computed(() => record.value.sheet);
const actor = computed(() => actorFor(sheet.value, role.value));
const stage = computed(() => sheetStatus(sheet.value));
const reviews = computed(() => pendingSignChecks(sheet.value));
const needsRestore = computed(() =>
  sheet.value.lines.some((l) => l.kind === 'SWAP')
);
const unsigned = computed(() =>
  sheet.value.lines.filter(
    (l) => l.kind !== 'NOTICE' && l.status !== 'ACCEPTED'
  )
);
const progress = computed(
  () =>
    posts.filter((p) =>
      ['DONE', 'SIGNING'].includes(sheetStatus(group.value[p].sheet))
    ).length
);
const signed = computed(
  () => posts.filter((p) => sheetStatus(group.value[p].sheet) === 'DONE').length
);
function needsFollowUp(row: HandoverLine) {
  if (row.kind === 'CASH')
    return (
      row.receivedCents !== undefined && row.receivedCents !== row.outgoingCents
    );
  return (
    ['ITEM', 'SWAP', 'ACTION', 'PORTION'].includes(row.kind) &&
    row.completedAt === undefined
  );
}
const followUps = computed(() => sheet.value.lines.filter(needsFollowUp));
const outstanding = computed(() =>
  posts.map((p) => {
    const s = group.value[p].sheet;
    return {
      post: p,
      phase: phases[sheetStatus(s)],
      lines: s.lines.filter(needsFollowUp)
    };
  })
);
const portions = computed(() =>
  group.value.BAR.sheet.lines.filter((row) => row.kind === 'PORTION')
);
const lost = ref(false);
const unknown = ref('');
const feedback = ref('');
const error = ref('');
const entry = ref('');
const reason = ref('');
const amountText = ref('');
const title = ref('');
const minutes = ref('30');
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});
const time = (ts: number) => clock.format(ts);
const mode = ref<
  'DISPUTE' | 'RESEND' | 'COMPLETE' | 'ADD' | 'RESTORE' | 'DISPATCH_REPAIR'
>();
const rows = computed(() => [...record.value.receipts].reverse());
const money = (n: number) => (n / 100).toFixed(2);
let sequence = 0;
function showEditor(id: string, edit: typeof mode.value) {
  entry.value = id;
  mode.value = edit;
  reason.value = '';
  title.value = '';
  minutes.value = '30';
  feedback.value = '';
  error.value = '';
}
function choose(
  next = post.value,
  nextRole = role.value,
  roundId = round.value.value
) {
  if (unknown.value) return;
  showEditor('', undefined);
  round.value = rounds.find((s) => s.value === roundId)!;
  post.value = next;
  role.value = nextRole;
  amountText.value = '';
  lost.value = false;
}
function pickPost(next: HandoverPost, roundId = round.value.value) {
  const status = sheetStatus(recordGroups.value[roundId][next].sheet);
  choose(
    next,
    status === 'PREPARING' ? 'OUT' : status === 'SIGNING' ? 'SUPERVISOR' : 'IN',
    roundId
  );
}
function amount() {
  const text = amountText.value.trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) return undefined;
  return Math.round(Number(text) * 100);
}
function commit(op: HandoverOperation) {
  if (unknown.value) return;
  const key = round.value.value;
  const operationId = post.value + '-' + String(++sequence).padStart(2, '0');
  const now = startTime(round.value) + sequence * 1000;
  try {
    const revised = recordHandover(
      record.value,
      actor.value,
      operationId,
      op,
      now
    );
    const updated = { ...group.value, [post.value]: revised };
    const next = { ...recordGroups.value, [key]: updated };
    showEditor('', undefined);
    if (op.type !== 'ADD') amountText.value = '';
    if (lost.value) {
      // Keep showing the last confirmed snapshot until the same operation is looked up.
      pending.value = next;
      unknown.value = operationId;
      lost.value = false;
      return;
    }
    recordGroups.value = next;
    feedback.value = actions[op.type] + '成功 · 回执 ' + operationId;
  } catch (e) {
    error.value = (e as Error).message;
    feedback.value = '';
  }
}
const pending = shallowRef<typeof recordGroups.value>();
function lookup() {
  const data = pending.value;
  if (!data) return;
  const receipt = handoverReceipt(
    data[round.value.value][post.value],
    actor.value,
    unknown.value
  );
  if (!receipt) return;
  recordGroups.value = data;
  pending.value = undefined;
  unknown.value = '';
  feedback.value = '查到有效回执 ' + receipt.operationId + '，无需重复办理。';
}
function submitEdit(line: HandoverLine) {
  const target = { lineId: line.id, version: line.version };
  if (mode.value === 'DISPUTE')
    commit({ ...target, type: 'DISPUTE', reason: reason.value });
  if (mode.value === 'RESEND')
    commit({ ...target, type: 'RESEND', correction: reason.value });
  if (mode.value === 'RESTORE')
    commit({
      ...target,
      type: 'RESTORE',
      proof: reason.value,
      tag: title.value
    });
  if (mode.value === 'DISPATCH_REPAIR')
    commit({
      ...target,
      type: 'DISPATCH_REPAIR',
      proof: reason.value,
      destination: title.value
    });
  if (mode.value === 'COMPLETE')
    commit({ ...target, type: 'COMPLETE', proof: reason.value });
}
function add() {
  if (!/^\d{1,3}$/.test(minutes.value) || Number(minutes.value) < 1) {
    error.value = '请填写 1 至 999 分钟';
    return;
  }
  commit({
    type: 'ADD',
    version: sheet.value.version,
    title: title.value,
    next: reason.value,
    dueAt: startTime(round.value) + Number(minutes.value) * 60000
  });
}
function receiveLabel(row: HandoverLine) {
  if (row.kind === 'CASH') return '确认实收';
  if (row.kind === 'PORTION') return '确认实取';
  if (row.kind === 'ITEM') return '确认接物';
  if (row.kind === 'EMPTY') return '确认无遗留';
  return '接手跟进';
}
function openActions(row: HandoverLine) {
  return (
    row.status === 'ACCEPTED' &&
    !row.completedAt &&
    ['PORTION', 'ACTION'].includes(row.kind)
  );
}
</script>

<template>
  <n-config-provider :theme-overrides="blueCatTheme">
    <header>
      <div class="frame top">
        <div class="brand">
          <span class="mark">蓝</span> 蓝猫电竞
          <span class="divider"></span> 交接班
        </div>
        <span class="safety">离线演练 · 保留原表</span>
      </div>
    </header>
    <main class="frame">
      <div class="heading">
        <div>
          <h1>蓝猫演练店 · 当班交接</h1>
          <p>
            {{ round.date }}　{{ round.out }} → {{ round.incoming }}　{{
              round.time
            }}
            接班
          </p>
        </div>
        <div class="store">
          <n-select
            aria-label="切换演练轮次"
            :disabled="!!unknown"
            :value="round.value"
            :options="rounds"
            @update:value="pickPost('FLOOR', $event)"
          />
        </div>
      </div>
      <div class="overview">
        <div class="post-list">
          <button
            v-for="p in posts"
            :key="p"
            :aria-pressed="post === p"
            :disabled="!!unknown"
            @click="pickPost(p)"
          >
            {{ labels[p]
            }}<small>{{ phases[sheetStatus(group[p].sheet)] }}</small>
          </button>
        </div>
        <div class="totals">
          <span
            >员工接齐 <strong>{{ progress }}/3</strong></span
          ><span
            >整岗交妥 <strong>{{ signed }}/3</strong></span
          >
        </div>
      </div>
      <div class="columns">
        <section class="panel">
          <div class="line">
            <h2>{{ labels[post] }}交接单</h2>
            <span class="tag" :class="{ done: stage === 'DONE' }">{{
              phases[stage]
            }}</span>
          </div>
          <p class="actors">{{ sheet.outgoing }}　→　{{ sheet.incoming }}</p>
          <div class="switch" aria-label="模拟操作身份">
            <button
              v-for="(name, r) in roleNames"
              :key="r"
              :aria-pressed="role === r"
              :disabled="!!unknown"
              @click="choose(post, r)"
            >
              {{ name }}
            </button>
          </div>
          <div v-if="unknown" class="warn" role="alert">
            模拟回执中断 · {{ unknown }}
            <p>结果待查，以下是上次确认状态。不要重复交物。</p>
            <n-button type="primary" @click="lookup">查询原回执</n-button>
          </div>
          <div v-else class="hint" role="status">
            <template v-if="stage === 'DONE'"
              >交接手续已齐。{{
                followUps.length
                  ? '仍有 ' + followUps.length + ' 项原业务待跟进。'
                  : '本单暂无待跟进事项。'
              }}</template
            >
            <template v-else-if="stage === 'SIGNING' && reviews.length"
              >员工已接齐。请接班人先为「{{
                reviews[0].title
              }}」登记办结依据，再由管理人签字。</template
            >
            <template v-else-if="stage === 'SIGNING'"
              >员工已接齐。请切换到管理签字，由独立管理人核对。</template
            >
            <template v-else-if="needsRestore"
              >交班人先确认 A08 复机。旧件将单独列入交接单。</template
            >
            <template v-else-if="stage === 'PREPARING'"
              >交班人核实清单并发出，再切换到接班人确认。</template
            >
            <template
              v-else-if="sheet.lines.some((l) => l.status === 'DISPUTED')"
              >有异议未解决。交班人仅需补充退回行，原期限保留。</template
            >
            <template v-else
              >还需接收
              {{ unsigned.length }}
              项。接班人逐项确认，知会不计入待接。</template
            >
          </div>
          <div v-if="feedback" role="status" class="ok">{{ feedback }}</div>
          <div v-if="error" role="alert" class="bad">{{ error }}</div>
          <article v-for="row in sheet.lines" :key="row.id">
            <div class="line">
              <h3>{{ row.title }}</h3>
              <span
                class="flag"
                :class="{
                  done: row.status === 'ACCEPTED',
                  bad: row.status === 'DISPUTED'
                }"
                >{{
                  row.kind === 'NOTICE'
                    ? '知会'
                    : row.repair
                      ? '已送修'
                      : row.completedAt
                        ? '已办结'
                        : {
                            DRAFT: '未发',
                            SENT: '待接',
                            DISPUTED: '已退回',
                            ACCEPTED: '已接'
                          }[row.status]
                }}</span
              >
            </div>
            <p>
              {{
                row.completedAt ? '已登记办理结果，依据见本岗回执。' : row.next
              }}
            </p>
            <p
              v-if="
                row.kind === 'ITEM' && row.status === 'ACCEPTED' && !row.repair
              "
              class="warn"
            >
              旧件待送修。接班人登记去向和凭据后仍需跟进维修结果。
            </p>
            <p
              class="meta"
              v-if="!row.completedAt && !['NOTICE', 'EMPTY'].includes(row.kind)"
            >
              {{ row.holder ? '保管' : '跟进' }}　{{
                row.holder || row.owner
              }}　 ·　原期限 {{ time(row.dueAt).slice(0, 5) }}
            </p>
            <p v-if="row.reason" class="bad">异议　{{ row.reason }}</p>
            <template v-if="row.kind === 'CASH'">
              <label
                v-if="
                  !unknown &&
                  ((role === 'IN' && row.status === 'SENT') ||
                    (role === 'OUT' && row.status === 'DRAFT'))
                "
                >本人实点金额（元）
                <n-input
                  v-model:value="amountText"
                  :input-props="{ inputmode: 'decimal' }"
                  placeholder="独立填写，精确到分"
              /></label>
              <div
                v-if="
                  row.receivedCents !== undefined &&
                  row.outgoingCents !== undefined
                "
                :class="row.receivedCents === row.outgoingCents ? 'ok' : 'warn'"
              >
                交出 ¥{{ money(row.outgoingCents) }}　实收 ¥{{
                  money(row.receivedCents)
                }}　差额 ¥{{ money(row.receivedCents - row.outgoingCents) }}
                <p v-if="row.receivedCents !== row.outgoingCents">
                  差额待复核，保管已转移。未扣款、未记账。
                </p>
              </div>
            </template>
            <template v-if="!unknown && row.kind !== 'NOTICE'">
              <div
                v-if="entry === row.id && mode && mode !== 'ADD'"
                class="editor"
              >
                <label v-if="mode === 'RESTORE' || mode === 'DISPATCH_REPAIR'">
                  {{ mode === 'RESTORE' ? '旧件标签' : '送修接收方' }}
                  <n-input
                    v-model:value="title"
                    maxlength="40"
                    :placeholder="
                      mode === 'RESTORE' ? '如 M08' : '如 演练维修点'
                    "
                  />
                </label>
                <label
                  >{{
                    mode === 'DISPUTE'
                      ? '异议原因'
                      : mode === 'RESEND'
                        ? '补充核实后的下一步'
                        : mode === 'RESTORE'
                          ? '复机核实结果'
                          : mode === 'DISPATCH_REPAIR'
                            ? '送修凭据号'
                            : '办结依据'
                  }}<n-input
                    v-model:value="reason"
                    maxlength="200"
                    placeholder="仅填写虚构的演练内容"
                /></label>
                <div class="buttons">
                  <n-button type="primary" @click="submitEdit(row)"
                    >确认{{ actions[mode] }}</n-button
                  ><n-button @click="showEditor('', undefined)">取消</n-button>
                </div>
              </div>
              <n-button
                type="primary"
                v-else-if="row.kind === 'SWAP' && role === 'OUT'"
                @click="showEditor(row.id, 'RESTORE')"
                >登记复机与旧件</n-button
              >
              <n-button
                v-else-if="
                  row.kind === 'ITEM' &&
                  row.status === 'ACCEPTED' &&
                  !row.repair &&
                  role === 'IN'
                "
                @click="showEditor(row.id, 'DISPATCH_REPAIR')"
                >登记送修</n-button
              >
              <div
                v-else-if="row.status === 'SENT' && role === 'IN'"
                class="buttons"
              >
                <n-button
                  type="primary"
                  @click="
                    commit({
                      type: 'ACCEPT',
                      lineId: row.id,
                      version: row.version,
                      receivedCents: row.kind === 'CASH' ? amount() : undefined
                    })
                  "
                  >{{ receiveLabel(row) }}</n-button
                >
                <n-button @click="showEditor(row.id, 'DISPUTE')"
                  >提出异议</n-button
                >
              </div>
              <n-button
                v-else-if="row.status === 'DISPUTED' && role === 'OUT'"
                @click="showEditor(row.id, 'RESEND')"
                >补充重发</n-button
              >
              <n-button
                v-else-if="role === 'IN' && openActions(row)"
                @click="showEditor(row.id, 'COMPLETE')"
                >{{
                  row.kind === 'PORTION'
                    ? '登记送达'
                    : row.requiredBeforeSign
                      ? '登记复看结果'
                      : '登记办结'
                }}</n-button
              >
            </template>
          </article>
          <template v-if="!unknown && stage === 'PREPARING' && role === 'OUT'">
            <div v-if="mode === 'ADD'" class="editor">
              <label
                >未结事项<n-input v-model:value="title" placeholder="事项名称"
              /></label>
              <label
                >下一步<n-input
                  v-model:value="reason"
                  placeholder="需要接班人做什么"
              /></label>
              <label
                >接班后限时（分钟）<n-input v-model:value="minutes"
              /></label>
              <div class="buttons">
                <n-button @click="add" type="primary">加入清单</n-button
                ><n-button @click="showEditor('', undefined)">取消</n-button>
              </div>
            </div>
            <div v-else class="buttons">
              <n-button
                type="primary"
                :disabled="needsRestore || !!mode"
                @click="
                  commit({
                    type: 'SEND',
                    version: sheet.version,
                    outgoingCents: post === 'CASHIER' ? amount() : undefined
                  })
                "
                >本人确认并交出</n-button
              ><n-button @click="showEditor('', 'ADD')">增加未结</n-button>
            </div>
          </template>
          <n-button
            v-if="!unknown && role === 'SUPERVISOR' && stage === 'SIGNING'"
            :disabled="!!reviews.length"
            type="primary"
            @click="commit({ type: 'SIGN', version: sheet.version })"
            >核对后独立签字</n-button
          >
        </section>
        <aside>
          <section v-if="role === 'SUPERVISOR'" class="panel">
            <h2>本轮三岗未结</h2>
            <p class="meta">演练汇总 · 交接签字后仍列出待跟进的原业务。</p>
            <div
              v-for="item in outstanding"
              :key="item.post"
              class="pending-post"
            >
              <b
                >{{ labels[item.post] }} · {{ item.phase }} ·
                {{ item.lines.length }} 项</b
              >
              <p v-for="task in item.lines" :key="task.id">
                {{ task.title }} · {{ task.holder || task.owner
                }}<span v-if="task.repair"> · 已送修</span
                ><span v-if="task.kind === 'CASH'"> · 差额待核</span>
              </p>
            </div>
          </section>
          <section v-if="post === 'FLOOR' && portions.length" class="panel">
            <h2>吧台余单同步</h2>
            <div v-for="portion in portions" :key="portion.id">
              <strong class="order">{{ portion.title }}</strong>
              <p>
                {{
                  portion.completedAt
                    ? '已登记送达'
                    : '当前持有人　' + portion.holder
                }}
              </p>
            </div>
            <p class="meta">与吧员共用同一份订单，外场查看不会转移保管。</p>
          </section>
          <section class="panel">
            <h2>本岗回执</h2>
            <p>当前模拟身份　{{ actor.personId }}</p>
            <p v-if="!rows.length" class="meta">还没有受理记录。</p>
            <div v-for="r in rows" :key="r.operationId" class="receipt">
              <b
                >{{ actions[r.operation.type] }}
                <small v-if="'lineId' in r.operation">{{
                  r.operation.lineId
                }}</small></b
              >
              <p>{{ r.personId }} · {{ time(r.acceptedAt) }}</p>
              <small>{{ r.operationId }}　版本 {{ r.version }}</small>
              <p v-if="r.operation.type === 'RESEND'">
                {{ r.operation.correction }}
              </p>
              <p v-if="r.operation.type === 'RESTORE'">
                {{ r.operation.tag }} · {{ r.operation.proof }}
              </p>
              <p v-if="r.operation.type === 'DISPATCH_REPAIR'">
                {{ r.operation.destination }} · {{ r.operation.proof }}
              </p>
              <p v-if="r.operation.type === 'COMPLETE'">
                {{ r.operation.proof }}
              </p>
              <p v-if="r.operation.type === 'DISPUTE'">
                {{ r.operation.reason }}
              </p>
            </div>
          </section>
          <section class="panel">
            <h2>验收工具</h2>
            <n-checkbox v-model:checked="lost" :disabled="!!unknown"
              >模拟下一次回执中断</n-checkbox
            >
            <p class="meta">
              提交后先查原回执，验证同一事项不会接两次。交班和接班使用模拟身份，时刻为北京时间样例。
            </p>
            <p class="meta">
              仅用虚构数据，正式工作沿用原表。切换轮次、身份或岗位将清空未提交的输入，刷新后重置全部演练。
            </p>
          </section>
        </aside>
      </div>
    </main>
  </n-config-provider>
</template>

<style scoped>
.frame {
  width: min(1060px, calc(100% - 2 * var(--bc-page-inline)));
  margin: auto;
  color: var(--bc-text);
  font-size: 15px;
  line-height: 1.6;
}
header {
  background: white;
  border-bottom: 1px solid var(--bc-border);
}
.top,
.heading,
.line,
.overview,
.totals,
.brand,
.buttons,
.post-list,
.switch {
  display: flex;
  align-items: center;
  gap: 12px;
}
.top,
.heading,
.line,
.overview {
  justify-content: space-between;
}
.top {
  min-height: 64px;
  flex-wrap: wrap;
  padding: 10px 0;
}
.brand {
  font-weight: 650;
  gap: 10px;
  font-size: 16px;
}
.mark {
  border-radius: 10px;
  background: var(--bc-primary);
  color: white;
  width: 32px;
  line-height: 32px;
  text-align: center;
}
.divider {
  width: 1px;
  height: 16px;
  background: #cbd5e1;
  margin: 0 4px;
}
.safety,
.tag,
.flag {
  color: #92400e;
  background: #fff7e5;
  border-radius: 7px;
  font-size: 13px;
  padding: 4px 9px;
  white-space: nowrap;
}
.heading {
  margin: 28px 0 20px;
  flex-wrap: wrap;
}
.store {
  width: 220px;
}
h1,
h2,
h3,
p {
  margin: 0;
  overflow-wrap: anywhere;
}
h1 {
  font-size: 24px;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 16px;
}
p {
  margin: 6px 0;
  color: #475569;
}
small,
.meta {
  color: #52647c;
  font-size: 13px;
}
.overview {
  margin-bottom: 18px;
  flex-wrap: wrap;
  gap: 18px;
}
button {
  cursor: pointer;
}
button:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 3px;
}
.post-list {
  flex: 1;
  gap: 8px;
}
.post-list button,
.switch button {
  border-radius: 10px;
  padding: 9px 14px;
  border: 1px solid var(--bc-border);
  color: #334155;
  background: white;
  font-weight: 600;
  min-height: 42px;
}
.post-list button[aria-pressed='true'] {
  background: #eff6ff;
  color: #1d4ed8;
  border-color: #2563eb;
}
.post-list small {
  margin-left: 10px;
  font-weight: 400;
}
.totals {
  gap: 20px;
  color: #475569;
  font-size: 14px;
}
.order {
  font-size: 15px;
  margin-left: 0;
}
strong {
  font-size: 20px;
  color: var(--bc-text);
  margin-left: 4px;
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.85fr) minmax(280px, 1fr);
  gap: 20px;
  align-items: start;
  padding-bottom: 36px;
}
.panel {
  padding: 22px;
  background: white;
  border: 1px solid var(--bc-border);
  border-radius: 16px;
  min-width: 0;
}
aside {
  min-width: 0;
  display: grid;
  gap: 16px;
}
.pending-post {
  margin-top: 12px;
  font-size: 14px;
}
aside h2 {
  margin-bottom: 12px;
}
.actors {
  font-size: 14px;
}
.switch {
  background: #f1f5f9;
  border-radius: 12px;
  padding: 4px;
  gap: 4px;
  margin: 16px 0 12px;
}
.switch button {
  flex: 1;
  padding: 6px;
  border: 0;
  background: transparent;
  font-size: 14px;
}
.switch button[aria-pressed='true'] {
  background: white;
  color: #1d4ed8;
  box-shadow: 0 1px 4px #17386321;
}
.hint,
.warn,
.ok {
  padding: 12px 14px;
  border-radius: 10px;
  font-size: 14px;
  background: #eff6ff;
  color: #1e40af;
  margin: 10px 0;
  overflow-wrap: anywhere;
}
.warn {
  background: #fffbeb;
  color: #92400e;
}
.ok,
.done {
  background: #ecfdf5;
  color: #056443;
}
.bad {
  background: #fff1f2;
  color: #b91c1c;
  padding: 8px;
  border-radius: 8px;
}
article,
.receipt {
  padding: 18px 0;
  border-bottom: 1px solid var(--bc-border);
}
article:last-child,
.receipt:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.receipt {
  padding: 13px 0 13px 16px;
  position: relative;
  font-size: 14px;
}
.receipt:before {
  content: '';
  position: absolute;
  left: 0;
  top: 20px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2563eb;
}
.receipt p {
  margin: 2px 0;
}
.buttons {
  margin-top: 14px;
  flex-wrap: wrap;
  gap: 8px;
}
label {
  font-size: 14px;
  font-weight: 500;
  display: block;
  margin: 8px 0;
}
.editor {
  background: #f8fafc;
  padding: 12px;
  border-radius: 10px;
}
@media (max-width: 820px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .panel {
    padding: 16px;
  }
  .overview {
    display: grid;
    grid-template-columns: 100%;
  }
  .totals {
    justify-content: space-between;
  }
  .post-list button {
    padding: 8px;
    flex: 1;
  }
  .post-list small {
    display: block;
    margin: 0;
  }
  .top {
    gap: 6px;
  }
  .heading {
    margin: 18px 0 12px;
  }
  .store {
    width: 100%;
  }
  .brand {
    font-size: 14px;
    gap: 6px;
  }
  .safety {
    font-size: 12px;
  }
  .line {
    align-items: flex-start;
  }
  .switch button {
    padding: 4px;
    font-size: 13px;
  }
  .buttons {
    gap: 6px;
  }
  .panel {
    padding: 14px;
  }
}
</style>
