<template>
  <div class="seat-panel">
    <div v-if="busy" class="surface">正在统计机位使用与餐饮记录…</div>
    <div v-else-if="error" class="surface">
      {{ error }} <button @click="load">重试</button>
    </div>
    <template v-else-if="report">
      <div class="overview">
        <div>
          <h2>机位画像与建议</h2>
          <small
            >{{ start }} 至 {{ end }} · 上机 {{ report.usageDays }}/{{
              report.days
            }}
            天 · 销售 {{ report.salesDays }}/{{ report.days }} 天 · 餐饮明细匹配
            {{ report.matchedLines }} / {{ report.diningLines }}</small
          >
        </div>
        <button
          :aria-pressed="only"
          @click="
            only = !only;
            area = '';
            query = '';
          "
        >
          {{ only ? '查看全部机位' : '只看建议' }} · {{ priority }} 台
        </button>
      </div>
      <div v-for="note in report.notes" :key="note" class="warn">
        {{ note }}
      </div>
      <div class="layout">
        <section class="surface">
          <div class="controls">
            <input
              v-model="query"
              type="search"
              placeholder="搜索机号"
              aria-label="搜索机号"
            />
            <select v-model="area" aria-label="区域">
              <option value="">全部区域</option>
              <option v-for="name in areas" :key="name">{{ name }}</option>
            </select>
            <select v-model="order" aria-label="排序">
              <option value="advice">建议优先</option>
              <option value="low">上座率最低</option>
              <option value="high">上座率最高</option>
              <option value="regular">常用会员最多</option>
            </select>
          </div>
          <div class="columns">
            <span>机位 · {{ rows.length }}</span
            ><span>上座率</span><span>常用会员</span>
          </div>
          <div class="list">
            <button
              v-for="r in rows"
              :key="r.machine"
              class="machine"
              :aria-pressed="selected?.machine === r.machine"
              @click="focus = r.machine"
            >
              <span
                ><b>{{ r.machine }}</b> <em v-if="r.advice.length">建议</em
                ><small>{{ r.area }}</small></span
              >
              <span
                >{{ pct(r.rate)
                }}<i><u :style="{ width: Math.min(100, r.rate) + '%' }" /></i
              ></span>
              <span>{{ r.regular }} 人</span>
            </button>
            <div v-if="!rows.length">
              暂无符合条件的机位
              <button
                @click="
                  only = false;
                  query = '';
                  area = '';
                "
              >
                清除筛选
              </button>
            </div>
          </div>
        </section>
        <article class="surface" v-if="selected">
          <h2>
            {{ selected.machine }} 号机
            <small
              >{{ selected.area }}
              {{ selected.configured ? '' : '· 未同步配置' }}</small
            >
          </h2>
          <div class="metrics">
            <div>
              上座率<b>{{ pct(selected.rate) }}</b
              ><small>同区中位 {{ pct(selected.peerRate) }}</small>
            </div>
            <div>
              占用小时<b>{{ selected.hours.toFixed(1) }}</b
              ><small>有效金额 ¥{{ selected.fee.toFixed(2) }}</small>
            </div>
            <div>
              上机次数<b>{{ selected.sessions }}</b
              ><small>不足 15 分钟 {{ selected.short }} 次</small>
            </div>
            <div>
              平均每次<b>{{
                selected.sessions
                  ? (selected.minutes / selected.sessions / 60).toFixed(1) +
                    ' h'
                  : '—'
              }}</b
              ><small>按上机开始日</small>
            </div>
          </div>
          <div v-for="a in selected.advice" :key="a.title" class="action">
            <strong>{{ a.title }}</strong>
            <p>{{ a.evidence }}</p>
            {{ a.action }}
          </div>
          <div v-if="!selected.advice.length" class="quiet">
            {{
              selected.peerRate === null
                ? '同区可比机位不足 3 台、数据不完整或机位未同步，暂不做判断。'
                : '本期未触发排查建议。'
            }}
          </div>
          <h3>
            会员使用习惯
            <small>可识别会员上机 {{ selected.memberSessions }} 次</small>
          </h3>
          <div class="metrics">
            <div v-for="m in memberStats" :key="m.label">
              {{ m.label }}<b>{{ m.n }}</b
              ><small>{{ m.note }}</small>
            </div>
          </div>
          <h3>
            开始上机时段 <small>{{ peak }}</small>
          </h3>
          <div class="bars">
            <div
              v-for="(n, h) in selected.starts"
              :key="h"
              :title="h + ' 时 · ' + n + ' 次'"
            >
              <span>{{ n || '' }}</span
              ><i
                :class="{ highest: n === max }"
                :style="{ height: (60 * n) / max + 'px' }"
              /><small>{{ h % 3 === 0 ? h + '时' : '' }}</small>
            </div>
          </div>
          <h3>
            餐饮习惯
            <small
              >餐食 {{ selected.food }} 条 · 饮品 {{ selected.drink }} 条</small
            >
          </h3>
          <p>
            会员上机匹配餐饮 {{ selected.diningSessions }} 次（{{
              pct(selected.diningRate)
            }}） · 首次付款耗时中位数
            {{
              selected.firstMinutes === null
                ? '—'
                : selected.firstMinutes + ' 分钟'
            }}
          </p>
          <div class="products">
            <span v-for="p in selected.products" :key="p.name"
              >{{ p.name }} × {{ p.lines }}</span
            >
          </div>
        </article>
      </div>
      <details>
        <summary>查看统计口径和建议条件</summary>
        <p>
          上座率、占用时长及有效金额沿用上机分析。上机次数统计期间内开始的已结束记录，剔除工作人员。会员按本店账号去重，偏好指常用会员在本店至少一半的上机记录来自该机位。常用和偏好受查询天数影响。餐饮只统计期间内上机且期间内付款的已匹配明细，可能包含免费商品。
        </p>
        <p>
          至少 7 个有记录的完整历史日、同区至少 3
          台其他已配置机位才比较。上座率低于同区中位至少 10 个百分点且相对低至少
          25% 时提示排查。短时上机占比至少 20% 且比中位高 10
          个百分点时提示。上座率达到同区中位且餐饮匹配占比低 10
          个百分点时提示。后两项分别要求本机与各对照机位至少 20
          次上机或会员上机。建议供现场核查，未扣除停机或维修时间。
        </p>
      </details>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SeatInsights } from '@bluecat/shared';
