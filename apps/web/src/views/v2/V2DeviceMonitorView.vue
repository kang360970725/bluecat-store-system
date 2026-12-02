<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  DeviceHealthAssessment,
  DeviceMonitorCurveMetric,
  DeviceMonitorPoint
} from '@bluecat/shared';
import { request } from '@/api/http';
import { NSelect } from '@/components/Select';
import DeviceMetricChart from './DeviceMetricChart.vue';
import DeviceAnnouncementManager from './DeviceAnnouncementManager.vue';
import DeviceWallpaperManager from './DeviceWallpaperManager.vue';

type Terminal = {
  id: string;
  seat: string;
  enabled: boolean;
  deviceId?: string | null;
  lastSeenAt: string | null;
  version: string | null;
  wallpaperId?: string | null;
  wallpaperStatus?: string | null;
};
type Store = {
  id: string;
  name: string;
  code: string;
  deviceTerminals: Terminal[];
};
type Timeline = {
  points: DeviceMonitorPoint[];
  assessment?: DeviceHealthAssessment;
  diagnosticReport?: {
    state: 'recording' | 'finalizing' | 'complete';
    receivedWindows: number;
    expectedWindows: number;
    hostSamples: number;
    games: {
      application: string;
      windows: number;
      frames: number;
      avgFps: number;
      p95Ms: number;
      p99Ms: number;
      maxMs: number;
    }[];
    worst: {
      at: string;
      application: string;
      p99Ms: number;
      maxMs: number;
      cpuPercent: number | null;
      gpuTemperatureC: number | null;
    }[];
  } | null;
  history?: { from: string; to: string; seconds: number } | null;
  captureSummary?: {
    rawAvailable?: boolean;
    kind?: string;
    trigger?: string | null;
    firstAt?: string;
    _max?: { at?: string };
  } | null;
  retention?: {
    hotMinutes: number;
    hourlyDays: number;
    captureDays: number;
    summaryDays: number;
  };

  captures: {
    captureId: string;
    kind: DeviceMonitorPoint['kind'];
    trigger: string | null;
    rawAvailable?: boolean;
    hasData?: boolean;
    _max: { at: string };
  }[];
  active: { id: string; expiresAt: string } | null;
};

const base = '/v2/device-monitor';
const page = ref<'monitor' | 'wallpaper' | 'announcements'>('monitor');
const stores = ref<Store[]>([]);
const selectedStore = ref<string | null>(null);
const showAllStores = ref(false);
const storesLoaded = ref(false);
const terminalId = ref<string | null>(null);
const capture = ref('normal');
const viewRange = ref('live');
const expandedMetric = ref<DeviceMonitorCurveMetric | null>(null);
const seat = ref('');
const busy = ref(false);
const error = ref('');
const credentials = ref<Record<string, { id: string; secret: string }>>({});
const issued = computed(() =>
  selectedStore.value ? credentials.value[selectedStore.value] : undefined
);
const timeline = ref<Timeline>();
const now = ref(Date.now());
const store = computed(() =>
  stores.value.find(({ id }) => id === selectedStore.value)
);
const terminals = computed(() => store.value?.deviceTerminals ?? []);
const storeRows = computed(() =>
  stores.value.map((item) => {
    const monitored = item.deviceTerminals.filter(
      (device) => device.enabled && (device.deviceId || device.lastSeenAt)
    );
    return {
      ...item,
      monitored: monitored.length,
      online: monitored.filter((device) => state(device) === '在线').length
    };
  })
);
const selectedStoreRow = computed(() =>
  storeRows.value.find(({ id }) => id === selectedStore.value)
);
const visibleStores = computed(() =>
  showAllStores.value
    ? storeRows.value
    : storeRows.value.filter(({ monitored }) => monitored > 0)
);
const terminal = computed(() =>
  terminals.value.find(({ id }) => id === terminalId.value)
);
const latest = computed(() => timeline.value?.points.at(-1)?.payload);
const secure =
  window.location.protocol === 'https:' ||
  ['localhost', '127.0.0.1'].includes(window.location.hostname);
