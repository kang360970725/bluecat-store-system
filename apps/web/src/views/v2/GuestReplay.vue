<template>
  <div class="guest">
    <header>
      <div>
        <h1>实时客情 <em>历史回放</em></h1>
        <small>实时数据尚未接入。以下按北京时间还原已采集的上机记录。</small>
      </div>
      <form @submit.prevent="load">
        <select aria-label="门店" v-model="store" @change="load">
          <option v-for="item in stores" :key="item.id" :value="item.id">
            {{ item.name }}
          </option>
        </select>
        <input
          type="datetime-local"
          aria-label="回放时间"
          v-model="at"
          :max="yesterday + 'T23:59'"
          required
        />
        <button class="primary" :disabled="busy || !store">查看回放</button>
      </form>
    </header>
    <div v-if="busy" class="state">正在还原机位并统计近 30 天记录…</div>
    <div v-else-if="error" class="state">
      {{ error }} <button @click="stores.length ? load() : init()">重试</button>
    </div>
    <template v-else-if="data">
      <section class="stats">
        <div>
          <small>回放机位</small><b>{{ data.rows.length }}</b>
        </div>
        <div>
          <small>可识别会员账号</small><b>{{ known.length }}</b>
        </div>
        <div>
          <small>有历史上机记录</small
          ><b>{{ known.filter((r) => r.profile?.days).length }}</b>
        </div>
        <div>
          <small>有餐饮记录</small><b>{{ known.filter(diner).length }}</b>
        </div>
      </section>
      <div class="caption">
        <strong>{{ data.at.replace('T', ' ') }} 回放</strong> · 此前 30
        天有记录的日期　上机 {{ data.historyDays }} 天　餐饮
        {{ data.salesDays }} 天
      </div>
      <div v-if="!data.rows.length" class="state">
        该时刻没有可还原的机位。未结账或缺失的记录可能尚未采集，请尝试更早的日期。
      </div>
      <div v-else class="layout">
        <section class="board">
          <div class="row">
            <h2>机位分布</h2>
            <input
              type="search"
              placeholder="搜索机号"
              aria-label="搜索机号"
              v-model="search"
            />
          </div>
          <div class="filters">
            <button
              v-for="f in filters"
              :key="f"
              :aria-pressed="filter === f"
              @click="filter = f"
            >
              {{ f }}
            </button>
          </div>
          <div v-if="!visible.length" class="state">
            没有符合条件的机位
            <button
              @click="
                search = '';
                filter = filters[0];
              "
            >
              清除筛选
            </button>
          </div>
          <div v-for="[area, rows] in groups" :key="area" class="zone">
            <h3>
              {{ area }} <small>{{ rows.length }} 台</small>
            </h3>
            <div class="seats">
              <button
                v-for="r in rows"
                :key="r.seat"
                :aria-pressed="selected?.seat === r.seat"
                @click="pick(r.seat)"
              >
                <strong>{{ r.seat }}</strong
                ><span :class="{ dot: r.profile }">{{
                  r.profile
                    ? r.profile.days
                      ? '有历史'
                      : '暂无历史'
                    : '未确认'
                }}</span>
                <small>{{
                  r.elapsed === null ? '记录重叠' : duration(r.elapsed)
                }}</small>
              </button>
            </div>
          </div>
        </section>
        <aside v-if="selected" ref="detail">
          <div class="hero">
            <small
              >{{ selected.area }} · 回放时已上机
              {{
                selected.elapsed === null ? '未知' : duration(selected.elapsed)
              }}</small
            >
            <h2>{{ selected.seat }} 号机</h2>
            <span>{{
              profile ? '会员账号 · 前 30 天画像' : '账号未确认'
            }}</span>
          </div>
          <div v-if="!profile" class="state">
            临时卡、身份不明或记录重叠时不展示个人画像。
          </div>
          <template v-else>
            <div class="block">
              <h3>上机习惯</h3>
              <div v-if="profile.sessions">
                <div class="counts">
                  <div>
                    <b>{{ profile.days }}</b> 天<small>上机天数</small>
                  </div>
                  <div>
                    <b>{{ profile.sessions }}</b> 次<small>上机记录</small>
                  </div>
                  <div>
                    <b>{{ (profile.minutes / 60).toFixed(1) }}</b> h<small
                      >累计时长</small
                    >
                  </div>
                </div>
                <p>
                  上次上机 <strong>{{ profile.lastDate }}</strong>
                </p>
                <p>
                  单次平均
                  <strong>{{
                    duration(Math.round(profile.minutes / profile.sessions))
                  }}</strong>
                </p>
                <p>
                  常用机位
                  <strong>{{ profile.seats.join('、') || '—' }}</strong>
                </p>
                <div class="bars">
                  <div v-for="(n, i) in profile.bands" :key="i">
                    <span>{{ n }}</span
                    ><i
                      :style="{
                        height: (42 * n) / Math.max(...profile.bands, 1) + 'px'
                      }"
                    ></i
                    ><small>{{ String(i * 4).padStart(2, '0') }}时</small>
                  </div>
                </div>
                <small>每 4 小时开始的上机次数</small>
              </div>
              <small v-else>此前 30 天暂无可确认的上机记录。</small>
            </div>
            <div class="block">
              <h3>餐饮偏好</h3>
              <template v-if="profile.food + profile.drink">
                <p>
                  餐食 {{ profile.food }} 条
                  <strong>饮品 {{ profile.drink }} 条</strong>
                </p>
                <div class="split">
                  <i
                    :style="{
                      width:
                        (profile.food / (profile.food + profile.drink)) * 100 +
                        '%'
                    }"
                  ></i>
                </div>
                <p v-for="item in profile.products" :key="item.name">
                  {{ item.name }}<strong>{{ item.lines }} 条</strong>
                </p>
                <small>仅含已匹配商品明细，可能含免费商品。</small></template
              >
              <small v-else>暂无匹配的餐饮明细。</small>
            </div>
          </template>
        </aside>
      </div>
      <small
        >仅展示回放时段内有记录的机位，未显示的机位不代表空闲。按上机开始日期统计，跨夜记录按开始日归属。</small
      >
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, onMounted, nextTick } from 'vue';
import type { GuestReplay } from '@bluecat/shared';
import { getGuestReplay } from '@/api/v2-operations';
import { getV2MasterDataOverview } from '@/api/v2-master-data';
import { storeDisplayName } from '@/utils/store-display';
type Seat = GuestReplay['rows'][number];
const yesterday = new Date(Date.now() - 16 * 3600000)
  .toISOString()
  .slice(0, 10);
