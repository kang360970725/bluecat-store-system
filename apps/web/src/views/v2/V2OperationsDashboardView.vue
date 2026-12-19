<template>
  <div class="page-stack">
    <div class="section-head">
      <div><h1>运营报表</h1><p>查看单门店日报、周报和月报。</p></div>
      <n-space>
        <n-radio-group v-model:value="periodType" size="small">
          <n-radio-button value="DAY">日报</n-radio-button><n-radio-button value="MONTH">月报</n-radio-button><n-radio-button value="WEEK">周报</n-radio-button>
        </n-radio-group>
        <n-select v-model:value="storeId" :options="storeOptions" class="store-select" placeholder="选择门店" />
        <n-date-picker v-if="periodType === 'MONTH'" v-model:formatted-value="month" type="month" value-format="yyyy-MM" :clearable="false" />
        <n-date-picker v-else-if="periodType === 'DAY'" v-model:formatted-value="dayDate" type="date" value-format="yyyy-MM-dd" :clearable="false" :is-date-disabled="disableDay" />
        <n-select
          v-else
          v-model:value="weekDate"
          :options="weekOptions"
          class="week-select"
          filterable
          placeholder="选择完整自然周"
        />
        <n-radio-group v-if="periodType === 'DAY'" v-model:value="dailyBasis" size="small" aria-label="日报统计口径">
          <n-radio-button value="HANDOVER">交班日</n-radio-button>
          <n-radio-button value="CALENDAR">自然日 00:00–00:00</n-radio-button>
        </n-radio-group>
        <n-button :loading="loading" @click="loadReport">刷新</n-button>
        <n-button v-if="periodType === 'DAY' ? dailyReport : report?.generated" :loading="exporting" @click="exportImage">导出图片</n-button>
        <n-button v-if="isSuperAdmin && periodType !== 'DAY' && !isLegacyWeek" type="primary" :loading="generating" @click="showGenerate = true">
          {{ report?.generated ? '重新生成' : '生成报表' }}
        </n-button>
      </n-space>
    </div>
    <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>
    <n-spin :show="loading || storesLoading">
      <n-empty v-if="!storeId" description="请选择门店" />
      <div v-else-if="periodType === 'DAY' && dailyReport" ref="reportElement" class="report-sheet">
        <header class="report-title">
          <div><h2>{{ storeDisplayName(dailyReport.store) }} · 运营日报（{{ dailyBasis === 'CALENDAR' ? '自然日' : '交班日' }}）</h2><p>{{ dailyReport.date }}</p></div>
        </header>
        <div class="daily-summary">
          <div>当日收入<strong>{{currencyText(dailyReport.summary.income)}}</strong></div>
          <div>当日网费 · X 网费 + 团购<strong>{{currencyText(dailyReport.summary.network)}}</strong></div>
        </div>
        <section class="report-panel">
          <div class="table-wrap"><table class="daily-income">
            <thead><tr><th>收入项目</th>
              <template v-if="dailyReport.shifts.length>1"><th v-for="shift in dailyReport.shifts" :key="shift.label">{{shift.label}}</th></template>
              <th>全天合计</th>
            </tr></thead>
            <tbody><tr v-for="row in dailyReport.summary.rows" :key="row.label" :class="{detail:row.detail}">
              <td>{{row.label}}</td>
              <template v-if="dailyReport.shifts.length>1"><td v-for="(value,index) in row.values" :key="index">{{currencyText(value)}}</td></template>
              <td>{{currencyText(row.amount)}}</td>
            </tr></tbody>
          </table></div>
        </section>
        <dl class="daily-visits">
          <div v-for="item in dailyReport.visits" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ metricText(item.value, 'COUNT') }}</dd></div>
        </dl>
        <p v-for="note in dailyReport.notes" :key="note" class="rank-note">{{ note }}</p>
      </div>
      <n-empty v-else-if="report && !report.generated" :description="report.error || '该周期尚未生成报表'" />
      <div v-else-if="report?.generated" ref="reportElement" class="report-sheet">
        <n-alert v-if="report.otaReview" type="warning" :bordered="false">
          本期或上期团购明细与原报表不符，无法核对刷单金额。相关金额和环比暂以“—”显示。
        </n-alert>
        <n-alert v-if="report.usageReview" type="warning" :bordered="false">
          本期或上期涉及历史重同步、时间异常或容量待核。请复核机时及环比，不可用于定价。
        </n-alert>
        <header class="report-title">
          <div><h2>{{ storeDisplayName(report.store) }} · {{ periodType === 'MONTH' ? '运营月报' : '运营周报' }}</h2><p>{{ report.startDate }} 至 {{ report.endDate }}</p></div>
          <div class="report-meta"><span>机器台数 {{ report.machineCount ?? report.store.machineCount }}</span><span>生成于 {{ generatedAtText }}</span></div>
        </header>
        <div class="report-grid">
          <section v-for="group in report.groups" :key="group.code" class="report-panel">
            <h3>{{ group.label }}</h3>
            <div class="table-wrap"><table>
              <thead><tr><th>指标</th><th>上期</th><th>本期</th><th>环比</th></tr></thead>
              <tbody><tr v-for="item in group.metrics" :key="item.code">
                <td>{{ item.label }}</td><td>{{ metricText(item.previous, item.unit) }}</td><td>{{ metricText(item.current, item.unit) }}</td>
                <td :class="changeClass(item.changeRate)">{{ changeText(item.changeRate) }}</td>
              </tr></tbody>
            </table></div>
          </section>
          <section class="report-panel">
            <h3>收入构成</h3>
            <div class="table-wrap"><table>
              <thead><tr><th>收款渠道</th><th>金额</th><th>占主营业务收入</th></tr></thead>
              <tbody><tr v-for="item in report.incomeComposition || []" :key="item.code">
                <td>{{ item.label }}</td><td>{{ currencyText(item.amount) }}</td><td>{{ percentText(item.percentage) }}</td>
              </tr></tbody>
            </table></div>
          </section>
          <section class="report-panel">
            <h3>团购收入构成</h3>
            <div class="table-wrap"><table>
              <thead><tr><th>类型</th><th>上期</th><th>本期</th><th>环比</th><th>占网费收入</th></tr></thead>
              <tbody><tr v-for="item in report.groupPurchase || []" :key="item.code">
                <td>{{ item.label }}</td><td>{{ currencyText(item.previousAmount) }}</td><td>{{ currencyText(item.currentAmount) }}</td>
                <td :class="changeClass(item.changeRate)">{{ changeText(item.changeRate) }}</td><td>{{ percentText(item.percentage) }}</td>
              </tr></tbody>
            </table></div>
          </section>
          <section v-for="ranking in report.rankings" :key="ranking.code" class="report-panel">
            <h3>{{ ranking.label }}</h3>
            <p v-if="ranking.note" class="rank-note">{{ ranking.note }}</p>
            <div v-if="ranking.rows.length" class="table-wrap">
              <table>
                <thead><tr><th>排名</th><th>{{ ranking.code === 'OFFLINE_RECHARGE' ? '实付本金档位' : '商品' }}</th><th>数量（{{ ranking.unit }}）</th></tr></thead>
                <tbody><tr v-for="(row, index) in ranking.rows" :key="index">
                  <td>{{ index + 1 }}</td><td>{{ row.label }}</td><td>{{ metricText(row.count, 'COUNT') }}</td>
                </tr></tbody>
              </table>
            </div>
            <p v-else-if="!ranking.note" class="rank-note">本期无记录</p>
          </section>
        </div>
      </div>
    </n-spin>
    <n-modal v-model:show="showGenerate" preset="card" title="生成报表">
      <p>请选择本次生成方式。重新同步会按当前周期重新获取 X 系统数据，耗时更长。</p>
      <n-space justify="end"><n-button @click="showGenerate = false">取消</n-button><n-button :loading="generating" @click="generate(false)">使用现有数据生成</n-button><n-button type="primary" :loading="generating" @click="generate(true)">重新同步后生成</n-button></n-space>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { toPng } from 'html-to-image';
