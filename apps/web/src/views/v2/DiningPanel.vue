<template>
  <div class="dining">
    <div v-if="busy" class="state">正在匹配会员上机记录与餐饮明细…</div>
    <div v-else-if="error" class="state">
      {{ error }} <button @click="load">重试</button>
    </div>
    <template v-else-if="data">
      <header>
        <strong>会员餐饮画像</strong
        ><span
          >{{ start }} 至 {{ end }} · 销售有记录 {{ data.salesDays }}/{{
            data.expectedDays
          }}
          天 · 上机有记录 {{ data.sessionDays }}/{{
            data.expectedDays
          }}
          天</span
        >
      </header>
      <div
        v-if="
          data.salesDays < data.expectedDays ||
          data.sessionDays < data.expectedDays
        "
        class="note"
      >
        部分日期缺少记录，以下仅统计现有数据。缺失日期不代表零销售。
      </div>
      <div v-if="!data.diningLines" class="state">
        所选日期没有可识别的餐饮明细，请更换日期查看。
      </div>
      <template v-else>
        <template v-if="matched">
          <section class="metrics">
            <div>
              <span>购买会员</span><b>{{ data.memberCount }}</b
              ><small>本店上机账号去重</small>
            </div>
            <div>
              <span>跨日复购会员</span
              ><b>{{ data.expectedDays > 1 ? data.repeatMembers : '—' }}</b
              ><small>{{
                data.expectedDays > 1
                  ? '至少两个自然日有购买'
                  : '需选择多天进行统计'
              }}</small>
            </div>
            <div>
              <span>餐饮都买过</span><b>{{ data.bothMembers }}</b
              ><small>买过餐食和饮品的会员</small>
            </div>
            <div>
              <span>明细匹配率</span
              ><b>{{ ((100 * matched) / data.diningLines).toFixed(1) }}%</b
              ><small>{{ matched }} / {{ data.diningLines }} 条餐饮明细</small>
            </div>
          </section>
          <div class="grid">
            <section>
              <h3>餐食与饮品 <small>按已匹配明细</small></h3>
              <div class="split">
                <i
                  v-for="c in data.categories"
                  :key="c.category"
                  :style="{ flex: c.lines }"
                ></i>
              </div>
              <div
                v-for="c in data.categories"
                :key="c.category"
                class="category"
              >
                <strong :class="c.category">{{
                  c.category === 'food' ? '餐食' : '饮品'
                }}</strong>
                <span>{{ c.members }} 位会员</span><span>{{ c.lines }} 条</span
                ><b>{{ ((100 * c.lines) / matched).toFixed(1) }}%</b>
              </div>
            </section>
            <section>
              <h3>下单时段 <small>按付款时间 · 条</small></h3>
              <div class="times">
                <div v-for="(n, i) in data.timeBuckets" :key="i">
                  <b>{{ n }}</b
                  ><i
                    :class="{ peak: n === peak }"
                    :style="{ height: (70 * n) / peak + 'px' }"
                  ></i>
                  <small>{{ hour(i) }}–{{ hour(i + 1) }}</small>
                </div>
              </div>
            </section>
            <section v-for="group in groups" :key="group.title">
              <h3>{{ group.title }} <small>前 5 · 明细条数</small></h3>
              <div
                v-for="(item, i) in group.rows"
                :key="item.name"
                class="rank"
              >
                <small>{{ i + 1 }}</small
                ><span :title="item.name">{{ item.name }}</span>
                <div>
                  <i
                    :style="{
                      width: (100 * item.lines) / group.rows[0].lines + '%'
                    }"
                  ></i>
                </div>
                <b>{{ item.lines }}</b>
              </div>
            </section>
          </div>
        </template>
        <div v-else class="state">
          共 {{ data.diningLines }} 条餐饮明细，暂无可确认的会员匹配。
        </div>
        <details>
          <summary>
            未匹配 {{ data.diningLines - matched }} 条 · 查看原因和统计口径
          </summary>
          <p v-for="(label, key) in reasons" :key="key">
            <template v-if="data.outcomes[key]"
              >{{ label }}　{{ data.outcomes[key] }} 条</template
            >
          </p>
          同店、同机位、付款时段唯一且卡号一致才计入。仅统计明确分类的已完成明细，排除整单退款、临时卡及工作人员。区域按上机记录统计，未按机位数折算。
        </details>
        <small
          >明细可包含免费商品，一笔订单可能含多条明细。会员按店内上机账号统计，餐食和饮品人数可能重叠。</small
        >
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DiningInsights } from '@bluecat/shared';
import { getDiningInsights } from '@/api/v2-operations';
const props = defineProps<{ storeId: string; start: string; end: string }>();
const busy = ref(false),
  error = ref(''),
  data = ref<DiningInsights>();
