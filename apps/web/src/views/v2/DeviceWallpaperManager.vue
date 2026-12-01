<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { API_BASE_URL, request } from '@/api/http';
import { NSelect } from '@/components/Select';
import { useAuthStore } from '@/stores/auth';

type Seat = {
  id: string;
  seat: string;
  enabled: boolean;
  deviceId?: string | null;
  wallpaperId?: string | null;
  wallpaperStatus?: string | null;
};
type Store = { id: string; name: string; deviceTerminals: Seat[] };
type Asset = {
  id: string;
  name: string;
  width: number;
  height: number;
  bytes: number;
  createdAt: string;
};
const props = defineProps<{ stores: Store[]; defaultStore: string | null }>();
const emit = defineEmits<{ refresh: [] }>();
const base = '/v2/device-monitor/wallpapers';
const auth = useAuthStore();
const assets = ref<Asset[]>([]);
const selected = ref<string | null>(null);
const storeId = ref(props.defaultStore);
const scope = ref<'seats' | 'store'>('seats');
const terminalIds = ref<string[]>([]);
const file = ref<File>();
const input = ref<HTMLInputElement>();
const name = ref('');
const busy = ref(false);
const error = ref('');
const feedback = ref('');
const preview = ref('');
let previewGeneration = 0;
const terminals = computed(
  () =>
    props.stores.find((store) => store.id === storeId.value)?.deviceTerminals ??
    []
);
const seats = computed(() =>
  terminals.value
    .filter(({ enabled, deviceId }) => enabled && deviceId)
    .map(({ id, seat }) => ({ value: id, label: seat }))
);
const asset = computed(() =>
  assets.value.find(({ id }) => id === selected.value)
);
const stateLabels: Record<string, string> = {
  pending: '待下发',
  waiting: '待登录桌面',
  applied: '已应用',
  failed: '应用失败'
};

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = feedback.value = '';
  try {
    await action();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

function chooseFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0];
  if (file.value && !name.value.trim())
    name.value = file.value.name.replace(/\.[^.]+$/, '').slice(0, 100);
}

function upload() {
  const image = file.value;
  if (!image || !name.value.trim()) return;
  void run(async () => {
    const form = new FormData();
    form.set('name', name.value.trim());
    form.set('image', image);
    const result = await request<Asset>(base, { method: 'POST', body: form });
    assets.value.unshift(result);
    selected.value = result.id;
    file.value = undefined;
    name.value = '';
    if (input.value) input.value.value = '';
    feedback.value = '壁纸已上传';
  });
}

function publish(restore: boolean) {
  const target = storeId.value;
  if (
    !target ||
    (!restore && !selected.value) ||
    (scope.value === 'seats' && !terminalIds.value.length)
  )
    return;
  const range = scope.value === 'store' ? '该门店全部已配对机位' : '所选机位';
  if (
    !window.confirm(
      restore ? `为${range}恢复上一张壁纸？` : `向${range}发布当前壁纸？`
    )
  )
    return;
  void run(async () => {
    const result = await request<{ affected: number }>(
      `${base}/stores/${encodeURIComponent(target)}/${restore ? 'restore' : 'publish'}`,
      {
        method: 'POST',
        body: JSON.stringify({
          allStore: scope.value === 'store',
          terminalIds: scope.value === 'seats' ? terminalIds.value : [],
          wallpaperId: selected.value
        })
      }
    );
    feedback.value = `已为 ${result.affected} 台机位提交${restore ? '恢复' : '发布'}任务`;
    emit('refresh');
  });
}

