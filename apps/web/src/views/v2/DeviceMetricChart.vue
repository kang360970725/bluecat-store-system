<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import type {
  DeviceMonitorCurveMetric,
  DeviceMonitorPoint
} from '@bluecat/shared';

const props = defineProps<{
  label: string;
  unit: string;
  metric: DeviceMonitorCurveMetric;
  points: DeviceMonitorPoint[];
}>();
const canvas = ref<HTMLCanvasElement>();
const latest = computed(() => {
  const value = props.points.at(-1)?.payload[props.metric];
  return value == null ? '—' : `${Number(value.toFixed(1))} ${props.unit}`;
});
watchEffect(() => {
  const node = canvas.value;
  const ctx = node?.getContext('2d');
  if (!node || !ctx) return;
  const { width, height } = node;
  const points = props.points;
  const metric = props.metric;
  const start = Date.parse(points[0]?.at ?? '');
  const duration = Math.max(1000, Date.parse(points.at(-1)?.at ?? '') - start);
  const max = Math.max(
    props.unit === '%' || props.unit === '°C' ? 100 : 10,
    ...points.map(
      ({ payload }) => payload.peaks?.[metric] ?? payload[metric] ?? 0
    )
  );
  const bottom = height - 24;
  const left = 35;
  ctx.clearRect(0, 0, width, height);
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#5d6978';
  ctx.strokeStyle = '#e6e9ed';
  for (let i = 0; i < 3; i++) {
    const y = 10 + ((bottom - 10) * i) / 2;
    ctx.fillText(String(Math.round(max * (1 - i / 2))), 2, y + 4);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(width - 8, y);
    ctx.stroke();
  }
  function draw(peak: boolean) {
    if (!ctx) return;
    ctx.strokeStyle = peak ? '#a578cc' : '#157960';
    ctx.setLineDash(peak ? [4, 4] : []);
    ctx.beginPath();
    let previous: number | undefined;
    for (const point of points) {
      const val = peak ? point.payload.peaks?.[metric] : point.payload[metric];
      const time = Date.parse(point.at);
      if (val == null) {
        previous = undefined;
        continue;
      }
      const x = left + ((time - start) / duration) * (width - left - 8);
      const y = bottom - (val / max) * (bottom - 10);
      const gap =
        point.kind === 'normal'
          ? (point.payload.intervalSeconds ?? 10) * 2500
          : 2500;
      if (previous === undefined || time - previous > gap) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + 0.5, y);
      } else ctx.lineTo(x, y);
      previous = time;
    }
    ctx.stroke();
  }
  draw(false);
  draw(true);
  ctx.setLineDash([]);
  if (!Number.isFinite(start)) return;
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const end = formatter.format(Date.parse(points.at(-1)!.at));
  ctx.fillText(formatter.format(start), left, height - 4);
  if (points.length > 1)
    ctx.fillText(end, width - 8 - ctx.measureText(end).width, height - 4);
});
</script>

<template>
  <div class="metric">
    <div class="metric-title">
      <strong>{{ label }}</strong>
      <span>{{ latest }}</span>
    </div>
    <canvas
      ref="canvas"
      width="520"
      height="130"
      :aria-label="label + '历史曲线'"
    />
  </div>
</template>

<style scoped>
.metric {
  min-width: 0;
  padding: 12px;
  border: 1px solid #e6e9ed;
  border-radius: 8px;
}
.metric-title {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
canvas {
  display: block;
  width: 100%;
  height: auto;
}
</style>