const format = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});
const metrics: {
  key: DeviceMonitorCurveMetric;
  label: string;
  unit: string;
}[] = [
  { key: 'cpuPercent', label: 'CPU 使用率', unit: '%' },
  { key: 'memoryPercent', label: '内存使用率', unit: '%' },
  { key: 'gpuUsagePercent', label: 'GPU 使用率', unit: '%' },
  { key: 'gpuTemperatureC', label: 'GPU 温度', unit: '°C' },
  { key: 'vramUsedPercent', label: '显存使用率', unit: '%' },
  { key: 'gpuPowerWatts', label: 'GPU 功耗', unit: 'W' }
];
const expandedChart = computed(() =>
  metrics.find(({ key }) => key === expandedMetric.value)
);
const health = computed(() => timeline.value?.assessment);
const healthLabels = {
  normal: '已测指标未见异常',
  attention: '发现异常信号',
  insufficient: '数据不足',
  offline: '机位离线'
} as const;
const healthMessages = {
  awaiting_samples: '等待首批监控样本，日常数据默认每 3 分钟批量上报。',
  stale_samples: '最近一批监控样本已过期，等待终端上报新数据。'
} as const;
const healthColors = {
  normal: 'success',
  attention: 'warning',
  insufficient: 'default',
  offline: 'error'
} as const;
const reasons: Record<string, string> = {
  link_lost: '网卡链路丢失',
  gateway_loss: '连续网关探测失败',
  gpu_hot: 'GPU 持续高温'
};
const series = computed(() => {
  const options = [
    { value: 'normal', label: '日常记录' },
    ...(timeline.value?.captures ?? []).map((item) => ({
      value: item.captureId,
      label: `${item.kind === 'diagnostic' ? '远程诊断' : (reasons[item.trigger ?? ''] ?? '异常')} · ${format.format(Date.parse(item._max.at))}${item.rawAvailable === false ? '（仅摘要）' : ''}`
    }))
  ];
  const active = timeline.value?.active;
  if (active && !options.some(({ value }) => value === active.id)) {
    options.push({ value: active.id, label: '远程诊断 · 等待采样' });
  }
  return options;
});

const ranges = computed(() => [
  {
    value: 'live',
    label: `最近 ${timeline.value?.retention?.hotMinutes ?? 20} 分钟`
  },
  { value: 'day', label: '最近 24 小时' },
  { value: 'week', label: '最近 7 天' },
  { value: 'month', label: '最近 30 天' },
  {
    value: 'long',
    label: `最长 ${timeline.value?.retention?.hourlyDays ?? 180} 天`
  }
]);
function state(device: Terminal) {
  if (!device.enabled) return '凭证已吊销';
  if (!device.lastSeenAt) return '待安装';
  return now.value - Date.parse(device.lastSeenAt) < 90_000 ? '在线' : '失联';
}
function display(value: number | null | undefined, unit = '') {
  return value == null ? '—' : `${Number(value.toFixed(1))}${unit}`;
}

function displayUptime(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  let remainder = Math.floor(seconds);
  const units = [
    [30 * 86_400, '个月'],
    [7 * 86_400, '周'],
    [86_400, '天'],
    [3_600, '小时'],
    [60, '分钟'],
    [1, '秒']
  ] as const;
  const parts: string[] = [];
  for (const [duration, unit] of units) {
    const value = Math.floor(remainder / duration);
    if (value) parts.push(`${value} ${unit}`);
    remainder %= duration;
  }
  return parts.join(' ') || '0 秒';
}

function goToStores() {
  page.value = 'monitor';
  selectedStore.value = null;
  closeDetails();
}

function openStore(id: string) {
  selectedStore.value = id;
}

function openManagement(next: 'wallpaper' | 'announcements') {
  closeDetails();
  page.value = next;
}

function dismissCredential() {
  if (selectedStore.value) delete credentials.value[selectedStore.value];
}

