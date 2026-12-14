<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { API_BASE_URL, request } from '@/api/http';
import { NSelect } from '@/components/Select';
import { useAuthStore } from '@/stores/auth';

type Entry = {
  title: string;
  body: string;
  start: string;
  end: string;
  imageId?: string;
};
type Format = 'text' | 'image' | 'mixed';
type DraftEntry = Entry & { format: Format };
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
const auth = useAuthStore();
const draftKey = `bluecat.deviceAdsDraft.${auth.user?.id ?? 'local'}`;
const imagesPath = '/v2/device-monitor/announcements/images';
const entries = ref<DraftEntry[]>(restoreDraft());
const selected = ref(0);
const storeId = ref(props.defaultStore);
const scope = ref<'seats' | 'store'>('seats');
const terminalIds = ref<string[]>([]);
const saved = ref<Saved | null>(null);
const busy = ref(false);
const uploading = ref(false);
const loading = ref(false);
const loaded = ref(false);
const error = ref('');
const imageError = ref('');
const feedback = ref('');
const preview = ref('');
const fileInput = ref<HTMLInputElement>();
const current = computed(() => entries.value[selected.value]);
const visibleImage = computed(() =>
  current.value?.format !== 'text' ? current.value?.imageId : undefined
);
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
const endpoint = (id: string) =>
  `/v2/device-monitor/stores/${encodeURIComponent(id)}/announcements`;
let requestId = 0;

function restoreDraft() {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(draftKey) ?? '[]');
    if (Array.isArray(data) && data.length <= 4) return data as DraftEntry[];
  } catch {
    // The editor remains usable when browser storage is unavailable.
  }
  return [];
}
function localDate(date: Date) {
  return new Date(+date - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}
function addEntry() {
  const now = new Date();
  entries.value.push({
    format: 'text',
    title: '',
    body: '',
    start: localDate(now),
    end: localDate(new Date(+now + 86400_000))
  });
  selected.value = entries.value.length - 1;
}
if (!entries.value.length) addEntry();
watch(
  entries,
  (value) => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(value));
    } catch {
      /* Ignore unavailable storage. */
    }
  },
  { deep: true, flush: 'sync' }
);

function loadPublished() {
  if (!saved.value?.entries.length || uploading.value) return;
  if (
    entries.value.some(
      ({ title, body, imageId }) => title || body || imageId
    ) &&
    !window.confirm('用该门店已发布的广告替换左侧草稿？')
  )
    return;
  entries.value = saved.value.entries.map((entry) => ({
    ...entry,
    format: !entry.imageId
      ? 'text'
      : entry.title || entry.body
        ? 'mixed'
        : 'image',
    start: localDate(new Date(entry.start)),
    end: localDate(new Date(entry.end))
  }));
  selected.value = 0;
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
  saved.value = null;
  terminalIds.value = [];
  scope.value = 'seats';
  if (!id) {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const result = await request<Saved | null>(endpoint(id));
    if (requestId === active) {
      saved.value = result;
      scope.value =
        result?.entries.length && !result.terminalIds.length
          ? 'store'
          : 'seats';
      terminalIds.value = result?.terminalIds ?? [];
      loaded.value = true;
    }
  } catch (err) {
    if (requestId === active) error.value = (err as Error).message;
  } finally {
    if (requestId === active) loading.value = false;
  }
}
watch(storeId, fetchAnnouncements, { immediate: true });

