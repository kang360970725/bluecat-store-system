<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Regional from './Regional.vue';
import Governance from './Governance.vue';
import Office from './Office.vue';
import Register from './Register.vue';
import Recovery from './Recovery.vue';
import Inspections from './Inspections.vue';
import { NButton } from 'naive-ui';
import { comparing, basePath, phases, posts, type Post } from './floor-client';
type Issue = {
  id: string;
  title: string;
  reason: string;
  owner: string;
  holder?: string;
  urgent: boolean;
  overdue: boolean;
  next: string;
  stage: string;
  dueAt: number;
  target?: string;
  coordination?: { manager: string; measure: string; dueAt: number };
};
type Card = {
  post: Post;
  shift: number;
  phase: keyof typeof phases;
  unsigned: boolean;
  checks: number;
  outgoing: string;
  incoming: string;
  missing: number;
  waiting: number;
  disputed: number;
  unfinished: number;
  reminder: string;
  exceptions: Issue[];
  warnings: string[];
};
defineEmits<{
  take: [post: Post, shift: number, role: 'OUT' | 'IN'];
  back: [];
  open: [post: Post, shift: number, id?: string];
}>();
const desks = {
  governance: '分店授权与审计',
  admin: '审批配置',
  finance: '财务处理单',
  audit: '督导审批与归档',
  manager: '到期处置'
};
const desk = ref<keyof typeof desks>();
const inspect = ref(false),
  mode = ref<
    'audit' | 'recovery' | 'regional' | 'ledger' | 'vault' | 'policy' | 'gaps'
  >();
const registers = {
  gaps: '钱物差异',
  vault: '巡检证据',
  policy: '提醒与留存设置',
  ledger: '督导复核台账'
};
const data = ref<{
  cards: Card[];
  now: number;
  delivery: {
    portion: string;
    at: string;
    by: string;
    label: string;
    detail: string;
    target: string;
    holder?: string;
  }[];
}>();
const busy = ref(false),
  error = ref(''),
  filter = ref<'ALL' | 'RISK' | 'REVIEW'>('ALL');