let loadingTimeline = 0;
async function detail() {
  const serial = ++loadingTimeline;
  const id = terminalId.value;
  if (!id) {
    timeline.value = undefined;
    return;
  }
  const query =
    capture.value === 'normal'
      ? viewRange.value === 'live'
        ? ''
        : `?range=${encodeURIComponent(viewRange.value)}`
      : `?capture=${encodeURIComponent(capture.value)}`;
  try {
    const result = await request<Timeline>(
      `${base}/terminals/${id}/points${query}`
    );
    if (serial === loadingTimeline && id === terminalId.value)
      timeline.value = result;
  } catch (err) {
    if (serial === loadingTimeline && id === terminalId.value) throw err;
  }
}
async function refresh() {
  const result = await request<Store[]>(`${base}/stores`);
  stores.value = result;
  storesLoaded.value = true;
  if (selectedStore.value && !store.value) selectedStore.value = null;
  if (terminalId.value && !terminal.value) closeDetails();
  now.value = Date.now();
  const live = capture.value === 'normal' && viewRange.value === 'live';
  const recording =
    timeline.value?.active?.id === capture.value ||
    timeline.value?.diagnosticReport?.state === 'recording' ||
    timeline.value?.diagnosticReport?.state === 'finalizing';
  if (terminalId.value && (live || recording)) await detail();
}

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await action();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

function pair() {
  const target = selectedStore.value;
  if (!target || !seat.value.trim() || !secure || issued.value) return;
  void run(async () => {
    credentials.value[target] = await request<{ id: string; secret: string }>(
      `${base}/stores/${target}/pair`,
      {
        method: 'POST',
        body: JSON.stringify({ seat: seat.value })
      }
    );
    if (selectedStore.value === target) seat.value = '';
    await refresh();
  });
}

function command(action: 'diagnostic' | 'stop' | 'revoke') {
  const id = terminalId.value;
  const target = selectedStore.value;
  if (!id || (action === 'revoke' && !window.confirm('吊销此机位的上报凭证？')))
    return;
  void run(async () => {
    if (action === 'diagnostic') {
      const session = await request<{ id: string }>(
        `${base}/terminals/${id}/diagnostic`,
        { method: 'POST' }
      );
      if (terminalId.value === id) capture.value = session.id;
    } else {
      await request(`${base}/terminals/${id}/${action}`, { method: 'POST' });
    }
    if (action === 'revoke' && target && credentials.value[target]?.id === id)
      delete credentials.value[target];
    await refresh();
  });
}

function openDetails(id: string) {
  error.value = '';
  capture.value = 'normal';
  viewRange.value = 'live';
  timeline.value = undefined;
  terminalId.value = id;
}

function closeDetails() {
  ++loadingTimeline;
  expandedMetric.value = null;
  terminalId.value = null;
  timeline.value = undefined;
  capture.value = 'normal';
  viewRange.value = 'live';
}

