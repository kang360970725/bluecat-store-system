<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { API_BASE_URL, request } from '@/api/http';
import { useAuthStore } from '@/stores/auth';
import { NSelect } from '@/components/Select';

export interface Placement {
  id: string;
  kind: 'image' | 'video';
  caption: string;
  afterParagraph: number;
}
const props = defineProps<{ body: string; disabled: boolean }>();
const media = defineModel<Placement[]>({ required: true });
const emit = defineEmits<{ uploading: [boolean] }>();
const parts = computed(() =>
  props.body.trim() ? props.body.trim().split(/\n\s*\n/) : []
);
const locations = computed(() => [
  { value: 0, label: '正文前' },
  ...parts.value.map((s, i) => ({
    value: i + 1,
    label: '第 ' + (i + 1) + ' 段后 · ' + s.slice(0, 18)
  }))
]);
const urls = ref<Record<string, string>>({});
const error = ref('');
const progress = ref('');
const preview = ref(false);
const fileInput = ref<HTMLInputElement>();
const auth = useAuthStore();
let closed = false;
function bind(id: string, blob: Blob) {
  if (!closed) urls.value[id] = URL.createObjectURL(blob);
}
async function load(item: Placement) {
  try {
    const resp = await fetch(
      API_BASE_URL + '/v2/learning-bank/media/' + item.id,
      { headers: { Authorization: 'Bearer ' + auth.accessToken } }
    );
    if (!resp.ok) throw Error();
    bind(item.id, await resp.blob());
  } catch {
    error.value = '附件预览失败，请重新打开资料。';
  }
}
async function restore() {
  for (const item of [...media.value])
    if (!closed && item.kind === 'image') await load(item);
}
void restore();
onUnmounted(() => {
  closed = true;
  Object.values(urls.value).forEach((url) => URL.revokeObjectURL(url));
});
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (!files.length || props.disabled) return;
  error.value = '';
  if (files.length + media.value.length > 20) {
    error.value = '每篇最多添加 20 个附件';
    return;
  }
  emit('uploading', true);
  try {
    for (const [i, file] of files.entries()) {
      progress.value = '正在上传 ' + (i + 1) + ' / ' + files.length;
      if (file.size > (file.type === 'video/mp4' ? 18 : 5) * 1024 * 1024)
        throw Error(file.name + ' 超过大小限制');
      const form = new FormData();
      form.append('file', file);
      const item = await request<Placement>('/v2/learning-bank/media', {
        method: 'POST',
        body: form
      });
      item.afterParagraph = parts.value.length;
      media.value = [...media.value, item];
      bind(item.id, file);
    }
  } catch (e) {
    error.value =
      (e as Error).message + '。已上传的附件已保留，请重新选择剩余文件。';
  } finally {
    progress.value = '';
    emit('uploading', false);
  }
}
function move(item: Placement, delta: number) {
  const group = media.value.filter(
    (x) => x.afterParagraph === item.afterParagraph
  );
  const other = group[group.indexOf(item) + delta];
  if (!other) return;
  const a = media.value.indexOf(item),
    b = media.value.indexOf(other);
  const next = media.value.slice();
  next[a] = other;
  next[b] = item;
  media.value = next;
}
const sections = computed(() =>
  locations.value.map(({ value }, i) => ({
    text: parts.value[i - 1],
    items: media.value.filter((x) => x.afterParagraph === value)
  }))
);
</script>
<template>
  <section class="media-editor">
    <div class="tools">
      <strong>图片与视频 · {{ media.length }} / 20</strong>
      <n-button size="small" :disabled="disabled" @click="preview = !preview">{{
        preview ? '继续编辑' : '预览排版'
      }}</n-button>
      <n-button
        v-if="!preview"
        size="small"
        type="primary"
        secondary
        :disabled="disabled || media.length >= 20"
        @click="fileInput?.click()"
        >{{ progress || '添加图片或视频' }}</n-button
      >
    </div>
    <input
      ref="fileInput"
      hidden
      type="file"
      multiple
      accept="image/jpeg,image/png,image/webp,video/mp4"
      @change="upload"
    />
    <p>
      正文用空行分段。图片可多选，每张 ≤ 5 MB。MP4 视频使用 H.264 编码，每段 ≤
      18 MB。
    </p>
    <n-alert v-if="error" type="error">{{ error }}</n-alert>
    <n-alert
      v-if="media.some((x) => x.afterParagraph > parts.length)"
      type="warning"
      >正文段落已减少，请重新选择附件位置。</n-alert
    >
    <div v-if="preview" class="reader">
      <template v-for="(section, i) in sections" :key="i">
        <div v-if="section.text" class="copy">{{ section.text }}</div>
        <figure v-for="item in section.items" :key="item.id">
          <img
            v-if="item.kind === 'image' && urls[item.id]"
            :src="urls[item.id]"
            :alt="item.caption"
          />
          <video
            v-else-if="urls[item.id]"
            :src="urls[item.id]"
            controls
            preload="metadata"
          />
          <n-button v-else @click="load(item)">加载附件</n-button>
          <figcaption>{{ item.caption }}</figcaption>
        </figure>
      </template>
    </div>
    <template v-else>
      <div v-for="item in media" :key="item.id" class="asset">
        <img
          v-if="item.kind === 'image' && urls[item.id]"
          :src="urls[item.id]"
          :alt="item.caption"
        />
        <video
          v-else-if="urls[item.id]"
          :src="urls[item.id]"
          controls
          preload="metadata"
        />
        <n-button v-else @click="load(item)">{{
          item.kind === 'video' ? '预览视频' : '查看图片'
        }}</n-button>
        <div class="fields">
          <n-select
            v-model:value="item.afterParagraph"
            :disabled="disabled"
            :options="locations"
            placeholder="插入位置"
          />
          <n-input
            v-model:value="item.caption"
            :disabled="disabled"
            placeholder="图片说明或视频标题（选填）"
            maxlength="160"
          />
          <div class="tools">
            <n-button
              size="tiny"
              :disabled="
                disabled ||
                !media
                  .slice(0, media.indexOf(item))
                  .some((x) => x.afterParagraph === item.afterParagraph)
              "
              @click="move(item, -1)"
              >同段前移</n-button
            >
            <n-button
              size="tiny"
              :disabled="
                disabled ||
                !media
                  .slice(media.indexOf(item) + 1)
                  .some((x) => x.afterParagraph === item.afterParagraph)
              "
              @click="move(item, 1)"
              >同段后移</n-button
            >
            <n-button
              size="tiny"
              type="error"
              text
              :disabled="disabled"
              @click="media = media.filter((x) => x.id !== item.id)"
              >移除</n-button
            >
          </div>
        </div>
      </div></template
    >
  </section>
</template>
<style scoped>
.media-editor {
  margin-bottom: 18px;
}
.tools {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.tools strong {
  margin-right: auto;
}
p,
figcaption {
  font-size: 13px;
  color: var(--bc-muted);
  margin: 8px 0;
  overflow-wrap: anywhere;
}
.asset {
  display: grid;
  grid-template-columns: 145px minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  border-top: 1px solid var(--bc-border);
  padding: 12px 0;
}
.fields {
  display: grid;
  gap: 8px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
img,
video {
  display: block;
  width: 100%;
  border-radius: 8px;
  object-fit: contain;
  background: #f3f6fa;
}
.asset img,
.asset video {
  height: 112px;
}
.reader {
  max-width: 380px;
  margin: auto;
  padding: 16px;
  border: 1px solid var(--bc-border);
  border-radius: 14px;
}
.copy {
  white-space: pre-wrap;
  line-height: 1.85;
  overflow-wrap: anywhere;
  margin: 12px 0;
}
figure {
  margin: 12px 0;
  text-align: center;
}
@media (max-width: 530px) {
  .asset {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
