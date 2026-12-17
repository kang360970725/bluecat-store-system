<template>
  <section class="market" :aria-busy="busy">
    <header>
      <n-button text type="primary" @click="emit('close')">← 返回台账</n-button>
      <h2>市场行情</h2>
      <span>每周一 07:00 采集 · 北京时间</span>
      <select v-if="data" aria-label="报价周" :value="data.week" :disabled="busy" @change="changeWeek">
        <option v-for="week in data.weeks" :key="week" :value="week">{{ week }} 起</option>
      </select>
      <n-button secondary @click="emit('compare')">估值对比</n-button>
    </header>
    <n-alert v-if="error" type="error">{{ error }} <n-button text @click="load()">重试</n-button></n-alert>
    <n-spin :show="busy">
      <template v-if="data">
        <div class="summary">
          <div><span>市场参考合计</span><strong>{{ stats.marketCount ? money(stats.market) : '—' }}</strong>
            <small>仅含 {{ stats.marketCount }} 件有市场价的资产</small></div>
          <div><span>回收报价合计</span><strong>{{ stats.buyCount ? money(stats.buy) : '—' }}</strong>
            <small>仅含 {{ stats.buyCount }} 件有回收价的资产</small></div>
          <div><span>有效报价覆盖率</span><strong>{{ stats.total ? (100*stats.covered/stats.total).toFixed(1) + '%' : '—' }}</strong>
            <small>{{ stats.covered }} / {{ stats.total }} 件 · 两类报价去重</small></div>
        </div>
        <p>按当前库存和所选周报价试算，市场价与回收价分开统计。全新参考价可在估值对比中按资产采纳。超过 {{ data.freshnessDays }} 天的报价仅供查阅。多来源取中位数，单来源直接展示。</p>
        <p v-if="!data.sources.length || data.pending.length" class="warn">
          {{ data.sources.length ? '本周部分来源未更新' : '所选周尚无新快照' }}，保留有效期内的历史报价。{{ data.pending.map(label).join('、') }}
        </p>
        <div class="tools">
          <n-input v-model:value="search" clearable placeholder="搜索型号或原始名称" :input-props="{ 'aria-label':'搜索行情型号' }" />
          <select v-model="type" aria-label="类型">
            <option value="">全部类型</option>
            <option v-for="(name,key) in HARDWARE_TYPES" :key="key" :value="key">{{ name }}</option>
          </select>
          <select v-model="state" aria-label="报价状态">
            <option value="">全部状态</option><option>有报价</option><option>待补资料</option><option>仅有新品价</option><option>已过期</option><option>暂无报价</option>
          </select>
          <n-button secondary :type="state==='待补资料'?'primary':'default'" @click="showMissing">待补资料 {{ missingCount }} 组</n-button>
          <span>{{ filtered.length }} 组型号</span>
        </div>
        <div v-if="filtered.length" class="scroll">
          <table>
            <thead><tr><th>型号 / 类型</th><th>库存</th><th>市场参考</th><th>回收报价</th><th>全新参考</th><th>来源 / 报价日期</th><th>维护</th></tr></thead>
            <tbody>
              <tr v-for="row in filtered.slice((page-1)*25,page*25)" :key="row.type+':'+row.model">
                <td><strong>{{ row.model }}</strong><small>{{ HARDWARE_TYPES[row.type] }} · {{ row.aliases.join(' / ') }}</small></td>
                <td>{{ row.quantity }}</td>
                <td>{{ row.reference == null ? '—' : money(row.reference) }}</td>
                <td>{{ row.buyback == null ? '—' : money(row.buyback) }}</td>
                <td>{{ row.retail == null ? '—' : money(row.retail) }}
                  <small v-if="row.retail != null && data.week === data.weeks[0]">
                    <n-button text type="primary" size="small" @click="emit('compare', row.type, row.aliases[0])">去台账采纳</n-button>
                  </small>
                </td>
                <td>
                  <div v-for="p in row.points" :key="p.source+p.kind" class="point">
                    <a :href="p.url" target="_blank" rel="noopener noreferrer">{{ label(p.source) }}</a>
                    {{ p.kind === 'NEW' ? '新品' : p.kind === 'BUYBACK' ? '回收' : p.kind === 'ASKING_MEDIAN' ? '挂牌中位' : '参考' }}
                    {{ money(p.amount) }} · {{ p.observedOn }}
                    <span v-if="Date.parse(data.asOf)-Date.parse(p.observedOn)>data.freshnessDays*86400000" class="warn">已过期</span>
                  </div>
                  <span v-if="!row.points.length" :class="{warn:row.missing}">{{ row.missing || status(row) }}</span>
                </td>
                <td><n-button text type="primary" @click="emit('edit',{type:row.type,model:row.model})">快捷维护</n-button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <n-empty v-else description="当前筛选下没有型号" />
        <n-pagination v-if="filtered.length>25" v-model:page="page" :page-count="Math.ceil(filtered.length/25)" :page-slot="5" />
      </template>
    </n-spin>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { HARDWARE_TYPES, type HardwareType, type HardwareMarketReport, type HardwareMarketRow } from '@bluecat/shared';