const matched = computed(() => data.value?.outcomes.matched ?? 0);
const peak = computed(() => Math.max(1, ...(data.value?.timeBuckets ?? [])));
const groups = computed(() => [
  { title: '热门商品', rows: data.value?.topProducts ?? [] },
  { title: '下单区域', rows: data.value?.topAreas ?? [] }
]);
const reasons = {
  missingSeatOrCard: '缺机位或卡号',
  nonCustomer: '临时卡或工作人员',
  noSession: '无对应上机记录',
  ambiguous: '多条上机记录重叠',
  identityMismatch: '账号信息不一致',
  invalidTime: '付款时间无效'
};
const hour = (i: number) => String(i * 4).padStart(2, '0');
let serial = 0;
async function load() {
  const id = ++serial;
  busy.value = true;
  error.value = '';
  data.value = undefined;
  try {
    const result = await getDiningInsights(
      props.storeId,
      props.start,
      props.end
    );
    if (id === serial) data.value = result;
  } catch (e) {
    if (id === serial)
      error.value = e instanceof Error ? e.message : '餐饮画像读取失败';
  } finally {
    if (id === serial) busy.value = false;
  }
}
watch(() => [props.storeId, props.start, props.end], load, { immediate: true });
</script>
<style scoped>
.dining {
  display: grid;
  gap: 16px;
  color: #20324b;
  font:
    14px/1.6 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
header,
h3,
.category {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
header strong {
  font-size: 19px;
}
small,
header span,
details {
  color: #63748b;
  font-size: 13px;
  font-weight: 400;
}
section,
details,
.state {
  background: white;
  border: 1px solid #e0e7f1;
  border-radius: 14px;
  padding: 20px;
  min-width: 0;
}
.metrics,
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.metrics {
  grid-template-columns: repeat(4, 1fr);
  border-top: 3px solid #3474e9;
}
.metrics div {
  padding: 0 12px;
}
.metrics b {
  display: block;
  font-size: 30px;
  line-height: 1.45;
}
.metrics div:first-child b,
.rank small {
  color: #2463d4;
}
h3 {
  font-size: 16px;
  margin: 0 0 16px;
}
.split {
  display: flex;
  gap: 3px;
  border-radius: 6px;
  overflow: hidden;
  margin: 24px 0 16px;
  height: 14px;
}
.split i,
.food:before,
.rank i,
.times .peak {
  background: #3577e6;
}
.split i + i,
.drink:before {
  background: #12ad99;
}
.category {
  display: grid;
  grid-template-columns: 1fr 1.2fr 1fr 1fr;
  margin-top: 10px;
  text-align: right;
}
.category strong {
  text-align: left;
}
.category strong:before {
  content: '';
  display: inline-block;
  width: 9px;
  height: 9px;
  margin-right: 7px;
  border-radius: 50%;
}
.times {
  display: flex;
  align-items: flex-end;
  height: 120px;
}
.times div {
  flex: 1;
  text-align: center;
}
.times i {
  display: block;
  width: 48%;
  max-width: 45px;
  background: #aecdfb;
  margin: 4px auto;
  border-radius: 5px 5px 0 0;
}
.rank {
  display: grid;
  align-items: center;
  grid-template-columns: 18px minmax(0, 1.5fr) 1fr 36px;
  gap: 10px;
  margin-top: 12px;
}
.rank span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rank div,
.rank i {
  height: 7px;
  border-radius: 4px;
  display: block;
}
.rank div {
  background: #eef3fb;
}
.rank b {
  text-align: right;
}
.grid section:last-child i {
  background: #12ad99;
}
summary,
button {
  cursor: pointer;
  color: #245fc3;
}
button {
  background: white;
  border: 1px solid #aac6f6;
  border-radius: 6px;
  padding: 5px 14px;
}
.note {
  color: #8b5411;
  background: #fff5de;
  padding: 10px;
}
.state {
  text-align: center;
  padding: 36px;
}
@media (max-width: 850px) {
  .grid {
    grid-template-columns: 1fr;
  }
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
  .metrics div {
    padding: 0;
  }
  section {
    padding: 14px;
  }
  .times small {
    font-size: 11px;
  }
  .category {
    font-size: 13px;
  }
}
</style>