watch(selectedStore, () => {
  seat.value = '';
  closeDetails();
});
watch([terminalId, capture, viewRange], () => {
  if (!terminalId.value) return;
  void detail().catch((err: Error) => {
    error.value = err.message;
  });
});
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void run(refresh);
  timer = setInterval(() => void run(refresh), 5000);
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <section class="space-y-4">
    <div class="device-heading" :data-page="page">
      <h1 class="text-xl font-semibold">设备运维</h1>
      <nav class="device-navigation" aria-label="设备运维功能">
        <button
          type="button"
          :aria-pressed="page === 'monitor'"
          @click="goToStores"
        >
          监控门店
        </button>
        <button
          type="button"
          :aria-pressed="page === 'wallpaper'"
          @click="openManagement('wallpaper')"
        >
          壁纸管理
        </button>
        <button
          type="button"
          :aria-pressed="page === 'announcements'"
          @click="openManagement('announcements')"
        >
          桌面广告
        </button>
      </nav>
    </div>
    <DeviceWallpaperManager
      v-if="page === 'wallpaper'"
      :stores="stores"
      :default-store="selectedStore"
      @refresh="run(refresh)"
    />
    <DeviceAnnouncementManager
      v-else-if="page === 'announcements'"
      :stores="stores"
      :default-store="selectedStore"
    />
    <template v-else>
      <n-alert v-if="error && !terminal" type="error">{{ error }}</n-alert>
      <n-card v-if="!store" size="small" class="store-monitor-panel">
        <div class="store-monitor-header">
          <div>
            <h2>监控门店</h2>
            <p v-if="storesLoaded">显示 {{ visibleStores.length }} 家门店</p>
          </div>
          <div class="device-navigation" role="group" aria-label="门店范围">
            <button
              type="button"
              :aria-pressed="!showAllStores"
              @click="showAllStores = false"
            >
              已纳管
            </button>
            <button
              type="button"
              :aria-pressed="showAllStores"
              @click="showAllStores = true"
            >
              全部门店
            </button>
          </div>
        </div>
        <n-spin
          v-if="!storesLoaded && !error"
          size="small"
          aria-label="加载门店"
        />
        <n-empty
          v-else-if="storesLoaded && !visibleStores.length"
          :description="
            showAllStores
              ? '暂无营业门店'
              : '暂无已纳管门店，可在全部门店里添加机位'
          "
        />
        <ul v-else-if="visibleStores.length" class="store-monitor-list">
          <li v-for="item in visibleStores" :key="item.id">
            <button
              type="button"
              class="store-monitor-row"
              @click="openStore(item.id)"
            >
              <strong class="monitored-store-name">{{ item.name }}</strong>
              <span class="store-count"
                >已纳管 <b>{{ item.monitored }}</b></span
              >
              <span
                class="store-count"
                :class="{ 'store-count-online': item.online > 0 }"
                >在线 <b>{{ item.online }}</b></span
              >
              <span class="store-row-action"
                >查看机位 <span aria-hidden="true">›</span></span
              >
            </button>
          </li>
        </ul>
      </n-card>

      <template v-else>
        <div class="store-detail-header">
          <div class="store-detail-name">
            <n-button text @click="goToStores">‹ 返回门店列表</n-button>
            <h2>{{ store.name }}</h2>
          </div>
          <div v-if="selectedStoreRow" class="store-detail-counts">
            <span class="store-count"
              >已纳管 <b>{{ selectedStoreRow.monitored }}</b></span
            >
            <span
              class="store-count"
              :class="{ 'store-count-online': selectedStoreRow.online > 0 }"
            >
              在线 <b>{{ selectedStoreRow.online }}</b>
            </span>
          </div>
        </div>
        <n-card size="small">
          <n-space align="center">
            <n-input
              v-model:value="seat"
              placeholder="输入试点机位号"
              maxlength="64"
              @keyup.enter="pair"
            />
            <n-button
              type="primary"
              :disabled="!secure || !seat.trim() || busy || !!issued"
              @click="pair"
              >生成配对凭证</n-button
            >
          </n-space>
          <n-alert
            v-if="issued"
            class="mt-3"
            type="info"
            title="凭证仅展示一次"
          >
            <code class="credential">{{ issued.secret }}</code>
            <n-button size="small" class="ml-3" @click="dismissCredential"
              >关闭凭证</n-button
            >
          </n-alert>
        </n-card>

        <n-card title="机器列表" size="small">
          <n-empty v-if="!terminals.length" description="该门店暂无试点机位" />
          <div v-else class="machine-grid">
            <button
              v-for="device in terminals"
              :key="device.id"
              type="button"
              class="machine-tile"
              :aria-label="device.seat + ' · ' + state(device) + ' · 查看详情'"
              aria-haspopup="dialog"
              @click="openDetails(device.id)"
            >
              <span class="machine-tile-header">
                <strong>{{ device.seat }}</strong>
                <n-tag
                  size="small"
                  :bordered="false"
                  :type="
                    state(device) === '在线'
                      ? 'success'
                      : state(device) === '失联'
                        ? 'warning'
                        : 'default'
                  "
                >
                  {{ state(device) }}
                </n-tag>
              </span>
              <span class="machine-tile-time">
                {{
                  device.lastSeenAt
                    ? '最后上报 ' + format.format(Date.parse(device.lastSeenAt))
                    : '暂无上报'
                }}
              </span>
            </button>
          </div>
        </n-card>
      </template>
    </template>

    <n-modal
      :show="!!terminal"
      preset="card"
      closable
      :title="
        terminal
          ? terminal.seat + ' · ' + (expandedChart?.label ?? '设备详情')
          : '设备详情'
      "
      class="device-details-modal"
      :content-style="{ overflowY: 'auto' }"
      @update:show="!$event && closeDetails()"
    >
      <template v-if="terminal">
        <n-alert v-if="error" class="mb-3" type="error">{{ error }}</n-alert>
        <n-button
          v-if="expandedChart"
          size="small"
          @click="expandedMetric = null"
          >返回设备详情</n-button
        >
        <n-space v-else align="center">
          <n-tag size="small">{{ state(terminal) }}</n-tag>
          <span v-if="terminal.version">版本 {{ terminal.version }}</span>
          <span v-if="terminal.lastSeenAt"
            >最近通信 {{ format.format(Date.parse(terminal.lastSeenAt)) }}</span
          >
          <n-button
            v-if="!timeline?.active"
            :disabled="busy || state(terminal) !== '在线'"
            @click="command('diagnostic')"
            >开启 5 分钟诊断</n-button
          >
          <n-button v-else :disabled="busy" @click="command('stop')"
            >停止诊断</n-button
          >
          <n-button
            :disabled="busy || !terminal.enabled"
            @click="command('revoke')"
            >吊销凭证</n-button
          >
        </n-space>
        <p v-if="!expandedChart && timeline?.active" class="mt-2">
          {{
            timeline.captures.some(
              (item) =>
                item.captureId === timeline?.active?.id &&
                item.hasData !== false
            )
              ? '诊断采集中'
              : '等待终端开始采集'
          }}
          · {{ format.format(Date.parse(timeline.active.expiresAt)) }} 到期
        </p>
        <div class="telemetry-controls mt-3">
          <NSelect
            v-model:value="capture"
            :options="series"
            aria-label="选择记录"
          />
          <NSelect
            v-if="capture === 'normal'"
            v-model:value="viewRange"
            :options="ranges"
            aria-label="历史时间范围"
          />
        </div>
        <p v-if="timeline?.history" class="muted mt-2">
          历史精度：每 {{ timeline.history.seconds / 60 }} 分钟汇总 ·
          绿线为均值，紫线为峰值
        </p>
        <n-alert
          v-if="timeline?.captureSummary?.rawAvailable === false"
          class="mt-2"
          type="info"
        >
          秒级数据已到期，此记录保留异常或诊断摘要。
          <p
            v-if="
              timeline.captureSummary.firstAt &&
              timeline.captureSummary._max?.at
            "
          >
            {{
              timeline.captureSummary.kind === 'diagnostic'
                ? '远程诊断'
                : (reasons[timeline.captureSummary.trigger ?? ''] ?? '异常')
            }}
            ·
            {{ format.format(Date.parse(timeline.captureSummary.firstAt)) }} 至
            {{ format.format(Date.parse(timeline.captureSummary._max.at)) }}
          </p>
        </n-alert>
        <section
          v-if="!expandedChart && timeline?.diagnosticReport"
          class="health-panel mt-3"
          aria-label="诊断报告"
        >
          <div class="health-title">
            <strong>诊断报告</strong>
            <n-tag size="small">{{
              {
                recording: '采集中',
                finalizing: '等待末批数据',
                complete: '已生成'
              }[timeline.diagnosticReport.state]
            }}</n-tag>
          </div>
          <p class="muted">
            帧时间覆盖 {{ timeline.diagnosticReport.receivedWindows }} /
            {{ timeline.diagnosticReport.expectedWindows }} 个 10 秒窗口 ·
            主机采样 {{ timeline.diagnosticReport.hostSamples }} 条
          </p>
          <p v-if="!timeline.diagnosticReport.games.length" class="muted">
            暂无游戏帧数据。请运行支持识别的游戏并确认终端的 PresentMon 已可用。
          </p>
          <ul v-else class="health-findings">
            <li
              v-for="game in timeline.diagnosticReport.games"
              :key="game.application"
            >
              <strong>{{ game.application }}</strong>
              <p>
                平均 {{ game.avgFps }} FPS · {{ game.frames }} 帧 ·
                {{ game.windows }} 个窗口
              </p>
              <p>
                帧时间 P95 {{ game.p95Ms === 250 ? '250+' : game.p95Ms }} ms ·
                P99 {{ game.p99Ms === 250 ? '250+' : game.p99Ms }} ms · 最长
                {{ display(game.maxMs, ' ms') }}
              </p>
            </li>
          </ul>
          <ul
            v-if="timeline.diagnosticReport.worst.length"
            class="health-findings"
          >
            <li
              v-for="window in timeline.diagnosticReport.worst"
              :key="window.at"
            >
              {{ format.format(Date.parse(window.at)) }} ·
              {{ window.application }} · 最长帧
              {{ display(window.maxMs, ' ms') }}
              <p class="muted">
                同一窗口 CPU 峰值 {{ display(window.cpuPercent, '%') }} · GPU
                最高温 {{ display(window.gpuTemperatureC, '°C') }}
              </p>
            </li>
          </ul>
        </section>
        <section
          v-if="!expandedChart && health"
          class="health-panel mt-3"
          aria-label="设备健康分析"
        >
          <div class="health-title">
            <strong>健康分析</strong>
            <n-tag size="small" :type="healthColors[health.status]">{{
              healthLabels[health.status]
            }}</n-tag>
          </div>
          <p class="muted">
            {{ health.scope === 'recent' ? '最近 15 分钟' : '当前采集片段' }} ·
            {{ health.sampleCount }} 条采样
            <span v-if="health.from && health.to">
              · {{ format.format(Date.parse(health.from)) }} 至
              {{ format.format(Date.parse(health.to)) }}</span
            >
          </p>
          <p v-if="health.reason" class="muted">
            {{ healthMessages[health.reason] }}
          </p>
          <p v-if="health.missing.length" class="muted">
            未完成检查：{{ health.missing.join('、') }}
          </p>
          <ul v-if="health.findings.length" class="health-findings">
            <li v-for="finding in health.findings" :key="finding.code">
              <strong>{{ finding.title }}</strong>
              <p>{{ finding.evidence }}</p>
              <p>可能原因：{{ finding.possibleCause }}</p>
              <p>建议排查：{{ finding.nextCheck }}</p>
            </li>
          </ul>
        </section>
        <n-spin v-if="!timeline && !error" class="mt-4" size="small" />
        <n-empty
          v-else-if="!timeline?.points.length"
          class="mt-4"
          description="当前记录暂无采样"
        />
        <template v-else>
          <p
            v-if="capture === 'normal' && !timeline.history"
            class="mt-3 muted"
          >
            日常曲线随终端批量上报更新。绿线为均值，紫色虚线为峰值。时间轴使用北京时间。
          </p>
          <DeviceMetricChart
            v-if="expandedChart"
            class="mt-3"
            expanded
            :metric="expandedChart.key"
            :label="expandedChart.label"
            :unit="expandedChart.unit"
            :points="timeline.points"
          />
          <div v-else class="charts mt-3">
            <DeviceMetricChart
              v-for="metric of metrics"
              :key="metric.key"
              :metric="metric.key"
              :label="metric.label"
              :unit="metric.unit"
              :points="timeline.points"
              @expand="expandedMetric = metric.key"
            />
          </div>
          <dl v-if="!expandedChart && latest" class="latest mt-3">
            <div>
              <dt>运行中游戏</dt>
              <dd>{{ latest.games?.join('、') || '—' }}</dd>
            </div>
            <div>
              <dt>开机时长</dt>
              <dd>{{ displayUptime(latest.uptimeSeconds) }}</dd>
            </div>
            <div>
              <dt>网关延迟 / 丢包</dt>
              <dd>
                {{ display(latest.network?.gatewayRttMs, ' ms') }} /
                {{ display(latest.network?.gatewayProbeLossPercent, '%') }}
              </dd>
            </div>
            <div>
              <dt>公网连接延迟</dt>
              <dd>
                {{
                  latest.network?.publicProbeStatus === 'failed'
                    ? '探测失败'
                    : display(latest.network?.publicTcpConnectMs, ' ms')
                }}
              </dd>
            </div>
            <div>
              <dt>上行 / 下行</dt>
              <dd>
                {{
                  display(
                    latest.network?.uploadBps == null
                      ? null
                      : latest.network.uploadBps / 1e6,
                    ' Mbps'
                  )
                }}
                /
                {{
                  display(
                    latest.network?.downloadBps == null
                      ? null
                      : latest.network.downloadBps / 1e6,
                    ' Mbps'
                  )
                }}
              </dd>
            </div>
            <div>
              <dt>网卡接收连接速率</dt>
              <dd>
                {{
                  display(
                    latest.network?.receiveLinkBps == null
                      ? null
                      : latest.network.receiveLinkBps / 1e6,
                    ' Mbps'
                  )
                }}
              </dd>
            </div>
            <div>
              <dt>GPU 型号</dt>
              <dd>{{ latest.gpu?.name || '—' }}</dd>
            </div>
            <div>
              <dt>GPU 风扇 / 主频</dt>
              <dd>
                {{ display(latest.gpu?.fanPercent, '%') }} /
                {{ display(latest.gpu?.graphicsClockMHz, ' MHz') }}
              </dd>
            </div>
          </dl>
        </template>
      </template>
    </n-modal>
  </section>
