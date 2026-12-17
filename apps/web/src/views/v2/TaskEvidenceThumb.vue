<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { API_BASE_URL } from '@/api/http';
import { useAuthStore } from '@/stores/auth';
const props = defineProps<{
  taskId: string;
  photo: string | number;
  label: string;
}>();
defineEmits<{ open: [] }>();
const auth = useAuthStore();
const src = ref('');
const failed = ref(false);
let controller: AbortController | undefined;
function clear() {
  controller?.abort();
  if (src.value) URL.revokeObjectURL(src.value);
  src.value = '';
}
watch(
  () => [props.taskId, props.photo, auth.accessToken],
  async () => {
    clear();
    const current = new AbortController();
    controller = current;
    failed.value = false;
    try {
      const response = await fetch(
        API_BASE_URL +
          '/v2/operational-tasks/' +
          encodeURIComponent(props.taskId) +
          '/' +
          (typeof props.photo === 'number' ? 'references' : 'evidence') +
          '/' +
          encodeURIComponent(props.photo),
        {
          headers: { Authorization: 'Bearer ' + auth.accessToken },
          signal: current.signal,
          cache: 'no-store'
        }
      );
      if (
        !response.ok ||
        !response.headers.get('content-type')?.startsWith('image/jpeg')
      )
        throw Error();
      const image = await response.blob();
      if (!current.signal.aborted) src.value = URL.createObjectURL(image);
    } catch {
      if (!current.signal.aborted) failed.value = true;
    }
  },
  { immediate: true }
);
onUnmounted(clear);
</script>
<template>
  <button class="thumb" type="button" @click="$emit('open')">
    <img v-if="src" :src="src" :alt="label" /><span v-else>{{
      failed ? '点击重试' : '加载中…'
    }}</span
    >{{ label }}
  </button>
</template>
<style scoped>
.thumb {
  display: inline-grid;
  vertical-align: top;
  width: 132px;
  text-align: left;
  font-size: 13px;
  overflow-wrap: anywhere;
  color: #2058ba;
  gap: 4px;
  margin: 6px 8px 0 0;
}
.thumb img,
.thumb span {
  width: 100%;
  height: 90px;
  object-fit: cover;
  border-radius: 8px;
  background: #edf3fc;
  display: grid;
  place-items: center;
}
</style>
