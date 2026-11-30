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
  <section class="space-y-4" aria-label="壁纸管理">
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert v-if="feedback" type="success">{{ feedback }}</n-alert>
    <div class="wallpaper-layout">
      <n-card size="small" title="壁纸素材">
        <n-space vertical>
          <n-input
            v-model:value="name"
            maxlength="100"
            placeholder="壁纸名称"
            aria-label="壁纸名称"
          />
          <label
            >选择 JPG 或 PNG，最大 8 MB
            <input
              ref="input"
              type="file"
              accept="image/jpeg,image/png"
              @change="chooseFile"
            />
          </label>
          <n-button :disabled="busy || !file || !name.trim()" @click="upload"
            >上传壁纸</n-button
          >
          <NSelect
            v-model:value="selected"
            :options="
              assets.map((item) => ({ label: item.name, value: item.id }))
            "
            placeholder="选择壁纸"
          />
          <img
            v-if="preview"
            :src="preview"
            :alt="asset?.name ?? '壁纸预览'"
            class="wallpaper-preview"
          />
          <span v-if="asset"
            >{{ asset.width }} × {{ asset.height }} ·
            {{ Math.ceil(asset.bytes / 1024) }} KB</span
          >
        </n-space>
      </n-card>

      <n-card size="small" title="发布范围">
        <n-space vertical>
          <NSelect
            v-model:value="storeId"
            :options="
              stores.map(({ name: label, id: value }) => ({ label, value }))
            "
            placeholder="选择门店"
          />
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
          />
          <n-space>
            <n-button
              type="primary"
              :disabled="
                busy ||
                !storeId ||
                !selected ||
                (scope === 'seats' && !terminalIds.length)
              "
              @click="publish(false)"
              >发布壁纸</n-button
            >
            <n-button
              :disabled="
                busy || !storeId || (scope === 'seats' && !terminalIds.length)
              "
              @click="publish(true)"
              >恢复上一张</n-button
            >
          </n-space>
        </n-space>
      </n-card>
    </div>
    <n-card size="small" title="机位应用结果">
      <n-empty v-if="!terminals.length" description="该门店暂无机位" />
      <div v-else class="wallpaper-seats">
        <div v-for="terminal in terminals" :key="terminal.id">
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
    </n-card>
  </section>
</template>

<style scoped>
.wallpaper-layout,
.wallpaper-seats {
  display: grid;
  gap: 12px;
}
.wallpaper-layout {
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
}
.wallpaper-seats {
  grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr));
}
.wallpaper-seats > div {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  border-bottom: 1px solid #e6e9ed;
  padding-bottom: 7px;
}
.wallpaper-preview {
  display: block;
  width: 100%;
  max-height: 280px;
  object-fit: contain;
  border-radius: 6px;
  background: #f6f8fa;
}
label input {
  display: block;
  max-width: 100%;
}
</style>