const stores = ref<{ id: string; name: string }[]>([]),
  store = ref(''),
  at = ref(yesterday + 'T20:00');
const data = ref<GuestReplay>(),
  busy = ref(true),
  error = ref(''),
  search = ref(''),
  seat = ref(''),
  detail = ref<HTMLElement>();
const filters = ['全部', '有历史上机', '有餐饮记录', '未确认'],
  filter = ref(filters[0]);
const known = computed(() => data.value?.rows.filter((r) => r.profile) ?? []);
const diner = (r: Seat) => Boolean(r.profile?.drink || r.profile?.food);
const visible = computed(() =>
  (data.value?.rows ?? []).filter(
    (r) =>
      r.seat.toLowerCase().includes(search.value.trim().toLowerCase()) &&
      (filter.value === filters[0] ||
        (filter.value === filters[1] && r.profile?.days) ||
        (filter.value === filters[2] && diner(r)) ||
        (filter.value === filters[3] && !r.profile))
  )
);
const groups = computed(() => {
  const result = new Map<string, Seat[]>();
  for (const r of visible.value) {
    if (!result.has(r.area)) result.set(r.area, []);
    result.get(r.area)!.push(r);
  }
  return result;
});
const selected = computed(
  () => visible.value.find((r) => r.seat === seat.value) ?? visible.value[0]
);
const profile = computed(() => selected.value?.profile);
const duration = (n: number) =>
  (n >= 60 ? Math.floor(n / 60) + '小时' : '') +
  (n % 60 || n === 0 ? (n % 60) + '分' : '');