import { hardwareMarket } from '@/api/v2-hardware-library';

const props=defineProps<{revision:number}>();
const emit = defineEmits<{close: [];compare: [type?:HardwareType,model?:string];edit:[group:{type:HardwareType;model:string}]}>();
const missingCount = computed(()=>data.value?.rows.filter(r=>r.missing).length ?? 0);
watch(()=>props.revision,()=>void load(undefined,true));
const data = ref<HardwareMarketReport>();
const busy = ref(false);
const error = ref('');
const page = ref(1);
const type = ref('');
const state = ref('');
const search = ref('');
const money = (n:number) => n.toLocaleString('zh-CN',{style:'currency',currency:'CNY'});
const label = (s:string) => s.startsWith('smhsw-') ? '数码回收网' : s.startsWith('hcit-') ? '硬核 IT' : s === 'laoxianka' ? '老显卡' : s;
function showMissing(){
  state.value=state.value==='待补资料'?'':'待补资料';
  search.value='';
  type.value='';
}
function status(row: HardwareMarketRow) {
  if (row.missing) return '待补资料';
  if (row.reference != null || row.buyback != null) return '有报价';
  if (row.retail!=null) return '仅有新品价';
  return row.points.length ? '已过期' : '暂无报价';
}
const filtered = computed(() => (data.value?.rows ?? []).filter(r => (!type.value || r.type === type.value) &&
  (!state.value || state.value === status(r)) &&
  [r.model,...r.aliases].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()))
  .sort((a,b)=>Number(status(b)==='有报价')-Number(status(a)==='有报价')));
const stats = computed(() => filtered.value.reduce((total, r) => {
  total.total += r.quantity;
  if (r.reference != null || r.buyback != null) total.covered += r.quantity;
  if (r.reference != null) { total.market += r.quantity*r.reference; total.marketCount += r.quantity; }
  if (r.buyback != null) { total.buy += r.quantity*r.buyback; total.buyCount += r.quantity; }
  return total;
}, {total:0, covered:0, market:0, buy:0, buyCount:0, marketCount:0}));
watch([type,state,search],()=>{ page.value=1; });
function changeWeek(e:Event) { void load((e.target as HTMLSelectElement).value); }
let version=0;
async function load(week?:string,silent=false) {
  const id=++version;
  busy.value=!silent;
  error.value='';
  try {
    const next=await hardwareMarket(week);
    if(id!==version)return;
    data.value=next;
    page.value=silent?Math.max(1,Math.min(page.value,Math.ceil(filtered.value.length/25))):1;
  } catch(e) { if(id===version) error.value=e instanceof Error ? e.message : '行情加载失败'; }
  finally { if(id===version) busy.value=false; }
}
onMounted(()=>void load());
</script>
<style scoped>
.market { background:white; border:1px solid #dce5ef; border-radius:14px; padding:18px; min-width:0; color:#223c55; }
header,.tools { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:16px; }
h2 { font-size:18px; margin:0; }
header span { margin-right:auto; }
p,span,small { color:#59718b; font-size:13px; }
p { margin:12px 0; }
.summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); background:#f1f6fc; border-radius:10px; gap:12px; padding:16px; }
.summary strong { display:block; font-size:23px; margin:4px 0; font-variant-numeric:tabular-nums; }
.tools .n-input { max-width:300px; }
select { padding:8px; background:white; border:1px solid #d5dfeb; border-radius:7px; font-size:14px; }
.scroll { overflow:auto; max-height:56vh; margin-bottom:12px; }
table { width:100%; min-width:900px; border-spacing:0; font-size:13px; font-variant-numeric:tabular-nums; }
th,td { text-align:right; padding:12px; border-bottom:1px solid #e7edf5; white-space:nowrap; }
th { position:sticky; top:0; background:#f5f8fc; }
:is(td,th):first-child,:is(td,th):last-child { text-align:left; }
td:first-child { max-width:290px; white-space:normal; overflow-wrap:anywhere; }
small { display:block; font-size:12px; }
.warn { color:#995b14; }
a { color:#235dc6; }
.point { line-height:1.9; }
</style>