import { getSeatInsights } from '@/api/v2-operations';
const props = defineProps<{
  storeId: string;
  start: string;
  end: string;
  initial: string;
}>();
const report = ref<SeatInsights>(),
  busy = ref(false),
  error = ref(''),
  focus = ref(''),
  only = ref(false),
  query = ref(''),
  area = ref(''),
  order = ref('advice');
const pct = (v: number | null) => (v === null ? '—' : v.toFixed(1) + '%');
const areas = computed(() =>
  Array.from(new Set(report.value?.rows.map((r) => r.area)))
);
const priority = computed(
  () => report.value?.rows.filter((r) => r.advice.length).length ?? 0
);
const rows = computed(() => {
  const list = (report.value?.rows ?? []).filter(
    (r) =>
      (!only.value || r.advice.length) &&
      (!area.value || r.area === area.value) &&
      r.machine.includes(query.value.trim().toUpperCase())
  );
  if (order.value === 'low') list.sort((a, b) => a.rate - b.rate);
  if (order.value === 'high') list.sort((a, b) => b.rate - a.rate);
  if (order.value === 'regular') list.sort((a, b) => b.regular - a.regular);
  return list;
});
const selected = computed(
  () => rows.value.find((r) => r.machine === focus.value) ?? rows.value[0]
);
const max = computed(() => Math.max(1, ...(selected.value?.starts ?? [])));
const peak = computed(() =>
  selected.value?.sessions
    ? '峰值 ' +
      selected.value.starts.indexOf(max.value) +
      ' 时 · ' +
      max.value +
      ' 次'
    : '暂无开始记录'
);
const memberStats = computed(() => {
  const r = selected.value;
  return r
    ? [
        { label: '使用会员', n: r.members, note: '本店去重' },
        { label: '重复使用', n: r.repeat, note: '至少 2 天' },
        { label: '常用会员', n: r.regular, note: '至少 3 天' },
        { label: '偏好本机', n: r.preferred, note: '常用且占比 ≥ 50%' }
      ]
    : [];
});
let seq = 0;
async function load() {
  const id = ++seq;
  busy.value = true;
  error.value = '';
  report.value = undefined;
  focus.value = props.initial.toUpperCase();
  try {
    const result = await getSeatInsights(props.storeId, props.start, props.end);
    if (id === seq) report.value = result;
  } catch (e) {
    if (id === seq) error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    if (id === seq) busy.value = false;
  }
}
watch(() => [props.storeId, props.start, props.end], load, { immediate: true });
</script>
<style scoped>
.seat-panel {
  display: grid;
  gap: 16px;
  color: #20344e;
  font:
    14px/1.6 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
.overview,
.controls,
h3,
.products {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
  flex-wrap: wrap;
}
.layout {
  display: grid;
  grid-template-columns: minmax(350px, 36%) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.surface {
  background: white;
  border: 1px solid #dfe7f0;
  border-radius: 14px;
  min-width: 0;
  padding: 20px;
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
  margin: 20px 0 10px;
}
small,
.columns,
.quiet,
details {
  color: #63768b;
  font-size: 13px;
  font-weight: 400;
}
input,
select,
button {
  background: white;
  border: 1px solid #d9e3ee;
  border-radius: 8px;
  padding: 8px 10px;
  color: inherit;
  font: inherit;
  cursor: pointer;
  min-width: 0;
}
.controls > * {
  flex: 1;
  width: 0;
  padding: 7px 4px;
  font-size: 13px;
}
button[aria-pressed='true'],
button:hover {
  background: #edf5ff;
  border-color: #9cbeef;
  color: #145ebd;
}
.columns,
.machine {
  display: grid;
  grid-template-columns: 1.45fr 1fr 0.9fr;
  text-align: left;
  align-items: center;
  gap: 10px;
  padding: 10px;
  width: 100%;
}
.columns {
  margin-top: 10px;
}
.machine {
  border: 1px solid transparent;
  border-bottom-color: #eef2f6;
}
.machine small,
.metrics small {
  display: block;
  overflow-wrap: anywhere;
}
.machine b {
  font-size: 16px;
}
.machine span:last-child,
.columns span:last-child {
  text-align: right;
}
em {
  background: #fff0d6;
  color: #985408;
  font: 12px system-ui;
  padding: 2px 5px;
  border-radius: 4px;
}
.list {
  max-height: 660px;
  overflow: auto;
}
.machine i,
.machine u {
  height: 5px;
  display: block;
  background: #e5ebf2;
  border-radius: 5px;
  margin-top: 4px;
}
.machine u {
  background: #4582df;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  background: #f5f8fc;
  padding: 14px;
  border-radius: 10px;
  margin: 12px 0;
  color: #526882;
}
.metrics b {
  font-size: 22px;
  color: #173965;
  display: block;
}
.metrics div:first-child b {
  color: #2169ca;
}
.action,
.warn {
  padding: 12px 16px;
  border-radius: 8px;
  background: #fff6e6;
  color: #75480d;
  margin-top: 8px;
}
.action strong {
  font-size: 15px;
}
.action p {
  margin: 3px 0;
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  margin-top: 12px;
}
.bars div {
  flex: 1;
  text-align: center;
  font-size: 11px;
  min-width: 0;
}
.bars small {
  display: block;
  height: 20px;
  font-size: 11px;
  white-space: nowrap;
}
.bars i {
  display: block;
  background: #95b9ef;
  border-radius: 3px;
  margin: 3px auto;
  width: 90%;
}
.bars .highest {
  background: #2465c5;
}
.products {
  justify-content: start;
  margin-top: 10px;
}
.products span {
  background: #e9f7f4;
  color: #106f66;
  padding: 4px 10px;
  border-radius: 6px;
}
summary {
  cursor: pointer;
}
@media (max-width: 1000px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .list {
    max-height: 235px;
  }
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
  .surface {
    padding: 12px;
  }
  .bars {
    gap: 1px;
  }
  .bars span {
    font-size: 9px;
  }
}
</style>
