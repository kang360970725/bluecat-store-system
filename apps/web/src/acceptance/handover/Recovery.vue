<script setup lang="ts">
import { ref, onMounted, nextTick } from 'vue';
import { NButton } from 'naive-ui';
import { basePath, type Alert, type Action, type Post } from './floor-client';
const props = defineProps<{ mode: 'recovery' | 'audit' }>();
defineEmits<{ take: [post: Post, shift: number, role: 'OUT' | 'IN'] }>();
type Entry = {
  id: string;
  title: string;
  progress: string;
  active: boolean;
  risk: boolean;
  post?: Post;
  shift?: number;
  role?: 'OUT' | 'IN';
  status?: string;
  candidate?: string;
  original?: string;
  next?: string;
  display: string[];
  dueAt?: number;
  unrouted?: boolean;
  trail: {
    by: string;
    at: number;
    label: string;
    detail: string;
    imageId?: string;
  }[];
  actions: Action[];
};
const rows = ref<Entry[]>([]),
  alerts = ref<Alert[]>([]),
  edit = ref<Action>(),
  values = ref<Record<string, string>>({}),
  busy = ref(false),
  error = ref(''),
  notice = ref('');
const time = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai'
});
let id = '';
const preview = ref<{ id: string; src: string }>();
async function showPhoto(id: string) {
  if (busy.value) return;
  if (preview.value?.id === id) {
    preview.value = undefined;
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const result = await api(undefined, '/evidence/' + encodeURIComponent(id));
    preview.value = { id, src: 'data:image/jpeg;base64,' + result.image };
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取照片失败';
  } finally {
    busy.value = false;
  }
}
async function api(data?: object, path = '') {
  const response = await fetch(basePath + '/' + props.mode + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Bluecat-Uat': 'floor-v1',
      'X-Uat-Operator':
        document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
          ?.content ?? ''
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message);
  return result;
}
function cancel() {
  edit.value = undefined;
  values.value = {};
  id = '';
  error.value = '';
}
async function begin(a: Action) {
  cancel();
  notice.value = '';
  edit.value = a;
  await nextTick();
  document
    .querySelector<HTMLElement>('.control-form input,.control-form select')
    ?.focus();
}
async function run(action?: Action, ack?: Alert) {
  if (busy.value) return;
  busy.value = true;
  preview.value = undefined;
  notice.value = '';
  error.value = '';
  try {
    if (action) {
      id ||= 'w-' + crypto.randomUUID();
      const result = await api({
        operationId: id,
        operation: {
          type: action.type,
          lineId: action.lineId,
          version: action.version,
          ...values.value
        }
      });
      notice.value = result.personId + ' · ' + action.label + '已记录';
    } else if (ack) {
      await api({ ack });
      notice.value = '提醒已知悉，原处理责任保留。';
    }
    cancel();
    const result = await api();
    rows.value = result.rows;
    alerts.value = result.alerts;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取失败，请刷新核实';
  } finally {
    busy.value = false;
  }
}
onMounted(() => run());
</script>
<template>
  <section class="control">
    <div class="row">
      <h2>
        {{ mode === 'audit' ? '区域督导 · 独立复核' : '值班经理 · 管理接管' }}
      </h2>
      <n-button :loading="busy" @click="run()">刷新记录</n-button>
    </div>
    <p>
      {{
        mode === 'audit'
          ? '先查现场与最后保管人。可退回单个点位或要求补证，复核不会代接实物。'
          : '先保护现场、登记原因和回查时间，再指定具备本岗资格的人员。每次处理一方，接管期间原交接暂停。'
      }}
    </p>
    <div v-for="a in alerts" :key="a.item + a.level" class="row warn">
      <b
        >{{
          a.level === 'URGENT'
            ? '紧急钱物'
            : a.level === 'SUPERVISOR'
              ? '督导跟进'
              : '现场协调'
        }}
        · {{ a.item }}　{{ a.ackAt ? '已知悉' : '待处理' }}</b
      ><n-button
        size="small"
        v-if="!a.ackAt"
        :disabled="busy"
        @click="run(undefined, a)"
        >我已知悉</n-button
      >
    </div>
    <p v-if="notice" class="good" role="status">{{ notice }}</p>
    <p v-if="!edit && error" role="alert" class="warn">{{ error }}</p>
    <p
      v-if="
        mode === 'audit' &&
        !rows.some((r) => r.actions.length) &&
        !busy &&
        !error
      "
    >
      当前没有待终核事项。
    </p>
    <article v-for="row in rows" :key="row.id">
      <div class="row">
        <h3>{{ row.title }}</h3>
        <b :class="{ risk: row.risk || row.active }"
          >{{ row.risk ? '紧急 · ' : '' }}{{ row.progress }}</b
        >
      </div>
      <p>{{ row.next }}</p>
      <p v-if="row.active && row.dueAt">
        回查期限 {{ time.format(row.dueAt) }}　{{
          row.original ? '原当班人 ' + row.original : ''
        }}
      </p>
      <p v-if="row.unrouted" class="warn">
        暂无合格人选，请保持现场管控并核实本岗授权。
      </p>
      <div class="lines">
        <span v-for="d in row.display" :key="d">{{ d }}</span>
      </div>
      <details v-if="row.trail.length" :open="row.active">
        <summary>办理记录 · {{ row.trail.length }} 条</summary>
        <p v-for="(e, i) in row.trail" :key="i">
          {{ time.format(e.at) }}　{{ e.by }} · {{ e.label }} · {{ e.detail }}
          <n-button
            v-if="e.imageId"
            size="small"
            :disabled="busy"
            @click="showPhoto(e.imageId)"
            >{{
              preview?.id === e.imageId ? '收起照片' : '查看现场照片'
            }}</n-button
          >
          <img
            v-if="preview && preview.id === e.imageId"
            :src="preview.src"
            alt="复核点位现场照片"
            style="
              display: block;
              max-width: 100%;
              max-height: 360px;
              margin-top: 8px;
            "
          />
        </p>
      </details>
      <form
        v-if="edit && edit.lineId === row.id"
        class="control-form"
        @input="id = ''"
        @submit.prevent="run(edit)"
      >
        <label v-for="f in edit.fields" :key="f.key"
          >{{ f.title }}
          <select
            v-if="f.options"
            v-model="values[f.key]"
            :disabled="busy"
            required
          >
            <option disabled :value="undefined">请选择</option>
            <option v-for="v in f.options" :key="v">{{ v }}</option>
          </select>
          <input
            v-else
            v-model.trim="values[f.key]"
            :disabled="busy"
            required
            maxlength="200"
            placeholder="仅填虚构信息"
        /></label>
        <p v-if="error" role="alert" class="warn">{{ error }}</p>
        <div class="buttons">
          <n-button type="primary" attr-type="submit" :loading="busy"
            >确认{{ edit.label }}</n-button
          ><n-button @click="cancel" :disabled="busy">取消</n-button>
        </div>
      </form>
      <div v-else class="buttons">
        <n-button
          v-if="
            mode === 'recovery' &&
            row.post &&
            row.role &&
            row.shift !== undefined &&
            ['ASSIGNED', 'RETURNED'].includes(row.status || '')
          "
          type="primary"
          :disabled="!!edit || busy"
          @click="$emit('take', row.post, row.shift, row.role)"
          >模拟接管人 · {{ row.candidate }}</n-button
        >
        <n-button
          v-for="a in row.actions"
          :key="a.type"
          :disabled="busy || !!edit"
          :type="
            ['T_ASSIGN', 'T_PASS', 'I_FINAL'].includes(a.type)
              ? 'primary'
              : 'default'
          "
          @click="begin(a)"
          >{{ a.label }}</n-button
        >
      </div>
    </article>
  </section>
