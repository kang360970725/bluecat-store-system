<template>
  <n-modal :show="true" preset="card" title="补充报价型号" style="--bc-modal-width:640px" :mask-closable="false"
    :closable="!saving" @update:show="(v:boolean)=>!v&&!saving&&emit('close')">
    <p>{{ group.model }} · 仅修改选中资产的报价匹配，保留盘点记录。</p>
    <label>完整型号与规格<n-input v-model:value="model" maxlength="120" placeholder="填写用于匹配行情的完整型号" /></label>
    <div v-if="variants.length" class="options">
      <n-button v-for="m in variants" :key="m" size="small" secondary @click="model=m">{{ m }}</n-button>
    </div>
    <n-input v-model:value="search" clearable placeholder="按盘点位置或资产编码筛选" />
    <div class="options">
      <n-button text type="primary" @click="ids=visible.map(r=>r.id)">选择筛选结果（{{ visible.length }} 件）</n-button>
      <n-button text @click="ids=[]">清空选择</n-button>
    </div>
    <div class="units">
      <label v-for="unit in visible" :key="unit.id"><input v-model="ids" type="checkbox" :value="unit.id" />
        {{ unit.assetNumber }} · {{ unit.location }} · {{ unit.model }}</label>
      <n-empty v-if="!visible.length" :description="loading?'加载中':'没有匹配资产'" />
    </div>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <template #footer><div class="options">
      已选择 {{ ids.length }} 件
      <n-button :disabled="saving" @click="emit('close')">取消</n-button>
      <n-button type="primary" :loading="saving" :disabled="!ids.length || !model.trim()" @click="save">保存并重新匹配</n-button>
    </div></template>
  </n-modal>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { HardwareType,PricingUnit } from '@bluecat/shared';
import { pricingUnits,savePricing } from '@/api/v2-hardware-library';
const props=defineProps<{group:{type:HardwareType; model:string;id?:string}}>();
const emit=defineEmits<{close:[]; saved:[]}>();
const error=ref('');
const search=ref('');
const units=ref<PricingUnit[]>([]);
const ids=ref<string[]>([]);
const model=ref('');
const loading=ref(true);
const saving=ref(false);
const variants=computed(()=>/^RTX (40|50)60TI ·/.test(props.group.model)
  ? ['8GB','16GB'].map(size=>props.group.model.split(' ·')[0]+' '+size):[]);
const visible=computed(()=>units.value.filter(u=>(u.assetNumber+' '+u.location).toLowerCase().includes(search.value.trim().toLowerCase())));
watch(search,()=>{ids.value=[];});
onMounted(async()=>{
  try{
    const list=await pricingUnits(props.group.type,props.group.model);
    units.value=props.group.id?list.filter(u=>u.id===props.group.id):list;
    if(units.value.length===1) ids.value=[units.value[0].id];
    model.value=units.value[0]?.pricingModel??'';
  }catch(e){error.value=e instanceof Error?e.message:'资产加载失败';}
  finally{loading.value=false;}
});
async function save(){
  if(saving.value)return;
  saving.value=true;
  try{await savePricing(props.group.type,props.group.model,ids.value,model.value);emit('saved');}
  catch(e){error.value=e instanceof Error?e.message:'保存失败';}
  finally{saving.value=false;}
}
</script>
<style scoped>
p,.options { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin:12px 0; }
.units { max-height:32vh; overflow:auto; }
.units label { display:flex; align-items:center; gap:10px; padding:9px; border-bottom:1px solid #e6edf5; cursor:pointer; overflow-wrap:anywhere; }
.units input { flex:none; width:16px; height:16px; }
</style>