import { NDatePicker, useMessage } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { getV2MasterDataOverview } from '@/api/v2-master-data';
import { generateV2OperationsReport, getV2OperationsDailyReport, getV2OperationsMonthlyReport, getV2OperationsWeeklyReport, type V2DailyReportBasis, type V2OperationsDailyReport, type V2OperationsMonthlyReport } from '@/api/v2-operations';
import { useAuthStore } from '@/stores/auth';
import { storeDisplayName } from '@/utils/store-display';

const chinaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const shiftMonth = (value: string, offset: number) => { const [year, month] = value.split('-').map(Number); return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7); };
const previousWeek = () => { const anchor = new Date(`${chinaDate}T00:00:00Z`); const weekday = anchor.getUTCDay(); return new Date(anchor.getTime() - (weekday + 7) * 86_400_000).toISOString().slice(0, 10); };
const formatWeekDay = (value: Date) => `${value.getUTCFullYear()}年${value.getUTCMonth() + 1}月${value.getUTCDate()}日`;
const auth = useAuthStore();
const message = useMessage();
const periodType = ref<'MONTH' | 'WEEK' | 'DAY'>('MONTH');
const dayDate = ref(new Date(new Date(`${chinaDate}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10));
const disableDay = (timestamp: number) => new Intl.DateTimeFormat('en-CA').format(new Date(timestamp)) >= chinaDate;
const dailyBasis = ref<V2DailyReportBasis>('HANDOVER');
const dailyReport = ref<V2OperationsDailyReport | null>(null);

const month = ref(shiftMonth(chinaDate.slice(0, 7), -1));
const weekDate = ref(previousWeek());
const isLegacyWeek = computed(() => periodType.value === 'WEEK' && new Date(`${weekDate.value}T00:00:00Z`).getUTCDay() === 1);
const storeId = ref<string | null>(null);
const stores = ref<Array<{ id: string; name: string; shortName?: string | null; status: string }>>([]);
const storesLoading = ref(false), loading = ref(false), generating = ref(false), exporting = ref(false), showGenerate = ref(false);
const error = ref('');
const report = ref<V2OperationsMonthlyReport | null>(null);
const reportElement = ref<HTMLElement | null>(null);
const isSuperAdmin = computed(() => auth.user?.roles.includes('super_admin') === true);
const storeOptions = computed(() => stores.value.map((item) => ({ label: storeDisplayName(item), value: item.id })));
const weekOptions = computed(() => {
  const latestSunday = new Date(`${previousWeek()}T00:00:00Z`);
  const options = (offset: number, label: string) => Array.from({ length: 160 }, (_, index) => {
    const start = new Date(latestSunday.getTime() - (index * 7 + offset) * 86_400_000);
    const end = new Date(start.getTime() + 6 * 86_400_000);
    return { value: start.toISOString().slice(0, 10), label: `${formatWeekDay(start)}—${formatWeekDay(end)}（${label}）` };
  });
  return [
    { type: 'group' as const, label: '周报', key: 'current', children: options(0, '周日至周六') },
    { type: 'group' as const, label: '历史周报', key: 'legacy', children: options(6, '周一至周日') }
  ];
});
const generatedAtText = computed(() => report.value?.generatedAt ? new Date(report.value.generatedAt).toLocaleString('zh-CN') : '—');

async function loadStores() { storesLoading.value = true; try { stores.value = (await getV2MasterDataOverview()).stores; storeId.value ||= storeOptions.value[0]?.value ?? null; } finally { storesLoading.value = false; } }
let reportRequest = 0;
async function loadReport() {
  const request = ++reportRequest;
  const id = storeId.value;
  const type = periodType.value;
  dailyReport.value = null;
  report.value = null;
  if (!id) {
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    if (type === 'DAY') {
      const result = await getV2OperationsDailyReport(id, dayDate.value, dailyBasis.value);
      if (request === reportRequest) dailyReport.value = result;
    } else {
      const result = type === 'MONTH' ? await getV2OperationsMonthlyReport(id, month.value) : await getV2OperationsWeeklyReport(id, weekDate.value);
      if (request === reportRequest) report.value = result;
    }
  } catch (caught) {
    if (request === reportRequest) error.value = caught instanceof Error ? caught.message : '运营报表暂不可用，请稍后重试。';
  } finally {
    if (request === reportRequest) loading.value = false;
  }
}
async function generate(resync: boolean) {
  if (!storeId.value || periodType.value === 'DAY' || isLegacyWeek.value) return;
  generating.value = true; error.value = '';
  try {
    report.value = await generateV2OperationsReport(storeId.value, { periodType: periodType.value, period: periodType.value === 'MONTH' ? month.value : weekDate.value, resync });
    showGenerate.value = false; message.success('报表已生成');
  } catch (caught) { error.value = caught instanceof Error ? caught.message : '报表生成失败，请稍后重试。'; } finally { generating.value = false; }
}
async function exportImage() {
  if (!reportElement.value || (!report.value && !dailyReport.value)) return;
  exporting.value = true;
  try {
    await nextTick();
    const reportNode = reportElement.value;
    const width = dailyReport.value ? Math.max(reportNode.offsetWidth, 820) : reportNode.offsetWidth;
    const dataUrl = await toPng(reportNode, { width, pixelRatio: 2, backgroundColor: '#f8fafc', cacheBust: true });
    const link = document.createElement('a');
    const daily = periodType.value === 'DAY' ? dailyReport.value : null;
    const snapshot = report.value;
    const store = daily?.store ?? snapshot?.store;
    const date = daily?.date ?? snapshot?.periodKey;
    if (!store || !date) return;
    link.download = `${store.shortName || store.name}-${date}-${daily ? '日报' : periodType.value === 'MONTH' ? '月报' : '周报'}.png`; link.href = dataUrl; link.click();
  } catch { message.error('图片导出失败，请稍后重试'); } finally { exporting.value = false; }
}
function money(value: number) { return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value); }
function currencyText(value: number | null) { return value == null ? '—' : `¥${money(value)}`; }
function metricText(value: number | null, unit: string) { if (value == null) return '—'; if (unit === 'CURRENCY') return `¥${money(value)}`; if (unit === 'PERCENT') return `${money(value * 100)}%`; if (unit === 'HOURS') return `${money(value)} 小时`; return money(value); }
function percentText(value: number | null) { return value == null ? '—' : `${money(value * 100)}%`; }
function changeText(value: number | null) { return value == null ? '—' : `${value > 0 ? '+' : ''}${money(value * 100)}%`; }
function changeClass(value: number | null) { return value == null ? '' : value > 0 ? 'positive' : value < 0 ? 'negative' : ''; }
watch([storeId, month, weekDate, dayDate, dailyBasis, periodType], loadReport);
let morningTimer: ReturnType<typeof setInterval> | undefined;
async function refreshPendingDaily() {
  const store = storeId.value;
  const now = new Date(Date.now() + 8 * 3600000);
  if (!store || document.hidden || loading.value || exporting.value ||
      periodType.value !== 'DAY' || dailyBasis.value !== 'HANDOVER' ||
      now.getUTCHours() < 6 || now.getUTCHours() >= 12 ||
      dayDate.value !== new Date(+now - 86400000).toISOString().slice(0, 10) ||
      !dailyReport.value?.shifts.some(row => !row.handedOverAt || row.amounts[2] == null || row.amounts[3] == null)) return;
  const request = ++reportRequest;
  try {
    const result = await getV2OperationsDailyReport(store, dayDate.value, 'HANDOVER');
    if (request === reportRequest && !exporting.value) dailyReport.value = result;
  } catch {
    // Keep the last readable snapshot until the next check.
  }
}
onMounted(async () => {
  morningTimer = setInterval(refreshPendingDaily, 120_000);
  await loadStores();
  await loadReport();
});
onUnmounted(() => { clearInterval(morningTimer); reportRequest++; });
</script>

<style scoped>
.daily-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr));background:#12376a;color:#d1e5ff;gap:16px;padding:18px 22px;border-radius:14px;margin-bottom:14px}
.daily-summary strong{display:block;color:#fff;font-size:28px;margin-top:4px}
.daily-income{min-width:448px;font-variant-numeric:tabular-nums}
.daily-income tr:not(.detail){background:#eff5fc;font-weight:650}
.daily-income tr.detail td:first-child{padding-left:28px;color:#506783}
.daily-income tbody tr:last-child{background:#dcecff;color:#1557ba;font-size:16px}
.daily-income th:first-child,.daily-income td:first-child{position:sticky;left:0;background:#f2f6fc}
.daily-income .detail td:first-child{background:white}
.daily-visits { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 12px; margin: 14px 0; }
.daily-visits div { border: 1px solid #dbe4ef; border-radius: 8px; padding: 10px 14px; }
.daily-visits dd { margin: 4px 0 0; font-size: 22px; font-weight: 650; }
.rank-note { padding: 0 12px; color: #64748b; }
.page-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }.section-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }.section-head h1, .report-title h2 { margin: 0; }.section-head p, .report-title p { margin: 6px 0 0; color: #64748b; }.store-select { width: 240px; }.week-select { width: min(360px, calc(100vw - 44px)); }
.report-sheet { padding: 22px; border-radius: 14px; background: #f8fafc; color: #0f172a; }.report-title { display: flex; justify-content: space-between; gap: 16px; padding: 0 4px 18px; }.report-meta { display: grid; gap: 6px; text-align: right; color: #64748b; }.report-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }.report-panel { background: white; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }.report-panel h3 { margin: 0; padding: 13px 16px; color: #dc2626; border-bottom: 1px solid #e2e8f0; }.table-wrap { overflow-x: auto; }table { width: 100%; border-collapse: collapse; }th, td { padding: 9px 12px; border-bottom: 1px solid #e5e7eb; text-align: right; white-space: nowrap; }th:first-child, td:first-child { text-align: left; }thead { background: #e0f2fe; }.positive { color: #16a34a; }.negative { color: #dc2626; }.generate-modal { width: min(560px, 90vw); }
@media (max-width: 900px) { .section-head, .report-title { flex-direction: column; }.report-grid { grid-template-columns: minmax(0, 1fr); }.report-meta { text-align: left; }.store-select { width: 100%; } }
</style>