async function pick(id: string) {
  seat.value = id;
  await nextTick();
  if (window.innerWidth <= 850)
    detail.value?.scrollIntoView({ block: 'start' });
}
let seq = 0;
async function load() {
  const id = ++seq;
  busy.value = true;
  error.value = '';
  data.value = undefined;
  search.value = '';
  filter.value = filters[0];
  seat.value = '';
  try {
    const result = await getGuestReplay(store.value, at.value);
    if (id === seq) {
      data.value = result;
      seat.value = result.rows.find(diner)?.seat ?? '';
    }
  } catch (e) {
    if (id === seq) error.value = e instanceof Error ? e.message : '回放失败';
  } finally {
    if (id === seq) busy.value = false;
  }
}
async function init() {
  busy.value = true;
  error.value = '';
  try {
    stores.value = (await getV2MasterDataOverview()).stores
      .filter((s) => s.status !== 'CLOSED')
      .map((s) => ({ id: s.id, name: storeDisplayName(s) }));
    store.value = stores.value[0]?.id ?? '';
    if (store.value) await load();
    else {
      error.value = '暂无可查看的门店';
      busy.value = false;
    }
  } catch {
    error.value = '门店列表读取失败';
    busy.value = false;
  }
}
onMounted(init);
</script>
<style scoped>
.guest {
  color: #1b324d;
  font:
    14px/1.55 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
  display: grid;
  gap: 16px;
  min-width: 0;
}
header,
form,
.row,
.filters,
p,
.counts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
h1,
h2,
h3 {
  margin: 0;
  font-weight: 650;
}
h1 {
  font-size: 24px;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 15px;
}
small,
.caption {
  font-size: 13px;
  color: #61748c;
}
em {
  font: 500 13px system-ui;
  vertical-align: middle;
  color: #865415;
  background: #fff0cf;
  border-radius: 6px;
  padding: 4px 8px;
}
input,
select,
button {
  font: inherit;
  border: 1px solid #d6dfec;
  color: inherit;
  padding: 8px 12px;
  border-radius: 8px;
  background: white;
  max-width: 100%;
  min-width: 0;
}
button,
select {
  cursor: pointer;
}
button:hover,
button[aria-pressed='true'] {
  border-color: #3777ea;
  background: #edf5ff;
  color: #195ecc;
}
.primary {
  background: #2563db;
  color: white;
  border-color: #2563db;
}
.primary:disabled {
  opacity: 0.55;
}
section,
aside,
.state {
  border: 1px solid #e0e7f0;
  border-radius: 15px;
  background: white;
  min-width: 0;
}
.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding: 20px 8px;
  row-gap: 18px;
}
.stats div {
  padding: 0 20px;
  border-left: 1px solid #e4ebf5;
}
.stats div:first-child {
  border: 0;
  color: #2464d7;
}
.stats b {
  font-size: 30px;
  display: block;
  line-height: 1.3;
}
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(330px, 32%);
  align-items: start;
  gap: 16px;
}
.board,
.block,
.hero,
.state {
  padding: 20px;
}
.state {
  text-align: center;
}
.row input {
  width: 148px;
}
.filters {
  justify-content: start;
  margin: 16px 0 4px;
  gap: 6px;
}
.filters button {
  padding: 5px 11px;
  font-size: 13px;
  border-radius: 20px;
}
.zone {
  margin-top: 20px;
}
.zone small {
  font-weight: 400;
  margin-left: 4px;
}
.seats {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(116px, 1fr));
  gap: 9px;
  margin-top: 10px;
}
.seats button {
  text-align: left;
  display: grid;
  padding: 10px 12px;
  gap: 3px;
  background-color: #f8fafd;
  overflow-wrap: anywhere;
}
.seats button[aria-pressed='true'] {
  background: #eaf3ff;
  box-shadow: inset 0 0 0 1px #3777ea;
}
.seats strong {
  font-size: 18px;
}
.seats span {
  font-size: 12px;
  color: #77889d;
}
.seats small {
  margin: 0;
}
.seats .dot {
  color: #118373;
}
.dot:before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #11ad94;
  margin-right: 5px;
}
aside {
  position: sticky;
  top: 12px;
  overflow: hidden;
}
.hero {
  background: linear-gradient(110deg, #174eae, #3074dd);
  color: white;
}
.hero small {
  color: #deebff;
}
.hero h2 {
  font-size: 26px;
  margin: 4px 0;
}
.block + .block {
  border-top: 1px solid #e6ebf3;
}
.block h3 {
  margin-bottom: 12px;
}
.counts small {
  display: block;
}
.counts b {
  font-size: 21px;
}
p {
  margin: 9px 0;
  color: #596a80;
  overflow-wrap: anywhere;
}
p strong {
  font-weight: 550;
  color: #192f4d;
}
.bars {
  display: flex;
  align-items: end;
  text-align: center;
  margin-top: 14px;
}
.bars div {
  flex: 1;
  font-size: 12px;
}
.bars i {
  display: block;
  width: 60%;
  background: #568cef;
  border-radius: 3px;
  margin: 3px auto;
}
.split {
  background: #15ac99;
  border-radius: 6px;
  overflow: hidden;
  margin-bottom: 14px;
}
.split i {
  display: block;
  background: #487feb;
  height: 8px;
}
@media (max-width: 850px) {
  .layout,
  .guest {
    grid-template-columns: minmax(0, 1fr);
  }
  .stats {
    grid-template-columns: 1fr 1fr;
  }
  .stats div {
    padding: 0 10px;
  }
  .board {
    padding: 14px;
  }
  aside {
    position: static;
  }
  .seats {
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  }
  form {
    justify-content: start;
  }
}
</style>
