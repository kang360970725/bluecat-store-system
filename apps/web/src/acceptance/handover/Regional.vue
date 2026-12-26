<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton } from 'naive-ui';
import { basePath } from './floor-client';
import {
  regionalReport,
  regionalCsv,
  shanghaiTime,
  type StoreRows,
  type RegionalEntry
} from './audit-summary';
const stores = ref<StoreRows[]>([]),
  enabled = ref(false),
  busy = ref(false),
  error = ref(''),
  notice = ref('');
const from = ref(''),
  to = ref(''),
  kind = ref(''),
  store = ref(''),
  state = ref('');
const editing = ref(''),
  proof = ref(''),
  minutes = ref(60),
  escalate = ref(false),
  resolve = ref(false);
const invalid = computed(
  () => !!(from.value && to.value && from.value > to.value)
);
const reports = computed(() =>
  invalid.value
    ? []
    : stores.value
        .filter((s) => !store.value || s.store === store.value)
        .map((s) => regionalReport(s, from.value, to.value, kind.value))
);
const entries = computed(() =>
  reports.value
    .flatMap((s) => s.rows.map((r) => ({ ...r, name: s.name })))
    .filter((r) => {
      switch (state.value) {
        case '未结':
          return r.open;
        case '超期':
          return r.late;
        case '追踪中':
          return r.tracking;
        case '待销项':
          return r.tracking && !r.open;
        case '升级待响应':
          return r.escalated;
        case '异常回执':
          return [
            '异常回执',
            '调处待复核',
            '待补正回执',
            '待解除错单'
          ].includes(r.status);
        default:
          return true;
      }
    })
    .sort(
      (a, b) =>
        Number(b.late) - Number(a.late) || Number(b.open) - Number(a.open)
    )
);
async function download() {
  const before = store.value;
  await refresh();
  if (error.value || before !== store.value || !reports.value.length) {
    error.value = error.value || '授权范围已变化，请重新筛选';
    return;
  }
  const file = new Blob(
    [regionalCsv(reports.value, from.value, to.value, kind.value)],
    { type: 'text/csv;charset=utf-8' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download =
    '督导复核-' + (from.value || '全部') + '-' + (to.value || '至今') + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function api(body?: object) {
  const res = await fetch(basePath + '/regional', {
    method: body ? 'POST' : 'GET',
    headers: {
      'X-Bluecat-Uat': 'floor-v1',
      'X-Uat-Operator':
        document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
          ?.content ?? '',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.message);
  return result;
}
function begin(r: RegionalEntry, close = false, urgent = false) {
  escalate.value = urgent;
  editing.value = r.key;
  resolve.value = close;
  proof.value = '';
  minutes.value = 60;
  error.value = '';
  notice.value = '';
}
let prev = '',
  key = '';
async function refresh(row?: RegionalEntry | 'enable') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    if (row === 'enable') await api({ enable: true });
    else if (row) {
      const body = {
        key: row.key,
        grantVersion: row.grantVersion,
        operation: {
          version: row.version,
          type: resolve.value
            ? 'RESOLVE'
            : escalate.value
              ? 'ESCALATE'
              : 'FOLLOW',
          proof: proof.value,
          ...(resolve.value ? {} : { minutes: minutes.value })
        }
      };
      const json = JSON.stringify(body);
      if (prev !== json || !key) {
        prev = json;
        key = 'w-' + crypto.randomUUID();
      }
      await api({ ...body, operationId: key });
      key = '';
      notice.value = resolve.value ? '已核实销项' : '已写入原店督导台账';
    }
    const data = await api();
    stores.value = data.stores;
    enabled.value = data.enabled;
    editing.value = '';
    if (!stores.value.some((s) => s.store === store.value)) store.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请刷新重试';
    stores.value = [];
    editing.value = '';
  } finally {
    busy.value = false;
  }
}
onMounted(() => refresh());
</script>
<template>
  <section class="regional">
    <header>
      <h2>督导复核报表</h2>
      <div class="bar">
        <n-button :loading="busy" @click="refresh()">刷新报表</n-button>
        <n-button
          type="primary"
          :disabled="!reports.length || busy"
          @click="download"
          >导出报表 CSV</n-button
        >
      </div>
    </header>
    <p>
      按北京时间筛选期间有办理记录的事项。通过率按期间督导通过次数除以通过和退回总次数计算。未结、超期和追踪显示当前状态。
    </p>
    <div class="bar">
      <label>起日<input type="date" v-model="from" /></label
      ><label>止日<input type="date" v-model="to" /></label>
      <label
        >授权门店<select v-model="store">
          <option value="">全部门店</option>
          <option v-for="s in stores" :key="s.store" :value="s.store">
            {{ s.name }}
          </option>
        </select></label
      >
      <label
        >业务分类<select v-model="kind">
          <option value="">全部分类</option>
          <option
            v-for="k in ['巡检整改', '钱物差异', '管理接管', '证据归档']"
            :key="k"
          >
            {{ k }}
          </option>
        </select></label
      >
    </div>
    <p v-if="error || invalid" role="alert" class="warn">
      {{ error || '止日不能早于起日' }}
    </p>
    <div class="report" v-for="s in reports" :key="s.store">
      <b
        >{{ s.name
        }}<small
          >{{ s.access === 'VIEW' ? '只读 · ' : ''
          }}{{ s.rows.length }} 项</small
        ></b
      >
      <div
        v-for="(v, k) in {
          通过: s.accepted,
          退回: s.returned,
          通过率: s.rate,
          未结: s.open,
          超期: s.late,
          追踪中: s.tracked,
          待销项: s.waiting,
          升级: s.escalated
        }"
        :key="k"
      >
        <small>{{ k }}</small
        ><b :class="{ warn: k === '超期' && s.late }">{{ v }}</b>
      </div>
    </div>
    <p
      v-if="
        !enabled &&
        stores.some((s) => s.store === 'main' && s.access === 'REVIEW')
      "
    >
      <n-button size="small" :disabled="busy" @click="refresh('enable')"
        >启用虚构对照店</n-button
      >　仅为本组创建独立的三岗演练数据。
    </p>
    <p v-if="enabled">
      <a href="/comparison/" target="_blank" rel="noopener">打开虚构对照店 ↗</a
      >　{{
        stores.some((s) => s.store === 'comparison')
          ? '两店分别授权、分别办理。'
          : '请在对照店的「分店授权与审计」设置督导权限。'
      }}
    </p>
    <header>
      <h3>跨店异常监管 · {{ entries.length }} 项</h3>
      <select aria-label="仅筛选明细" v-model="state">
        <option value="">全部明细</option>
        <option
          v-for="s in [
            '未结',
            '超期',
            '异常回执',
            '追踪中',
            '待销项',
            '升级待响应'
          ]"
          :key="s"
        >
          {{ s }}
        </option>
      </select>
    </header>
    <p>明细筛选不影响报表导出。超期优先，原店结单后仍需督导核实销项。</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="!stores.length && !error && !busy">
      暂无授权门店，请联系本店管理员。
    </p>
    <p v-else-if="!entries.length && !error && !busy">当前范围暂无匹配记录。</p>

    <article v-for="r in entries" :key="r.key">
      <header>
        <b>{{ r.name }}　{{ r.kind }} · {{ r.title }}</b
        ><strong :class="{ warn: r.late }"
          >{{ r.late ? '超期 · ' : '' }}{{ r.status }}</strong
        >
      </header>
      <p>
        {{ r.owner }}　{{ r.open ? '未结' : '已结' }}　<span
          v-if="r.open && r.due"
          >办理期限 {{ shanghaiTime(r.due) }}</span
        >　<span v-if="r.dueReview"
          >{{ r.open ? '追踪中' : '待销项' }} · 回查
          {{ shanghaiTime(r.dueReview) }}</span
        >
      </p>
      <details>
        <summary>历次办理与追踪</summary>
        <p
          v-for="(e, i) in [...r.trail, ...r.follow].sort(
            (a, b) => b.at - a.at
          )"
          :key="i"
        >
          {{ shanghaiTime(e.at) }} · {{ e.by }} · {{ e.label }}
        </p>
      </details>
      <p v-if="r.escalated" class="warn">
        升级待响应 · 请由本店管理员在「分店授权与审计」登记处置要求。
      </p>
      <form v-else-if="editing === r.key" @submit.prevent="refresh(r)">
        <label
          >{{ resolve ? '销项结论' : escalate ? '升级原因' : '跟进依据'
          }}<input v-model.trim="proof" required maxlength="200"
        /></label>
        <label v-if="!resolve"
          >{{ escalate ? '响应期限' : '回查间隔' }}（分钟）<input
            type="number"
            v-model.number="minutes"
            min="1"
            max="1440"
            required
        /></label>
        <div class="bar">
          <n-button type="primary" attr-type="submit" :disabled="busy"
            >确认{{ resolve ? '销项' : escalate ? '升级' : '追踪' }}</n-button
          ><n-button @click="editing = ''">取消</n-button>
        </div>
      </form>
      <div
        v-else-if="(r.open || r.tracking) && r.access !== 'VIEW'"
        class="bar"
      >
        <n-button type="primary" :disabled="busy" @click="begin(r)">{{
          r.tracking ? '追加跟进' : '发起追踪'
        }}</n-button>
        <n-button
          v-if="r.governed"
          :disabled="busy"
          @click="begin(r, false, true)"
          >升级至管理员</n-button
        >
        <n-button
          v-if="!r.open && r.tracking"
          :disabled="busy"
          @click="begin(r, true)"
          >核实销项</n-button
        >
      </div>
    </article>
  </section>