let generation = 0;
watch(
  visibleImage,
  async (id, _old, cleanup) => {
    const active = ++generation;
    if (preview.value) URL.revokeObjectURL(preview.value);
    preview.value = '';
    if (!id) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    try {
      const result = await fetch(
        `${API_BASE_URL}${imagesPath}/${encodeURIComponent(id)}/preview`,
        {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${auth.accessToken}` }
        }
      );
      if (!result.ok) throw new Error('图片预览加载失败');
      const blob = await result.blob();
      if (generation === active) preview.value = URL.createObjectURL(blob);
    } catch (err) {
      if (generation === active && !controller.signal.aborted)
        imageError.value = (err as Error).message;
    }
  },
  { immediate: true }
);
onUnmounted(() => {
  ++generation;
  if (preview.value) URL.revokeObjectURL(preview.value);
});

async function uploadImage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const entry = current.value;
  if (!entry || !file || uploading.value) return;
  imageError.value = '';
  uploading.value = true;
  try {
    const form = new FormData();
    form.set('name', file.name.slice(0, 100));
    form.set('image', file);
    const result = await request<{ id: string }>(imagesPath, {
      method: 'POST',
      body: form
    });
    entry.imageId = result.id;
  } catch (err) {
    imageError.value = (err as Error).message;
  } finally {
    uploading.value = false;
  }
}

async function save(restore: boolean) {
  const id = storeId.value;
  if (
    !id ||
    busy.value ||
    !loaded.value ||
    (!restore && (!targetCount.value || uploading.value))
  )
    return;
  if (restore && !window.confirm('撤回该门店当前投放的广告？')) return;
  if (
    !restore &&
    saved.value?.entries.length &&
    !window.confirm('用当前草稿替换该门店正在投放的广告？')
  )
    return;
  error.value = feedback.value = '';
  busy.value = true;
  try {
    const payload = restore
      ? []
      : entries.value.map((item) => {
          const title = item.format === 'image' ? '' : item.title.trim();
          const body = item.format === 'image' ? '' : item.body.trim();
          if (item.format !== 'image' && (!title || !body))
            throw new Error('请填写文字或图文广告的标题和正文');
          if (item.format !== 'text' && !item.imageId)
            throw new Error('请先上传广告图片');
          const start = new Date(item.start);
          const end = new Date(item.end);
          if (
            !Number.isFinite(+start) ||
            !Number.isFinite(+end) ||
            end <= start
          )
            throw new Error('每条广告的结束时间必须晚于开始时间');
          return {
            title,
            body,
            start: start.toISOString(),
            end: end.toISOString(),
            ...(item.format !== 'text' ? { imageId: item.imageId } : {})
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
      saved.value = result;
      feedback.value = restore
        ? '已撤回投放，草稿仍保留'
        : '广告已发布，在线终端将在下次通信时获取';
    }
  } catch (err) {
    if (storeId.value === id) error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="announcement-workspace" aria-label="桌面广告">
    <header>
      <h2>桌面广告</h2>
      <p>每家门店最多投放 4 条，可轮播文字、图片或图文广告</p>
    </header>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert v-if="feedback" type="success">{{ feedback }}</n-alert>
    <div class="announcement-layout">
      <section class="announcement-panel">
        <div class="announcement-toolbar">
          <h3>广告内容</h3>
          <n-button
            size="small"
            secondary
            :disabled="entries.length >= 4 || busy"
            @click="addEntry"
            >添加一条</n-button
          >
        </div>
        <div v-if="entries.length > 1" class="entry-tabs" aria-label="切换广告">
          <n-button
            v-for="(item, index) in entries"
            :key="index"
            size="small"
            :type="selected === index ? 'primary' : 'default'"
            :aria-pressed="selected === index"
            @click="selected = index"
            >{{ item.title || `广告 ${index + 1}` }}</n-button
          >
        </div>
        <template v-if="current">
          <n-radio-group v-model:value="current.format" aria-label="广告样式">
            <n-radio-button value="text">文字</n-radio-button>
            <n-radio-button value="image">图片</n-radio-button>
            <n-radio-button value="mixed">图文</n-radio-button>
          </n-radio-group>
          <div v-if="current.format !== 'text'" class="entry-tabs">
            <input
              ref="fileInput"
              type="file"
              hidden
              accept="image/jpeg,image/png"
              @change="uploadImage"
            />
            <n-button
              secondary
              :loading="uploading"
              @click="fileInput?.click()"
              >{{ current.imageId ? '更换图片' : '选择图片' }}</n-button
            >
            <small>JPG 或 PNG · 最大 8 MB</small>
          </div>
          <n-alert v-if="imageError" type="error">{{ imageError }}</n-alert>
          <label v-if="current.format !== 'image'"
            >标题
            <n-input
              v-model:value="current.title"
              maxlength="48"
              show-count
              placeholder="例如 周末开黑活动"
              aria-label="广告标题"
            />
          </label>
          <label v-if="current.format !== 'image'"
            >正文
            <n-input
              v-model:value="current.body"
              type="textarea"
              :rows="3"
              maxlength="120"
              show-count
              aria-label="广告正文"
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
            :disabled="uploading"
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
            <article :data-format="current?.format">
              <img v-if="preview" :src="preview" alt="广告图片预览" />
              <small v-else-if="current?.format !== 'text'"
                >选择图片后预览</small
              >
              <div v-if="current?.format !== 'image'" class="preview-copy">
                <strong>{{ current?.title || '广告标题' }}</strong>
                <p>{{ current?.body || '广告正文' }}</p>
              </div>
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
            aria-label="广告门店"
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
            aria-label="广告机位"
            placeholder="选择已配对机位"
          />
          <small>当前选择 {{ targetCount }} 台机位。切换门店会保留草稿。</small>
          <n-spin v-if="loading" size="small" aria-label="加载门店投放设置" />
          <n-button
            v-else-if="storeId && !loaded"
            secondary
            @click="fetchAnnouncements(storeId)"
            >重新加载投放设置</n-button
          >
          <n-button
            v-else-if="saved?.entries.length"
            text
            :disabled="uploading || busy"
            @click="loadPublished"
          >
            载入该店已发布内容
          </n-button>
          <div class="release-actions">
            <n-button
              :disabled="!saved?.entries.length || busy || loading"
              @click="save(true)"
              >撤回投放</n-button
            >
            <n-button
              type="primary"
              :disabled="!targetCount || busy || !loaded || uploading"
              @click="save(false)"
              >发布广告</n-button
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
.desktop-preview img {
  width: 100%;
  max-height: 168px;
  object-fit: contain;
  background: #0d1d33;
  border-radius: 4px;
}
.desktop-preview article[data-format='mixed'] {
  grid-template-columns: 42% minmax(0, 1fr);
  gap: 10px;
  align-items: center;
}
.preview-copy {
  min-width: 0;
  display: grid;
  gap: 5px;
}
.preview-copy strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desktop-preview article[data-format='image'] {
  padding: 5px;
  border-left: 0;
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