watch(storeId, () => {
  terminalIds.value = [];
  scope.value = 'seats';
});
watch(
  () => props.stores,
  (stores) => {
    if (!stores.some(({ id }) => id === storeId.value))
      storeId.value = stores[0]?.id ?? null;
  },
  { immediate: true }
);
watch(selected, async (id) => {
  const generation = ++previewGeneration;
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = '';
  if (!id) return;
  try {
    const response = await fetch(
      `${API_BASE_URL}${base}/${encodeURIComponent(id)}/preview`,
      {
        headers: { Authorization: `Bearer ${auth.accessToken}` }
      }
    );
    if (!response.ok) throw new Error('壁纸预览加载失败');
    const image = await response.blob();
    if (generation === previewGeneration)
      preview.value = URL.createObjectURL(image);
  } catch (err) {
    if (generation === previewGeneration) error.value = (err as Error).message;
  }
});
onMounted(
  () =>
    void run(async () => {
      assets.value = await request<Asset[]>(base);
      selected.value = assets.value[0]?.id ?? null;
    })
);
onUnmounted(() => {
  ++previewGeneration;
  if (preview.value) URL.revokeObjectURL(preview.value);
});
</script>

<template>
  <section class="wallpaper-workspace" aria-label="壁纸管理">
    <div class="workspace-heading">
      <div>
        <h2>壁纸管理</h2>
        <p>预览壁纸并发布到指定机位或整店</p>
      </div>
      <n-button secondary @click="input?.click()">选择图片</n-button>
    </div>

    <input
      ref="input"
      type="file"
      accept="image/jpeg,image/png"
      hidden
      @change="chooseFile"
    />
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert v-if="feedback" type="success">{{ feedback }}</n-alert>

    <div v-if="file" class="upload-row">
      <div class="upload-file">
        <strong>{{ file.name }}</strong>
        <small>JPG 或 PNG · 最大 8 MB</small>
      </div>
      <n-input
        v-model:value="name"
        maxlength="100"
        placeholder="壁纸名称"
        aria-label="壁纸名称"
      />
      <n-button type="primary" :disabled="busy || !name.trim()" @click="upload"
        >上传壁纸</n-button
      >
    </div>

    <div class="workspace-layout">
      <section class="preview-panel" aria-label="壁纸预览">
        <header>
          <div>
            <h3>壁纸素材</h3>
            <p v-if="asset">
              {{ asset.width }} × {{ asset.height }} ·
              {{ Math.ceil(asset.bytes / 1024) }} KB
            </p>
            <p v-else>支持 JPG 和 PNG，单张最大 8 MB</p>
          </div>
          <NSelect
            v-model:value="selected"
            :options="
              assets.map((item) => ({ label: item.name, value: item.id }))
            "
            placeholder="选择壁纸"
            aria-label="壁纸素材"
          />
        </header>
        <div class="preview-stage">
          <img
            v-if="preview"
            :src="preview"
            :alt="asset?.name ?? '壁纸预览'"
            decoding="async"
          />
          <n-empty
            v-else
            :description="asset ? '正在加载预览' : '选择或上传一张壁纸'"
          />
        </div>
      </section>

      <div class="release-column">
        <section class="release-panel" aria-label="发布范围">
          <h3>发布范围</h3>
          <div class="field">
            <label>营业门店</label>
            <NSelect
              v-model:value="storeId"
              :options="
                stores.map(({ name: label, id: value }) => ({ label, value }))
              "
              placeholder="选择门店"
              aria-label="营业门店"
            />
          </div>
          <n-radio-group v-model:value="scope">
            <n-radio-button value="seats">指定机位</n-radio-button>
            <n-radio-button value="store">整店</n-radio-button>
          </n-radio-group>
          <NSelect
            v-if="scope === 'seats'"
            v-model:value="terminalIds"
            multiple
            :options="seats"
            placeholder="选择已配对机位"
            aria-label="发布机位"
          />
          <div class="release-actions">
            <span
              >覆盖
              {{
                scope === 'store' ? seats.length : terminalIds.length
              }}
              台机位</span
            >
            <n-button
              :disabled="
                busy ||
                !storeId ||
                (scope === 'store' ? !seats.length : !terminalIds.length)
              "
              @click="publish(true)"
              >恢复上一张</n-button
            >
            <n-button
              type="primary"
              :disabled="
                busy ||
                !storeId ||
                !selected ||
                (scope === 'store' ? !seats.length : !terminalIds.length)
              "
              @click="publish(false)"
              >发布壁纸</n-button
            >
          </div>
        </section>

        <section class="release-panel seat-results" aria-label="机位应用结果">
          <header>
            <h3>机位应用结果</h3>
            <small
              >{{
                terminals.filter(
                  (item) =>
                    item.enabled &&
                    item.deviceId &&
                    item.wallpaperStatus === 'applied'
                ).length
              }}
              / {{ seats.length }} 已应用</small
            >
          </header>
          <n-empty v-if="!terminals.length" description="该门店暂无机位" />
          <div v-else class="seat-list">
            <div
              v-for="terminal in terminals"
              :key="terminal.id"
              class="seat-row"
            >
              <strong>{{ terminal.seat }}</strong>
              <n-tag
                size="small"
                :type="
                  terminal.enabled &&
                  terminal.deviceId &&
                  terminal.wallpaperStatus === 'applied'
                    ? 'success'
                    : terminal.enabled &&
                        terminal.deviceId &&
                        terminal.wallpaperStatus === 'failed'
                      ? 'error'
                      : 'default'
                "
              >
                {{
                  terminal.enabled && terminal.deviceId
                    ? (stateLabels[terminal.wallpaperStatus ?? ''] ?? '未发布')
                    : '未配对'
                }}
              </n-tag>
            </div>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wallpaper-workspace {
  width: 100%;
  max-width: 1450px;
  margin-inline: auto;
  display: grid;
  gap: 16px;
}
.workspace-heading,
.preview-panel header,
.seat-results header {
  display: flex;
  justify-content: space-between;
  align-items: center;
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
  letter-spacing: -0.02em;
}
h3 {
  font-size: 15px;
  font-weight: 650;
}
p,
small,
.release-actions span {
  color: var(--bc-text-muted, #53657e);
  font-size: 13px;
}
.workspace-heading p,
.preview-panel p {
  margin-top: 4px;
}
.workspace-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(340px, 405px);
  gap: 16px;
  align-items: start;
}
.preview-panel,
.release-panel,
.upload-row {
  border: 1px solid var(--bc-border, #dfe7f1);
  background: var(--bc-surface, #fff);
  border-radius: 14px;
  padding: 16px;
}
.preview-panel header {
  margin-bottom: 13px;
}
.preview-panel header > :last-child {
  width: min(47%, 258px);
}
.preview-stage {
  display: grid;
  place-items: center;
  overflow: hidden;
  aspect-ratio: 16 / 9;
  border-radius: 9px;
  background: #e9eef5;
}
.preview-stage img {
  display: block;
  height: 100%;
  width: 100%;
  object-fit: contain;
  min-height: 0;
}
.release-column,
.release-panel,
.field {
  display: grid;
  min-width: 0;
  gap: 12px;
}
.release-column {
  gap: 14px;
}
.field {
  gap: 6px;
}
.field label {
  color: #394b64;
  font-size: 13px;
  font-weight: 600;
}
.release-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--bc-border, #e5ebf3);
}
.release-actions span {
  margin-right: auto;
}
.seat-list {
  max-height: 278px;
  overflow: auto;
}
.seat-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 37px;
  padding-inline: 4px;
  border-bottom: 1px solid var(--bc-border, #e5ebf3);
}
.upload-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(150px, 280px) auto;
  align-items: center;
  gap: 12px;
}
.upload-file {
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
}
@media (max-width: 900px) {
  .workspace-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 520px) {
  .upload-row {
    grid-template-columns: 1fr;
  }
  .preview-panel header {
    align-items: stretch;
    flex-direction: column;
    gap: 8px;
  }
  .preview-panel header > :last-child {
    width: 100%;
  }
  .release-actions span {
    flex-basis: 100%;
  }
}
</style>
