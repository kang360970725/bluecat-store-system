<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue';
import type {
  DeviceMonitorCurveMetric,
  DeviceMonitorPoint
} from '@bluecat/shared';

const props = defineProps<{
  label: string;
  unit: string;
  metric: DeviceMonitorCurveMetric;
  points: DeviceMonitorPoint[];
  expanded?: boolean;
}>();
defineEmits<{ expand: [] }>();

const canvas = ref<HTMLCanvasElement>();
const dimensions = ref({ width: 0, height: 0 });
const cursorTime = ref<number>();
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});
const left = 36;
const right = 10;
const top = 12;

const series = computed(() =>
  props.points.map((point) => ({
    time: Date.parse(point.at),
    value: point.payload[props.metric],
    peak: point.payload.peaks?.[props.metric],
    samples: point.payload.metricCounts?.[props.metric],
    gap:
      point.kind === 'normal'
        ? (point.payload.intervalSeconds ?? 10) * 2500
        : 2500
  }))
);
const start = computed(() => series.value[0]?.time);
const end = computed(() => series.value.at(-1)?.time);
const duration = computed(() =>
  Math.max(1000, (end.value ?? 0) - (start.value ?? 0))
);
const cursor = computed(() => {
  const time = cursorTime.value;
  if (time == null) return undefined;
  return series.value.reduce<(typeof series.value)[number] | undefined>(
    (nearest, point) =>
      !nearest || Math.abs(point.time - time) < Math.abs(nearest.time - time)
        ? point
        : nearest,
    undefined
  );
});

function readout(value: number | null | undefined) {
  return value == null ? '—' : `${Number(value.toFixed(1))} ${props.unit}`;
}

watch(
  canvas,
  (node, _, onCleanup) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      dimensions.value = {
        width: entry.contentRect.width,
        height: entry.contentRect.height
      };
    });
    observer.observe(node);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' }
);

function moveCursor(event: PointerEvent) {
  if (!props.expanded || start.value == null) return;
  const { left: edge, width } = (
    event.currentTarget as HTMLCanvasElement
  ).getBoundingClientRect();
  const fraction = Math.max(
    0,
    Math.min(
      1,
      (event.clientX - edge - left) / Math.max(1, width - left - right)
    )
  );
  cursorTime.value = start.value + fraction * duration.value;
}

watchEffect(() => {
  const node = canvas.value;
  const ctx = node?.getContext('2d');
  const { width, height } = dimensions.value;
  if (!node || !ctx || width <= left + right || height <= 30) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const pixelsWide = Math.round(width * ratio);
  const pixelsHigh = Math.round(height * ratio);
  if (node.width !== pixelsWide) node.width = pixelsWide;
  if (node.height !== pixelsHigh) node.height = pixelsHigh;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const bottom = height - 24;
  const values = series.value
    .flatMap(({ value, peak }) => [value, peak])
    .filter(
      (value): value is number => value != null && Number.isFinite(value)
    );
  const max = Math.max(
    props.unit === '%' || props.unit === '°C' ? 100 : 10,
    ...values
  );
  const x = (time: number) =>
    left +
    ((time - (start.value ?? 0)) / duration.value) * (width - left - right);
  const y = (value: number) => bottom - (value / max) * (bottom - top);
  const ticks = props.expanded ? 4 : 2;

  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#465469';
  ctx.strokeStyle = '#e1e6eb';
  ctx.lineWidth = 1;
  for (let i = 0; i <= ticks; i++) {
    const value = max * (1 - i / ticks);
    const lineY = y(value);
    ctx.fillText(String(Math.round(value)), 2, lineY + 4);
    ctx.beginPath();
    ctx.moveTo(left, lineY);
    ctx.lineTo(width - right, lineY);
    ctx.stroke();
  }

  function draw(key: 'value' | 'peak') {
    if (!ctx) return;
    ctx.strokeStyle = key === 'peak' ? '#8252ad' : '#08735a';
    ctx.lineWidth = key === 'peak' ? 1.4 : 2;
    ctx.setLineDash(key === 'peak' ? [5, 4] : []);
    ctx.beginPath();
    let previous: number | undefined;
    for (const point of series.value) {
      const value = point[key];
      if (value == null) {
        previous = undefined;
        continue;
      }
      const lineX = x(point.time);
      const lineY = y(value);
      if (previous === undefined || point.time - previous > point.gap) {
        ctx.moveTo(lineX, lineY);
        ctx.lineTo(lineX + 0.5, lineY);
      } else ctx.lineTo(lineX, lineY);
      previous = point.time;
    }
    ctx.stroke();
  }

  draw('peak');
  draw('value');
  ctx.setLineDash([]);
  if (cursor.value) {
    const guide = x(cursor.value.time);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(guide, top);
    ctx.lineTo(guide, bottom);
    ctx.stroke();
  }
  if (start.value == null || end.value == null) return;
  ctx.fillText(clock.format(start.value), left, height - 4);
  const endLabel = clock.format(end.value);
  if (start.value !== end.value)
    ctx.fillText(
      endLabel,
      width - right - ctx.measureText(endLabel).width,
      height - 4
    );
});
</script>

<template>
  <div class="metric" :class="{ expanded }">
    <div class="metric-title">
      <strong>{{ label }}</strong>
      <span>{{ readout(series.at(-1)?.value) }}</span>
      <button
        v-if="!expanded"
        type="button"
        class="chart-action"
        :aria-label="'放大' + label + '曲线'"
        @click="$emit('expand')"
      >
        放大
      </button>
    </div>
    <canvas
      ref="canvas"
      :aria-label="label + '历史曲线'"
      @click="!expanded && $emit('expand')"
      @pointerdown="moveCursor"
      @pointermove="moveCursor"
      @pointerleave="$event.pointerType !== 'touch' && (cursorTime = undefined)"
    />
    <p v-if="expanded" class="chart-readout">
      <template v-if="cursor">
        {{ clock.format(cursor.time) }} · {{ readout(cursor.value) }}
        <span v-if="cursor.peak != null">
          · 峰值 {{ readout(cursor.peak) }}</span
        >
      </template>
      <template v-else>指向曲线查看采样时间和读数。</template>
    </p>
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
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.metric-title strong {
  margin-right: auto;
}
.chart-action {
  padding: 2px 6px;
  border-radius: 4px;
  color: #126650;
  font-size: 13px;
  cursor: pointer;
}
.chart-action:hover {
  background: #ecf8f3;
}
canvas {
  display: block;
  width: 100%;
  height: 132px;
  cursor: zoom-in;
}
.expanded canvas {
  height: clamp(250px, 46dvh, 480px);
  cursor: crosshair;
}
.chart-readout {
  min-height: 1.5em;
  margin: 6px 0 0;
  color: #465469;
}
</style>
