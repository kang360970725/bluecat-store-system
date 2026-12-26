<script setup lang="ts">
import { ref, onUnmounted, nextTick } from 'vue';
import type { Action } from './floor-client';
const props = defineProps<{
  action: Action;
  field: Action['fields'][number];
  upload: (data: object) => Promise<{ id: string }>;
  modelValue?: string;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const error = ref(''),
  busy = ref(false),
  preview = ref(''),
  video = ref<HTMLVideoElement>(),
  live = ref(false),
  wide = ref(false);
let stream: MediaStream | undefined,
  closed = false;
function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = undefined;
  live.value = false;
}
onUnmounted(() => {
  closed = true;
  stop();
});
function clear() {
  preview.value = '';
  emit('update:modelValue', '');
  error.value = '';
}
async function start() {
  clear();
  busy.value = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1440 } },
      audio: false
    });
    if (closed) {
      stop();
      return;
    }
    live.value = true;
    await nextTick();
    video.value!.srcObject = stream;
    await video.value!.play();
  } catch {
    stop();
    error.value = '未能打开摄像头，请检查设备和相机权限后重试。';
  } finally {
    busy.value = false;
  }
}
function snap() {
  const v = video.value;
  if (!v?.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  preview.value = c.toDataURL('image/jpeg', 0.9);
  stop();
}
function file(event: Event) {
  clear();
  const selected = (event.target as HTMLInputElement).files?.[0];
  if (!selected) return;
  if (selected.size > 5242880) {
    error.value = '截图超过 5 MB';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    preview.value = String(reader.result);
  };
  reader.readAsDataURL(selected);
}
async function upload() {
  busy.value = true;
  error.value = '';
  try {
    const a = props.action;
    const result = await props.upload({
      type: a.type,
      lineId: a.lineId,
      version: a.version,
      image: preview.value.split(',')[1],
      wide: wide.value
    });
    if (!closed) emit('update:modelValue', result.id);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传失败，请重试';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="capture">
    <small>仅拍虚构场景，避开人物、现金和个人信息。保存后再提交本项。</small>
    <video v-if="live" ref="video" muted playsinline></video>
    <img v-if="preview" :src="preview" alt="待提交照片" />
    <div v-if="modelValue" class="ready">
      {{ preview ? '照片已保存' : '已引用当轮照片' }}　<button
        type="button"
        @click.prevent="clear"
      >
        重新选择
      </button>
    </div>
    <template v-else>
      <div v-if="field.wide && preview">
        <input
          aria-label="确认同机位三项覆盖"
          v-model="wide"
          type="checkbox"
          :disabled="busy"
        />
        画面同时覆盖同一机位的清台、桌面及地面
      </div>
      <div class="buttons">
        <input
          v-if="field.screenshot"
          type="file"
          accept="image/png,image/jpeg"
          @change="file"
        />
        <button
          type="button"
          v-else-if="!live"
          :aria-label="preview ? '重拍' : '打开相机'"
          @click.prevent="start"
          :disabled="busy"
        >
          {{ preview ? '重拍' : '打开相机' }}
        </button>
        <button
          type="button"
          v-else
          aria-label="拍照"
          @click.prevent="snap"
          :disabled="busy"
        >
          拍照
        </button>
        <button
          v-if="preview"
          type="button"
          @click.prevent="upload"
          :disabled="busy"
        >
          {{ busy ? '保存中' : '保存照片' }}
        </button>
        <button
          v-for="source in field.reuse"
          :aria-label="'现场未变，引用 ' + source.source + ' 同机位照片'"
          :key="source.id"
          type="button"
          :disabled="busy"
          @click.prevent="
            stop();
            clear();
            emit('update:modelValue', source.id);
          "
        >
          现场未变，引用 {{ source.source }} 同机位照片
        </button>
      </div>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.capture {
  padding: 10px;
  border-radius: 8px;
  background: white;
  line-height: 1.6;
}
img,
video {
  display: block;
  max-height: 265px;
  width: 100%;
  object-fit: contain;
  margin: 8px 0;
  background: #eef3fa;
}
button {
  cursor: pointer;
  border: 1px solid #bfd1ed;
  background: #eff6ff;
  color: #174790;
  border-radius: 8px;
  padding: 9px 12px;
  font: inherit;
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.ready {
  color: #146546;
}
p {
  color: #aa3918;
}
input {
  max-width: 100%;
}
</style>