</template>

<style scoped>
.device-navigation {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--bc-border);
  border-radius: 10px;
  background: #eaf0f7;
}
.device-navigation button {
  padding: 6px 12px;
  background: transparent;
  border: 0;
  border-radius: 7px;
  color: #43536b;
  font-size: 13px;
  cursor: pointer;
}
.device-navigation button[aria-pressed='true'] {
  color: #163a76;
  background: #fff;
  font-weight: 650;
}
.device-heading[data-page='wallpaper'] {
  max-width: 1450px;
  margin-inline: auto;
}
.device-heading[data-page='announcements'] {
  max-width: 1200px;
  margin-inline: auto;
}
.device-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
@media (max-width: 520px) {
  .device-heading {
    align-items: flex-start;
    flex-direction: column;
  }
}
.store-monitor-header,
.store-detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.store-monitor-header {
  margin-bottom: 12px;
}
.store-monitor-header h2,
.store-detail-header h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.store-monitor-header p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #52647b;
}
.store-monitor-list {
  list-style: none;
  padding: 0;
  margin: 0;
  border-top: 1px solid var(--bc-border);
}
.store-monitor-list li + li {
  border-top: 1px solid var(--bc-border);
}
.store-monitor-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(78px, 112px) minmax(
      66px,
      90px
    ) auto;
  gap: 14px;
  align-items: center;
  width: 100%;
  min-height: 59px;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  text-align: left;
  color: inherit;
  cursor: pointer;
}
.store-monitor-row:hover,
.store-monitor-row:focus-visible {
  background: #edf4ff;
}
.store-monitor-row:focus-visible {
  outline: 2px solid #3869b1;
  outline-offset: -2px;
  border-radius: 5px;
}
.monitored-store-name {
  font-weight: 650;
  overflow-wrap: anywhere;
}
.store-count {
  color: #455970;
  white-space: nowrap;
  font-size: 13px;
}
.store-count b {
  margin-left: 4px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.store-count-online b {
  color: #08734d;
}
.store-row-action {
  color: #245389;
  white-space: nowrap;
  font-size: 13px;
}
.store-row-action > span {
  margin-left: 4px;
  font-size: 17px;
}
.store-detail-name,
.store-detail-counts {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  min-width: 0;
}
@media (max-width: 640px) {
  .store-monitor-row {
    grid-template-columns: auto auto minmax(0, 1fr);
    justify-items: start;
    gap: 5px 14px;
  }
  .monitored-store-name {
    grid-column: 1 / -1;
  }
  .store-row-action {
    justify-self: end;
  }
}
.credential {
  overflow-wrap: anywhere;
}
.machine-grid {
  display: grid;
  grid-template-columns: repeat(
    auto-fill,
    minmax(min(100%, max(142px, calc((100% - 60px) / 6))), 1fr)
  );
  gap: 12px;
}
.machine-tile {
  min-width: 0;
  min-height: 76px;
  padding: 10px;
  border: 1px solid #e1e6eb;
  border-radius: 8px;
  background: var(--n-color, #fff);
  color: inherit;
  cursor: pointer;
  text-align: left;
}
.machine-tile:hover,
.machine-tile:focus-visible {
  border-color: var(--n-color-target, #18a058);
}
.machine-tile:focus-visible {
  outline: 2px solid #18a058;
  outline-offset: 2px;
}
.machine-tile-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 5px;
}
.machine-tile-header strong {
  overflow-wrap: anywhere;
}
.machine-tile-header :deep(.n-tag) {
  flex-shrink: 0;
}
.machine-tile-time {
  color: #5d6978;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.device-details-modal {
  max-height: calc(100dvh - 32px);
}
.telemetry-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  gap: 8px;
}
.health-panel {
  display: grid;
  gap: 5px;
  padding: 12px;
  border: 1px solid #e6e9ed;
  border-radius: 8px;
}
.health-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.health-findings {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}
.health-findings li {
  padding: 8px 0;
  border-top: 1px solid #e6e9ed;
}
.health-findings p {
  margin: 2px 0;
}
.charts,
.latest {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  gap: 12px;
}
.latest dt,
.muted {
  color: #5d6978;
}
.latest dd {
  margin: 2px 0 0;
  font-weight: 600;
}
</style>
