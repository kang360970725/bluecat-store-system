<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { request } from '@/api/http';
import { NSelect } from '@/components/Select';

type Entry = { title: string; body: string; start: string; end: string };
type Store = {
  id: string;
  name: string;
  deviceTerminals: {
    id: string;
    seat: string;
    enabled: boolean;
    deviceId?: string | null;
  }[];
};
type Saved = { entries: Entry[]; terminalIds: string[]; updatedAt: string };

const props = defineProps<{ stores: Store[]; defaultStore: string | null }>();
const storeId = ref(props.defaultStore);
const entries = ref<Entry[]>([]);
const scope = ref<'seats' | 'store'>('seats');
const terminalIds = ref<string[]>([]);
const selected = ref(0);
const saved = ref<Saved | null>(null);
const busy = ref(false);
const loading = ref(false);
const loaded = ref(false);
const error = ref('');
const feedback = ref('');
const store = computed(() =>
  props.stores.find((item) => item.id === storeId.value)
);
const seats = computed(
  () =>
    store.value?.deviceTerminals
      .filter((item) => item.enabled && item.deviceId)
      .map((item) => ({ label: item.seat, value: item.id })) ?? []
);
const targetCount = computed(() =>
  scope.value === 'store' ? seats.value.length : terminalIds.value.length
);
const current = computed(() =>
  loaded.value ? entries.value[selected.value] : undefined
);
const endpoint = (id: string) =>
  `/v2/device-monitor/stores/${encodeURIComponent(id)}/announcements`;
let requestId = 0;