const issues = computed(() =>
  (data.value?.cards ?? [])
    .flatMap((c) =>
      c.exceptions.map((l) => ({ ...l, post: c.post, shift: c.shift }))
    )
    .sort(
      (a, b) =>
        Number(b.urgent) - Number(a.urgent) ||
        Number(b.overdue) - Number(a.overdue) ||
        a.dueAt - b.dueAt
    )
);
const visible = computed(() =>
  issues.value.filter(
    (l) =>
      filter.value === 'ALL' ||
      (filter.value === 'RISK'
        ? l.urgent || l.overdue || l.reason === '已退回'
        : l.coordination)
  )
);
const stamp = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai'
});
async function refresh() {
  busy.value = true;
  error.value = '';
  data.value = undefined;
  try {
    const response = await fetch(basePath + '/manager', {
      headers: {
        'X-Bluecat-Uat': 'floor-v1',
        'X-Uat-Operator':
          document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
            ?.content ?? ''
      },
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    data.value = result;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取失败，请刷新核对';
  } finally {
    busy.value = false;
  }
}
onMounted(refresh);
</script>
<template>
  <div class="row top">
    <div>
      <h1>店长当班监管</h1>
      <p>
        {{ comparing ? '虚构对照店' : '蓝猫演练店' }} ·
        {{
          desk
            ? {
                governance: '本机验收管理员',
                admin: '本机验收管理员',
                finance: '验收财务',
                audit: '区域督导',
                manager: '值班经理'
              }[desk]
            : mode === 'audit' || mode === 'ledger' || mode === 'regional'
              ? '区域督导'
              : '值班经理'
        }}
        <span v-if="data">　更新于 {{ stamp.format(data.now) }}</span>
      </p>
    </div>
    <div class="row">
      <n-button
        @click="
          desk = undefined;
          mode = undefined;
          inspect = !inspect;
        "
        >{{ inspect ? '当班概览' : '巡场与整改' }}</n-button
      >
      <n-button
        @click="
          desk = undefined;
          inspect = false;
          mode = 'recovery';
        "
        >管理接管</n-button
      >
      <n-button
        @click="
          desk = undefined;
          inspect = false;
          mode = 'audit';
        "
        >督导复核</n-button
      >
      <n-button
        v-for="(name, k) in registers"
        :key="k"
        :type="k === mode ? 'primary' : 'default'"
        @click="
          desk = undefined;
          inspect = false;
          mode = k;
        "
        >{{ name }}</n-button
      >
      <n-button
        v-if="!comparing"
        :type="mode === 'regional' ? 'primary' : 'default'"
        @click="
          desk = undefined;
          inspect = false;
          mode = 'regional';
        "
        >跨店监管与报表</n-button
      >
      <n-button
        v-for="(name, k) in desks"
        :key="'desk-' + k"
        :type="k === desk ? 'primary' : 'default'"
        @click="
          mode = undefined;
          inspect = false;
          desk = k;
        "
        >{{ name }}</n-button
      >
      <n-button
        v-if="mode || desk"
        @click="
          desk = undefined;
          mode = undefined;
          refresh();
        "
        >当班概览</n-button
      >
      <n-button @click="$emit('back')">返回交接</n-button
      ><n-button
        v-if="!inspect && !mode && !desk"
        type="primary"
        :loading="busy"
        @click="refresh"
        >刷新监管</n-button
      >
    </div>
  </div>
  <p v-if="error" role="alert" class="risk">{{ error }}</p>
  <Governance v-if="desk === 'governance'" /><Office
    v-else-if="desk"
    :key="desk"
    :mode="desk"
  />
  <Regional v-else-if="mode === 'regional'" />
  <Register
    v-else-if="mode && mode !== 'audit' && mode !== 'recovery'"
    :key="mode"
    :mode="mode"
    @review="mode = 'audit'"
    @open="(shift, id) => $emit('open', 'CASHIER', shift, id)"
  />
  <Recovery
    v-else-if="mode"
    :mode="mode"
    :key="mode"
    @take="(p, s, r) => $emit('take', p, s, r)"
  />
  <Inspections v-else-if="inspect" /><template v-else-if="data">
    <div class="cards">
      <section v-for="c in data.cards" :key="c.post">
        <div class="row">
          <h2>{{ posts[c.post] }} · 第 {{ c.shift + 1 }} 轮</h2>
          <strong>{{ phases[c.phase] }}</strong>
        </div>
        <p>{{ c.outgoing }} → {{ c.incoming }}</p>
        <dl>
          <div
            v-for="(n, label) in {
              待交: c.missing,
              待接: c.waiting,
              退回: c.disputed,
              已接未结: c.unfinished
            }"
            :key="label"
          >
            <dt>{{ label }}</dt>
            <dd :class="{ risk: label === '退回' && n }">{{ n }}</dd>
          </div>
        </dl>
        <p v-if="c.unsigned">管理未签 · 必核未清 {{ c.checks }} 项</p>
        <p v-for="message in c.warnings" :key="message" class="risk">
          {{ message }}
        </p>
        <div class="row bottom">
          <span>{{ c.reminder || '查看当前轮次' }}</span
          ><n-button size="small" @click="$emit('open', c.post, c.shift)"
            >查看{{ posts[c.post] }}</n-button
          >
        </div>
      </section>
    </div>
    <section v-if="data.delivery.length" style="margin-bottom: 16px">
      <details>
        <summary style="cursor: pointer">
          跨岗配送记录 · {{ data.delivery.length }} 条　最近
          {{ data.delivery[0]?.portion }} {{ data.delivery[0]?.label }}
        </summary>
        <p v-for="(e, i) in data.delivery" :key="i">
          {{ stamp.format(new Date(e.at)) }}　{{ e.portion }} ·
          {{ e.target }}　{{ e.by }} · {{ e.label }}　{{ e.detail }}　{{
            e.holder ? '当时保管 ' + e.holder : '已交付'
          }}
        </p>
      </details>
    </section>
    <section>
      <div class="row">
        <h2>现场跟进 · {{ visible.length }} 项</h2>
        <div class="row">
          <n-button
            v-for="(name, key) in {
              ALL: '全部',
              RISK: '紧急、逾期或退回',
              REVIEW: '管理待复查'
            }"
            :key="key"
            size="small"
            :type="filter === key ? 'primary' : 'default'"
            @click="filter = key"
            >{{ name }}</n-button
          >
        </div>
      </div>
      <p v-if="!visible.length">当前筛选下没有待跟进事项。</p>
      <article v-for="l in visible" :key="l.post + l.id">
        <div class="row">
          <b>{{ posts[l.post] }}　{{ l.title }}</b
          ><span
            :class="{ risk: l.urgent || l.overdue || l.reason === '已退回' }"
            >{{ l.reason }} {{ l.overdue ? ' · 已逾期' : '' }}</span
          >
        </div>
        <p>{{ l.target }} {{ l.next }}</p>
        <p v-if="l.coordination" class="review">
          {{ l.coordination.manager }} 协调 · {{ l.coordination.measure }}　回查
          {{ stamp.format(l.coordination.dueAt) }}
        </p>
        <div class="row">
          <p>
            跟进 {{ l.owner }}　<span v-if="l.holder"
              >保管 {{ l.holder }}　</span
            >原期限 {{ stamp.format(l.dueAt) }}
          </p>
          <n-button size="small" @click="$emit('open', l.post, l.shift, l.id)"
            >查看与协调</n-button
          >
        </div>
      </article>
    </section>
    <p class="foot">
      按三岗各自最新轮次汇总。时间提醒仅供本机演练。登记协调保留原责任、保管关系和期限。
    </p>
  </template>
</template>
<style scoped>
.row,
.cards {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
}
.top {
  margin: 26px 0 18px;
}
h1,
h2,
p,
dd {
  margin: 0;
}
h1 {
  font-size: 26px;
}
h2 {
  font-size: 18px;
}
p,
dt,
.bottom {
  color: #52647c;
  font-size: 14px;
}
p {
  margin: 6px 0;
}
.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
  margin-bottom: 18px;
}
section {
  background: white;
  border: 1px solid var(--bc-border);
  border-radius: 16px;
  padding: 20px;
  min-width: 0;
}
.cards section {
  display: flex;
  flex-direction: column;
}
dl {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr 1.45fr;
  margin: 10px 0;
  background: #f5f8fc;
  padding: 12px;
  border-radius: 10px;
  text-align: center;
}
dd {
  font-size: 22px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
strong,
.review {
  color: #2255b0;
}
.risk {
  color: #ac3617;
}
article {
  border-top: 1px solid var(--bc-border);
  margin-top: 16px;
  padding-top: 16px;
}
.bottom {
  margin-top: auto;
  padding-top: 10px;
}
.foot {
  margin: 16px 0 28px;
}
@media (max-width: 920px) {
  .cards {
    grid-template-columns: 1fr;
  }
  section {
    padding: 16px;
  }
}
</style>
