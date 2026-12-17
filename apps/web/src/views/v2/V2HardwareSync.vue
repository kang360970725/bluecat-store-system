<template>
  <section class="sync" aria-label="同步市场价格">
    <div class="line">
      <strong>价格同步</strong>
      <span v-if="!job">每周一 07:00 自动更新 · 北京时间</span>
      <span v-else aria-live="polite">{{ job.running ? '正在获取' : job.failed.length === job.total ? '同步失败' : job.failed.length ? '部分完成' : '同步完成' }}
        {{ job.current ? label(job.current) : '' }} · {{ job.completed }} / {{ job.total }} 个来源页面</span>
      <select v-model="scope" :disabled="busy" aria-label="同步范围">
        <option value="">全部可采类型</option>
        <option v-for="t in supported" :key="t" :value="t">{{ HARDWARE_TYPES[t] }}</option>
      </select>
      <n-button type="primary" :loading="busy" @click="start">同步价格</n-button>
    </div>
    <template v-if="job">
      <progress :value="job.completed" :max="job.total" aria-label="报价页面完成进度" />
      <div class="line">
        <span v-if="job.running">{{ job.models.length ? job.models.join('、') + ' 等 · 该类库存 ' + job.quantity + ' 件' : '正在准备报价来源' }}</span>
        <span>已读取 {{ job.count }} 条报价 · 命中 {{ job.matched }} 件资产（含新品价）</span>
        <n-button v-if="!job.running" text type="primary" @click="emit('compare')">查看估值对比 →</n-button>
      </div>
      <div v-if="job.failed.length" class="warning">未更新 {{ job.failed.map(label).join('、') }}，已保留原报价</div>
    </template>
    <div v-if="error" class="warning">{{ error }} <n-button text @click="poll()">重新检查</n-button></div>
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { HARDWARE_TYPES, type HardwareType, type MarketProgress } from '@bluecat/shared';
import { marketProgress, runMarket } from '@/api/v2-hardware-library';

const emit = defineEmits<{changed: [];compare: []}>();
const supported = ['CPU','GPU','MEMORY','MOTHERBOARD'] as const;
const scope = ref<HardwareType|''>('');
const job = ref<MarketProgress>();
const starting = ref(false);
const busy = computed(()=>starting.value || !!job.value?.running);
const error = ref('');
const labels:Record<string,string> = {
  'hcit-cpu':'硬核 IT · CPU','hcit-gpu':'硬核 IT · 显卡','hcit-memory':'硬核 IT · 内存',
  'hcit-motherboard':'硬核 IT · 主板','smhsw-cpu':'数码回收网 · CPU','smhsw-gpu':'数码回收网 · 显卡',
  laoxianka:'老显卡','5ivideo':'5iVideo'
};
const label=(s:string)=>labels[s]??s;
let timer:ReturnType<typeof setTimeout>|undefined;
let active=true;
let generation=0;
function update(next:MarketProgress|null) {
  const last=job.value;
  job.value=next??undefined;
  if (!next) {
    if (last?.running) error.value='进度已中断，请核对已同步的报价';
    return;
  }
  if (last?.running && (last.completed!==next.completed || !next.running)) emit('changed');
  if (next.running && active) timer=setTimeout(poll,1000);
}
async function poll(){
  clearTimeout(timer);
  const turn=++generation;
  try{
    const {job:next}=await marketProgress();
    if(turn!==generation || !active) return;
    error.value='';
    update(next);
  } catch { if(turn===generation) error.value='暂时无法读取同步进度'; }
}
async function start(){
  if(busy.value) return;
  generation++;
  starting.value=true;
  error.value='';
  try{
    const next=await runMarket(scope.value||undefined);
    update(next);
    if(!next.running) emit('changed');
  }catch(e){error.value=e instanceof Error?e.message:'同步失败';}
  finally{starting.value=false;}
}
onMounted(poll);
onBeforeUnmount(()=>{active=false;clearTimeout(timer);});
</script>
<style scoped>
.sync { background:#fff; padding:12px 18px; border:1px solid #dce5ef; border-radius:12px; }
.line { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
span { font-size:13px; color:#536981; margin-right:auto; }
select { background:white; border:1px solid #d5dfeb; padding:7px; border-radius:7px; }
progress { width:100%; height:9px; accent-color:#2563eb; margin:10px 0; }
.warning { color:#965511; font-size:13px; margin-top:6px; }
</style>