</template>
<style scoped>
.control {
  background: #fff;
  border: 1px solid var(--bc-border);
  border-radius: 16px;
  padding: clamp(14px, 3vw, 26px);
}
.row,
.buttons,
.lines {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.row {
  justify-content: space-between;
}
.buttons {
  margin-top: 12px;
}
article {
  border-top: 1px solid var(--bc-border);
  margin-top: 16px;
  padding-top: 16px;
}
p,
summary,
label,
span {
  font-size: 14px;
  color: #52647c;
  margin: 7px 0;
}
summary {
  cursor: pointer;
}
h2,
h3 {
  margin: 0;
  font-size: 17px;
}
.risk,
.warn {
  color: #9d3416;
}
.warn,
.good,
form {
  border-radius: 10px;
  padding: 12px;
  margin: 10px 0;
  background: #fff2e8;
}
.good {
  color: #116244;
  background: #ecfaf4;
}
form {
  background: #f5f8fd;
}
input,
select,
label {
  display: block;
  width: 100%;
  box-sizing: border-box;
}
input,
select {
  background: white;
  border: 1px solid #b4c7dc;
  color: #233753;
  padding: 9px;
  margin-top: 6px;
  border-radius: 8px;
  font: inherit;
}
.lines span {
  background: #f2f6fc;
  border-radius: 6px;
  padding: 5px 9px;
  margin: 0;
}
</style>