function localDate(date: Date) {
  return new Date(+date - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}
function addEntry() {
  const now = new Date();
  entries.value.push({
    title: '',
    body: '',
    start: localDate(now),
    end: localDate(new Date(+now + 86400_000))
  });
  selected.value = entries.value.length - 1;
}
function load(record: Saved | null) {
  saved.value = record;
  scope.value =
    record?.entries.length && !record.terminalIds.length ? 'store' : 'seats';
  terminalIds.value = record?.terminalIds ?? [];
  entries.value =
    record?.entries.map((item) => ({
      ...item,
      start: localDate(new Date(item.start)),
      end: localDate(new Date(item.end))
    })) ?? [];
  selected.value = 0;
  if (!entries.value.length) addEntry();
}

watch(
  () => props.stores,
  (stores) => {
    if (!stores.some((item) => item.id === storeId.value))
      storeId.value = stores[0]?.id ?? null;
  },
  { immediate: true }
);
async function fetchAnnouncements(id: string | null) {
  const active = ++requestId;
  error.value = feedback.value = '';
  loaded.value = false;
  load(null);
  if (!id) {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const result = await request<Saved | null>(endpoint(id));
    if (requestId === active) {
      load(result);
      loaded.value = true;
    }
  } catch (err) {
    if (requestId === active) error.value = (err as Error).message;
  } finally {
    if (requestId === active) loading.value = false;
  }
}
watch(storeId, fetchAnnouncements, { immediate: true });

async function save(restore: boolean) {
  const id = storeId.value;
  if (!id || busy.value || !loaded.value || (!restore && !targetCount.value))
    return;
  if (restore && !window.confirm('撤回该门店当前的桌面公告？')) return;
  error.value = feedback.value = '';
  busy.value = true;
  try {
    const payload = restore
      ? []
      : entries.value.map((item) => {
          if (!item.title.trim() || !item.body.trim())
            throw new Error('请填写每条公告的标题和正文');
          const start = new Date(item.start);
          const end = new Date(item.end);
          if (
            !Number.isFinite(+start) ||
            !Number.isFinite(+end) ||
            end <= start
          )
            throw new Error('每条公告的结束时间必须晚于开始时间');
          return {
            title: item.title.trim(),
            body: item.body.trim(),
            start: start.toISOString(),
            end: end.toISOString()
          };
        });
    const result = await request<Saved>(endpoint(id), {
      method: 'PUT',
      body: JSON.stringify({
        entries: payload,
        allStore: !restore && scope.value === 'store',
        terminalIds:
          !restore && scope.value === 'seats' ? terminalIds.value : []
      })
    });
    if (storeId.value === id) {
      load(result);
      feedback.value = restore
        ? '公告已撤回'
        : '公告已保存，在线终端将在下次通信时获取';
    }
  } catch (err) {
    if (storeId.value === id) error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="announcement-workspace" aria-label="桌面公告">
    <header>
      <h2>桌面公告</h2>
      <p>每家门店最多 4 条，终端在桌面轮播当前有效的公告</p>
    </header>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert v-if="feedback" type="success">{{ feedback }}</n-alert>
    <div class="announcement-layout">
      <section class="announcement-panel">
        <div class="announcement-toolbar">
          <h3>公告内容</h3>
          <n-button
            size="small"
            secondary
            :disabled="entries.length >= 4 || !loaded || busy"
            @click="addEntry"
            >添加一条</n-button
          >
        </div>
        <div v-if="entries.length > 1" class="entry-tabs" aria-label="切换公告">
          <n-button
            v-for="(item, index) in entries"
            :key="index"
            size="small"
            :type="selected === index ? 'primary' : 'default'"
            :aria-pressed="selected === index"
            @click="selected = index"
            >{{ item.title || `公告 ${index + 1}` }}</n-button
          >
        </div>
        <n-spin v-if="loading" size="small" aria-label="加载门店公告" />
        <n-button
          v-else-if="storeId && !loaded"
          secondary
          @click="fetchAnnouncements(storeId)"
          >重新加载</n-button
        >
        <template v-else-if="loaded && current">
          <label
            >标题
            <n-input
              v-model:value="current.title"
              maxlength="48"
              show-count
              placeholder="例如 周末开黑活动"
              aria-label="公告标题"
            />
          </label>
          <label
            >正文
            <n-input
              v-model:value="current.body"
              type="textarea"
              :rows="3"
              maxlength="120"
              show-count
              aria-label="公告正文"
            />
          </label>
          <div class="timing">
            <label
              >开始时间 <input v-model="current.start" type="datetime-local"
            /></label>
            <label
              >结束时间 <input v-model="current.end" type="datetime-local"
            /></label>
          </div>
          <small>时间使用当前浏览器时区</small>
          <n-button
            v-if="entries.length > 1"
            text
            @click="
              entries.splice(selected, 1);
              selected = Math.max(0, selected - 1);
            "
            >移除此条</n-button
          >
        </template>
      </section>
      <div class="aside">
        <section class="announcement-panel">
          <h3>桌面预览</h3>
          <div class="desktop-preview">
            <article>
              <small>门店公告</small>
              <strong>{{ current?.title || '公告标题' }}</strong>
              <p>{{ current?.body || '公告正文会显示在这里' }}</p>
            </article>
          </div>
        </section>
        <section class="announcement-panel">
          <h3>发布范围</h3>
          <NSelect
            v-model:value="storeId"
            :options="
              stores.map(({ id: value, name: label }) => ({ label, value }))
            "
            aria-label="公告门店"
            placeholder="选择营业门店"
            :disabled="busy"
          />
          <n-radio-group v-model:value="scope">
            <n-radio-button value="seats">指定机位</n-radio-button>
            <n-radio-button value="store">整店</n-radio-button>
          </n-radio-group>
          <NSelect
            v-if="scope === 'seats'"
            v-model:value="terminalIds"
            :options="seats"
            multiple
            aria-label="公告机位"
            placeholder="选择已配对机位"
          />
          <small>当前选择 {{ targetCount }} 台机位</small>
          <div class="release-actions">
            <n-button
              :disabled="!saved?.entries.length || busy || loading"
              @click="save(true)"
              >撤回公告</n-button
            >
            <n-button
              type="primary"
              :disabled="!targetCount || busy || !loaded"
              @click="save(false)"
              >发布公告</n-button
            >
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.announcement-workspace {
  width: 100%;
  max-width: 1200px;
  margin-inline: auto;
  display: grid;
  gap: 16px;
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 23px;
  line-height: 1.3;
}
h3 {
  font-size: 15px;
  font-weight: 650;
}
header p,
small {
  color: #53657e;
  font-size: 13px;
}
header p {
  margin-top: 4px;
}
.announcement-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 400px);
  gap: 16px;
  align-items: start;
}
.announcement-panel,
.aside,
label {
  min-width: 0;
  display: grid;
  gap: 12px;
}
.announcement-panel {
  background: var(--bc-surface, #fff);
  border: 1px solid var(--bc-border, #dfe7f1);
  border-radius: 14px;
  padding: 16px;
}
.announcement-toolbar,
.entry-tabs,
.release-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.announcement-toolbar {
  justify-content: space-between;
}
label {
  gap: 5px;
  font-size: 13px;
}
.timing {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.timing input {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--bc-border, #dfe7f1);
  border-radius: 7px;
  padding: 6px;
  color: inherit;
  font: inherit;
}
.desktop-preview {
  min-height: 158px;
  border-radius: 9px;
  padding: 14px;
  background: #233957;
  display: flex;
  justify-content: flex-end;
}
.desktop-preview article {
  width: min(100%, 300px);
  background: #0d1d33;
  color: #f3f6fb;
  border-left: 3px solid #68acff;
  border-radius: 7px;
  padding: 12px;
  display: grid;
  gap: 5px;
  overflow-wrap: anywhere;
}
.desktop-preview article small {
  color: #9dcaff;
}
.desktop-preview article p {
  font-size: 13px;
  white-space: pre-wrap;
}
@media (max-width: 760px) {
  .announcement-layout {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 450px) {
  .timing {
    grid-template-columns: 1fr;
  }
}
</style>
