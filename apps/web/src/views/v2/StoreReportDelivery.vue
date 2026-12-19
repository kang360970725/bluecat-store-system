<template>
  <section class="delivery">
    <header>
      <div>
        <h2>{{ storeName }} · 管理群</h2>
        <small>北京时间 · 仅超级管理员可维护</small>
      </div>
      <n-button type="primary" :loading="saving" :disabled="loading || !!failure || busy" @click="save"
        >保存配置</n-button
      >
    </header>
    <p v-if="loading">正在读取配置…</p>
    <n-alert v-else-if="failure" type="error">{{ failure }} <n-button text @click="load">重新加载</n-button></n-alert>
    <template v-else>
      <div class="settings">
        <label
          >企微群机器人 Webhook<n-input
            v-model:value="url"
            type="password"
            :input-props="{ autocomplete: 'off' }"
            :placeholder="config ? config.webhookMasked + '（留空不变）' : '粘贴本店管理群机器人地址'"
        /></label>
        <n-checkbox v-model:checked="enabled">启用管理群</n-checkbox
        ><n-checkbox v-model:checked="scheduled">启用定时推送</n-checkbox>
      </div>
      <small
        >{{
          enabled && scheduled
            ? '保存后生效，今天已到发送时间的报表可能立即推送。'
            : '定时推送已暂停。仅启用管理群时可手动发送。'
        }}
        自动发送失败后，间隔 5 分钟、15 分钟各重试一次。</small
      >
      <div v-for="r in reports" :key="r.type" class="report">
        <div>
          <strong>{{ r.title }}</strong
          ><small>{{ r.detail }}</small>
        </div>
        <n-checkbox v-model:checked="flags[r.flag]" :disabled="!scheduled || !enabled">自动推送</n-checkbox>
        <label v-if="r.type === 'DAY'">每天 <input type="time" aria-label="日报发送时间" v-model="time" /></label
        ><span v-else>{{ r.time }}</span>
        <n-button secondary :disabled="busy || saving" @click="open(r)">预览与发送</n-button>
      </div>
      <h3>最近推送 <n-button text type="primary" :disabled="busy" @click="refreshLogs">刷新记录</n-button></h3>
      <p v-if="!config?.pushLogs.length">暂无本店管理群推送记录</p>
      <div v-for="log in config?.pushLogs" :key="log.id" class="log">
        <strong>{{ reports.find((r) => r.type === log.reportType)?.title }} · {{ log.reportMonth }}</strong>
        <span>{{ log.requestedBy ? '手动' : '自动' }} · 第 {{ log.attempts }} 次</span>
        <span>{{ dateTime(log.sentAt || log.createdAt) }}</span>
        <span :class="log.status">{{
          log.status === 'SUCCESS' ? '发送成功' : log.status === 'FAILED' ? '发送失败' : '发送中'
        }}</span>
        <small v-if="log.errorMessage"
          >{{ log.errorMessage }} {{ log.retryAt ? ' · 下次重试 ' + dateTime(log.retryAt) : '' }}</small
        >
      </div>
    </template>
    <n-modal
      :show="!!current"
      preset="card"
      :title="storeName + ' · ' + current?.title"
      style="--bc-modal-width: 760px"
      :closable="!sending"
      :mask-closable="false"
      :close-on-esc="!sending"
      @update:show="close"
    >
      <div class="preview">
        <div class="tools">
          <label
            >{{ current?.type === 'MONTH' ? '报表月份' : current?.type === 'WEEK' ? '选择周内任一天' : '报表日期' }}
            <input
              :type="current?.type === 'MONTH' ? 'month' : 'date'"
              v-model="period"
              :disabled="busy"
              @input="preview = null"
          /></label>
          <n-button :disabled="busy" @click="showPreview()">预览指定周期</n-button
          ><n-button
            :disabled="busy"
            @click="
              period = '';
              showPreview();
            "
            >最近完整周期</n-button
          >
        </div>
        <p v-if="previewing">正在生成预览…</p>
        <n-alert v-if="problem" type="error">{{ problem }}</n-alert>
        <template v-if="preview">
          <small
            >{{ current?.type === 'WEEK' ? '周日起始日' : '统计周期' }} {{ preview.period }} ·
            {{ preview.destination || '请先保存并启用本店管理群' }}
          </small>
          <img :src="preview.image" :alt="current?.title + '预览'" />
        </template>
      </div>
      <template #footer
        ><div class="tools end">
          <n-button :disabled="sending" @click="close">关闭</n-button>
          <n-button type="primary" :disabled="!preview?.destination || busy" :loading="sending" @click="confirm">{{
            period ? '补发此期' : '立即发送'
          }}</n-button>
        </div></template
      >
    </n-modal>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { useDialog, useMessage } from 'naive-ui';
import {
  getV2WecomWebhooks,
  createV2WecomWebhook,
  updateV2WecomWebhook,
  previewManagement,
  sendManagement,
  type ManagementPreview,
  type V2WecomWebhookConfig
} from '@/api/v2-operations';
const props = defineProps<{ storeId: string; storeName: string }>();
const reports = [
  { type: 'DAY', title: '日报', flag: 'dailyEnabled', detail: '昨日交班数据', time: '' },
  { type: 'WEEK', title: '周报', flag: 'weeklyEnabled', detail: '周日至周六完整周期', time: '每周日 12:00' },
  { type: 'MONTH', title: '月报', flag: 'monthlyEnabled', detail: '上个自然月', time: '每月 1 日 12:00' }
] as const;
type Row = (typeof reports)[number];
const config = ref<V2WecomWebhookConfig>(),
  url = ref(''),
  enabled = ref(true),
  scheduled = ref(false),
  time = ref('10:00');