</template>
<style scoped>
.regional {
  background: white;
  border: 1px solid #dce4ef;
  padding: 18px;
  border-radius: 12px;
  overflow-wrap: anywhere;
}
h2,
h3 {
  margin: 0;
  font-size: 18px;
}
.bar,
header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
header {
  justify-content: space-between;
}
p,
small {
  color: #52657c;
}
small {
  display: block;
  font-size: 13px;
}
a,
summary,
strong,
[role='status'] {
  color: #1a56a6;
}
summary {
  cursor: pointer;
}
article,
details,
form,
.report {
  margin: 14px 0;
}
article {
  border-top: 1px solid #dce4ef;
  padding-top: 16px;
}
.report {
  display: grid;
  grid-template-columns: 1.5fr repeat(8, 1fr);
  background: #f1f6fc;
  border-radius: 10px;
  gap: 12px;
  padding: 14px;
  font-size: 17px;
}
label {
  display: grid;
  min-width: 0;
  gap: 4px;
}
input,
select {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  width: 100%;
  color: inherit;
  border: 1px solid #c0cede;
  padding: 7px;
  border-radius: 6px;
  background: white;
  font: inherit;
}
header select {
  width: auto;
}
form {
  display: grid;
  gap: 10px;
}
.warn {
  color: #ab361d;
}
@media (max-width: 850px) {
  .report {
    grid-template-columns: repeat(4, 1fr);
  }
}
@media (max-width: 520px) {
  .report {
    grid-template-columns: repeat(2, 1fr);
  }
  .bar label {
    width: 100%;
  }
}
</style>
