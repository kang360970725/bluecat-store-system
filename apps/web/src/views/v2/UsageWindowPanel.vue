<script setup lang="ts">
import { computed, ref } from 'vue';
import type { UsageWindow } from '@bluecat/shared';
const props = defineProps<{ report: UsageWindow }>();
const query = ref('');
const areas = computed(() =>
  Array.from(new Set(props.report.machines.map((m) => m.area)))
);
const area = ref('');
const rows = computed(() =>
  props.report.machines.filter(
    (m) =>
      (!area.value || area.value === m.area) &&
      m.machine.toLowerCase().includes(query.value.trim().toLowerCase())
  )
);
const days = computed(() => props.report.daily.length);
const covered = computed(
  () => props.report.daily.filter((d) => d.covered).length
);
const seconds = computed(
  () => ((props.report.finish - props.report.begin + 1440) % 1440) * 60
);
const total = computed(() =>
  props.report.daily.reduce((n, d) => n + d.occupiedSeconds, 0)
);
const capacity = computed(() => props.report.machines.length * seconds.value);
const pct = (n: number, d: number) =>
  d ? ((100 * n) / d).toFixed(1) + '%' : '—';
const hours = (n: number) => (n / 3600).toFixed(1);
const complete = computed(() => days.value === covered.value);
const metrics = computed(() => [
  [
    '时段内开始上机',
    props.report.daily.reduce((n, d) => n + d.starts, 0) + ' 次'
  ],
  ['去重账号', props.report.visitors + ' 个'],
  ['占用时长', hours(total.value) + ' 小时'],
  [
    '时段上座率',
    complete.value ? pct(total.value, capacity.value * days.value) : '—'
  ],
  ['峰值同时使用', Math.max(...props.report.daily.map((d) => d.peak)) + ' 台']
]);
</script>
<template>
  <div class="window">
    <div v-if="!complete" class="notice">
      仅 {{ covered }} /
      {{
        days
      }}
      个时段有对应日期记录。以下为已采集数据，缺记录时不计算周期上座率。
    </div>
    <div class="metrics">
      <section v-for="[label, value] in metrics" :key="label">
        {{ label }}<b>{{ value }}</b>
      </section>
    </div>
    <div class="panels">
      <section>
        <h3>每日时段上座率</h3>
        <div class="line head">
          <span>开始日</span><span>上座率</span><span>上机次数</span
          ><span>峰值</span>
        </div>
        <div class="scroll">
          <div v-for="d in report.daily" :key="d.day" class="line">
            <span>{{ d.day.slice(5) }}</span>
            <span v-if="d.covered"
              >{{ pct(d.occupiedSeconds, capacity)
              }}<i><u :style="{ width: pct(d.occupiedSeconds, capacity) }" /></i
            ></span>
            <span v-else>缺记录</span><span>{{ d.starts }}</span
            ><span>{{ d.peak }} 台</span>
          </div>
        </div>
      </section>
      <section>
        <h3>机位占用排行</h3>
        <div class="search">
          <input
            v-model="query"
            type="search"
            placeholder="搜索机号"
            aria-label="搜索机号"
          /><select v-model="area" aria-label="筛选区域">
            <option value="">全部区域</option>
            <option v-for="a in areas" :key="a">{{ a }}</option>
          </select>
        </div>
        <div class="line head">
          <span>机位</span><span>占用时长</span><span>上机次数</span
          ><span>上座率</span>
        </div>
        <div class="scroll">
          <div v-for="m in rows" :key="m.machine" class="line">
            <span
              ><strong>{{ m.machine }}</strong
              ><small>{{ m.area }}</small></span
            ><span>{{ hours(m.occupiedSeconds) }} h</span>
            <span>{{ m.starts }}</span
            ><span>{{
              complete ? pct(m.occupiedSeconds, seconds * days) : '—'
            }}</span>
          </div>
          <p v-if="!rows.length">暂无符合条件的机位</p>
        </div>
      </section>
    </div>
    <small
      >按北京时间统计，含开始时刻、不含结束时刻。上机次数与去重账号按时段内开始的记录计算，无法识别的账号不计入去重。提前上机仍占用机位的，只计重叠时长和并发。上座率按
      {{ report.machines.length }} 台机位 × 每日
      {{
        seconds / 60
      }}
      分钟计算，未扣除维修时间。仅统计已结束的上机记录。</small
    >
  </div>
</template>
<style scoped>
.window {
  display: grid;
  gap: 16px;
  color: #213650;
  font-variant-numeric: tabular-nums;
  min-width: 0;
}
.metrics,
.panels,
.search {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.panels,
.search {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
section {
  background: white;
  border: 1px solid #e0e8f3;
  border-radius: 14px;
  padding: 18px;
  min-width: 0;
}
.metrics section,
small,
.head {
  color: #65778c;
  font-size: 13px;
}
b,
small {
  display: block;
}
b {
  color: #16355e;
  font-size: 24px;
  margin-top: 6px;
}
.metrics section:nth-child(4) b {
  color: #2169ca;
}
h3 {
  margin: 0 0 14px;
  font-size: 17px;
}
.line {
  display: grid;
  grid-template-columns: 1.2fr 1.6fr 1fr 1fr;
  gap: 8px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #eef2f8;
  overflow-wrap: anywhere;
}
.line span:nth-child(n + 3) {
  text-align: right;
}
i,
u {
  display: block;
  height: 6px;
  border-radius: 5px;
  background: #e4edf9;
  margin-top: 4px;
}
u {
  background: #4283ea;
}
.scroll {
  max-height: 460px;
  overflow: auto;
}
input,
select {
  min-width: 0;
  padding: 8px;
  border: 1px solid #d5e0ee;
  border-radius: 8px;
  background: white;
  color: inherit;
  font: inherit;
}
.notice {
  background: #fff4de;
  padding: 12px;
  color: #805412;
  border-radius: 10px;
}
@media (max-width: 950px) {
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
  .panels {
    grid-template-columns: minmax(0, 1fr);
  }
  section {
    padding: 12px;
  }
  b {
    font-size: 20px;
  }
}
</style>