const flags = ref({ dailyEnabled: true, weeklyEnabled: true, monthlyEnabled: true });
const loading = ref(true),
  saving = ref(false),
  failure = ref(''),
  problem = ref(''),
  current = ref<Row>(),
  period = ref(''),
  preview = ref<ManagementPreview | null>(null),
  sending = ref(false),
  previewing = ref(false);
const busy = computed(() => sending.value || previewing.value);
const message = useMessage(),
  dialogs = useDialog();
const dateTime = (s: string) => new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
let seq = 0,
  alive = true;
onBeforeUnmount(() => {
  alive = false;
  seq++;
});
async function fetchConfig() {
  return (await getV2WecomWebhooks(props.storeId)).find((c) => c.id === 'management-' + props.storeId);
}
async function load() {
  loading.value = true;
  failure.value = '';
  try {
    const c = await fetchConfig();
    config.value = c;
    enabled.value = c?.enabled ?? true;
    scheduled.value = c?.scheduleEnabled ?? false;
    time.value = c?.scheduleTime ?? '10:00';
    url.value = '';
    for (const r of reports) flags.value[r.flag] = c?.[r.flag] ?? true;
  } catch (e) {
    failure.value = (e as Error).message || '配置读取失败';
  } finally {
    loading.value = false;
  }
}
onMounted(load);
async function refreshLogs() {
  try {
    const next = await fetchConfig();
    if (config.value) config.value.pushLogs = next?.pushLogs ?? [];
  } catch {
    message.error('读取推送记录失败');
  }
}
async function save() {
  if (saving.value) return;
  if (!config.value && !url.value.trim()) return message.error('请填写企微群机器人 Webhook');
  if (!time.value) return message.error('请填写日报发送时间');
  if (scheduled.value && !Object.values(flags.value).some(Boolean))
    return message.error('请选择需要自动发送的报表，或关闭定时推送');
  saving.value = true;
  const body = {
    name: config.value?.name || (props.storeName + '管理群').slice(0, 80),
    storeIds: [props.storeId],
    reportType: 'MANAGEMENT',
    enabled: enabled.value,
    scheduleEnabled: scheduled.value,
    scheduleTime: time.value,
    webhookUrl: url.value.trim() || undefined,
    ...flags.value
  };
  try {
    if (config.value) await updateV2WecomWebhook(config.value.id, body);
    else await createV2WecomWebhook(body);
    message.success('本店配置已保存');
    await load();
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    saving.value = false;
  }
}
function close() {
  if (sending.value) return;
  seq++;
  previewing.value = false;
  current.value = undefined;
  preview.value = null;
  problem.value = '';
}
function open(r: Row) {
  if (url.value || enabled.value !== (config.value?.enabled ?? true)) return message.warning('请先保存管理群变更');
  current.value = r;
  period.value = '';
  void showPreview();
}
async function showPreview() {
  if (!current.value || busy.value) return;
  const n = ++seq;
  preview.value = null;
  problem.value = '';
  previewing.value = true;
  try {
    const data = await previewManagement(props.storeId, current.value.type, period.value || undefined);
    if (n === seq) preview.value = data;
  } catch (e) {
    if (n === seq) problem.value = (e as Error).message;
  } finally {
    if (n === seq) previewing.value = false;
  }
}
function confirm() {
  const item = preview.value;
  if (!item?.destination || sending.value) return;
  dialogs.warning({
    title: '确认发送' + current.value?.title + '？',
    content: props.storeName + ' · ' + item.period + ' 将发送到 ' + item.destination + '。已发送过的周期会再次推送。',
    positiveText: '确认发送',
    negativeText: '取消',
    onPositiveClick: async () => {
      if (!alive || sending.value || preview.value !== item) return;
      sending.value = true;
      try {
        await sendManagement(props.storeId, item.token);
        message.success('企微已接收报表');
        sending.value = false;
        close();
      } catch (e) {
        problem.value = (e as Error).message;
        preview.value = null;
      } finally {
        sending.value = false;
        await refreshLogs();
      }
    }
  });
}
</script>
<style scoped>
.delivery,
.preview,
label {
  display: grid;
  gap: 12px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.delivery {
  padding: 16px 0;
  color: var(--bc-text);
}
header,
.settings,
.tools,
h3 {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
header,
h3 {
  justify-content: space-between;
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 16px;
  margin-top: 12px;
}
.settings label {
  flex: 1 1 320px;
}
.settings {
  align-items: flex-end;
}
.settings .n-checkbox {
  padding-bottom: 8px;
}
small {
  display: block;
  color: var(--bc-muted);
  overflow-wrap: anywhere;
}
.report,
.log {
  display: grid;
  align-items: center;
  gap: 14px;
  grid-template-columns: 1fr 1fr 1fr auto;
  padding: 14px 16px;
  border: 1px solid var(--bc-border);
  border-radius: 12px;
}
.report label,
.tools label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.log {
  border: 0;
  border-radius: 0;
  border-top: 1px solid var(--bc-border);
  padding: 10px 0;
}
.log small {
  grid-column: 1/-1;
  color: #993b21;
}
.SUCCESS {
  color: #047857;
}
.FAILED {
  color: #b42318;
}
input {
  font: inherit;
  color: inherit;
  border: 1px solid var(--bc-border);
  background: var(--bc-surface);
  padding: 8px;
  border-radius: 8px;
  max-width: 100%;
  box-sizing: border-box;
}
.preview {
  overflow: auto;
  max-height: calc(100dvh - 210px);
}
img {
  width: 100%;
  height: auto;
}
.end {
  justify-content: flex-end;
}
@media (max-width: 900px) {
  .report,
  .log {
    grid-template-columns: 1fr 1fr;
  }
}
@media (max-width: 520px) {
  .report,
  .log {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
