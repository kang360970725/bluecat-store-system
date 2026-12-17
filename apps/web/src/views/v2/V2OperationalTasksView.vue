<script setup lang="ts">
import TaskEvidenceThumb from './TaskEvidenceThumb.vue';
import { NDrawer,NDrawerContent,NBadge, NInputNumber, NPagination } from 'naive-ui';
import { NSelect } from '@/components/Select';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { API_BASE_URL, request } from '@/api/http';
import { useAuthStore } from '@/stores/auth';
import { browserUuid } from '@/utils/uuid';

interface Target {
  storeId: string;
  storeName: string;
  targetKey: string;
  targetName: string;
}

interface ChecklistItem {
  id: string;
  label: string;
  mode: 'CONFIRM' | 'PHOTO_REQUIRED';
}

interface CcOption {
  value: string;
  displayName: string;
  allStores: boolean;
  stores: string[];
}

interface ExtensionHistory {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reason: string;
  reviewNote: string | null;
  previousDueAt: string;
  newDueAt: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

interface PendingExtension {
  id: string;
  reason: string;
  previousDueAt: string;
  createdAt: string;
  canReview: boolean;
  task: {
    title: string;
    targetName: string;
    store: { name: string; status: string };
  };
}

interface Task {
  dispatchKey:string;
  targetKey:string;
  scheduleId?:string|null;
  id: string;
  title: string;
  referenceImageCount?: number;
  category?: string | null;
  description: string;
  targetName: string;
  store: { name: string };
  dueAt: string;
  status: 'PENDING' | 'CLAIMED' | 'SUBMITTED' | 'DONE';
  claimerName: string | null;
  submission: string | null;
  checklist: Array<string | ChecklistItem> | null;
  reviewMode: 'REQUIRED' | 'AUTO_COMPLETE';
  ccRecipients?: Array<{ accountId?: string; username: string }> | null;
  checklistConfirmed: boolean;
  checklistIssues: Record<string, string> | null;
  sourceIssue: {
    index: number;
    label: string;
    reason: string;
    submittedAt: string;
    evidenceIds?: string[];
  } | null;
  evidence: Array<{
    id: string;
    checklistItemId: string | null;
    byteSize: number;
  }>;
  extensions?: ExtensionHistory[];
  submittedAt: string | null;
  claimedAt: string | null;
  storeId: string;
  sourceTaskId: string | null;
  sourceTask?: { title: string } | null;
  _count?: { rectifications: number };
  reopenHistory: Array<{
    action: 'RETURN' | 'RELEASE';
    reason: string;
    createdAt: string;
    previousClaimerName?: string | null;
    previousSubmission?: string | null;
    checklistConfirmed?: boolean;
    checklistIssues?: Record<string, string>;
    evidence?: Array<{ id: string }>;
    previousSubmittedAt?: string | null;
  }>;
}

interface ManagementFilters {
  storeId: string | null;
  status: string | null;
  kind: string | null;
  keyword: string;
  focus: 'ISSUES' | 'OPEN_RECTIFICATIONS' | null;
}

const emptyFilters = (): ManagementFilters => ({
  storeId: null,
  status: null,
  kind: null,
  keyword: '',
  focus: null
});
const managementFilters = ref(emptyFilters());
const appliedFilters = ref(emptyFilters());
const managementPage = ref(1);
const hasNextPage = ref(false);
const expandedManagedTaskId = ref<string | null>(null);
const showManagementFilters = ref(false);
const appliedManagementFilterCount = computed(() => {
  const { status, kind } = appliedFilters.value;
  return [status, kind].filter(Boolean).length;
});
const managementStores = ref<
  Array<{ id: string; name: string; status: string }>
>([]);
const managementStoreOptions = computed(() =>
  managementStores.value.map((store) => ({
    value: store.id,
    label: store.status === 'OPERATING' ? store.name : `${store.name}（非营业）`
  }))
);
const statusOptions = [
  { label: '待认领', value: 'PENDING' },
  { label: '执行中', value: 'CLAIMED' },
  { label: '待确认', value: 'SUBMITTED' },
  { label: '已完成', value: 'DONE' },
  { label: '已逾期', value: 'EXPIRED' }
];
const kindOptions = [
  { label: '普通任务', value: 'TASK' },
  { label: '整改任务', value: 'RECTIFICATION' }
];
const managementQueues = [
  { label: '全部任务', status: null, focus: null },
  { label: '待确认', status: 'SUBMITTED', focus: null },
  { label: '已逾期', status: 'EXPIRED', focus: null },
  { label: '有异常', status: null, focus: 'ISSUES' },
  { label: '未关闭整改', status: null, focus: 'OPEN_RECTIFICATIONS' }
] as const;
const hasManagementFilters = computed(() => Object.values(appliedFilters.value).some(Boolean));

type Cadence = 'DAILY' | 'WEEKLY' | 'MONTHLY';
interface Schedule {
  targets: Array<Target & { enabled: boolean; pauseReason: string | null }>;
  version: string;
  storeCount: number;
  id: string;
  storeId: string;
  targetKey: string;
  description: string;
  checklist: Task['checklist'];
  reviewMode: Task['reviewMode'];
  ccRecipients: Array<{ accountId?: string; username: string }> | null;
  updatedAt: string;
  title: string;
  category?: string | null;
  targetName: string;
  cadence: Cadence;
  dueHours: number;
  enabled: boolean;
  nextRunAt: string;
  pauseReason: string | null;
  store: { name: string };
}
interface ManagementGroupStore {
  id: string;
  name: string;
  groupId: string | null;
  memberEmploymentIds: string[];
  employments: Array<{
    id: string;
    employee: { name: string; employeeNo: string };
    position: { name: string };
  }>;
}
interface EvidenceStorage {
  count: number;
  bytes: number;
  recentCount: number;
  recentBytes: number;
  draftCount: number;
  draftBytes: number;
  perImageLimitBytes: number;
  perSubmissionLimitBytes: number;
}
const managementGroups = ref<ManagementGroupStore[]>([]);
const storage = ref<EvidenceStorage>();
const formatStorage = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
type Reminder = Pick<Task, 'id' | 'title' | 'dueAt' | 'store'>;
const cadenceLabels: Record<Cadence, string> = {
  DAILY: '每天',
  WEEKLY: '每周',
  MONTHLY: '每月'
};
const cadenceOptions = [
  { value: 'ONCE', label: '一次性' },
  ...Object.entries(cadenceLabels).map(([value, label]) => ({ value, label }))
];

interface TaskInbox {
  unread: number;
  rows: Array<{
    id: string;
    kind: 'ASSIGNED' | 'SUBMITTED' | 'COMPLETED' | 'RETURNED' | 'CC' | 'RELEASED';
    reason: string | null;
    readAt: string | null;
    createdAt: string;
    task: { title: string; store: { name: string } };
  }>;
}
const inbox = ref<TaskInbox>({ unread: 0, rows: [] });
const inboxOpen = ref(false);
type WorkspaceSection =
  'mine' | 'dispatch' | 'manage' | 'automation' | 'settings';
const activeSection = ref<WorkspaceSection>('mine');
const sectionInitialized = ref(false);
const inboxLabels = {
  ASSIGNED: '收到新任务',
  SUBMITTED: '任务已提交',
  CC: '任务结果抄送',
  COMPLETED: '任务已确认完成',
  RETURNED: '任务被打回',
  RELEASED: '任务认领已释放'
};

const base = '/v2/operational-tasks';
const canManage = ref(false);
const workspaceTabs = computed(() =>
  ([
    { id: 'manage', label: '任务管理', requiresManagement: true },
    { id: 'mine', label: '我的任务' },
    { id: 'automation', label: '循环任务' },
    { id: 'settings', label: '任务配置', requiresManagement: true }
  ] satisfies { id: WorkspaceSection; label: string; requiresManagement?: boolean }[])
    .filter((tab) => !tab.requiresManagement || canManage.value)
);

function moveWorkspaceTab(event: KeyboardEvent, index: number) {
  const tabs = workspaceTabs.value;
  let next: number;
  switch (event.key) {
    case 'ArrowLeft':
      next = (index - 1 + tabs.length) % tabs.length;
      break;
    case 'ArrowRight':
      next = (index + 1) % tabs.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = tabs.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  activeSection.value = tabs[next].id;
  const tabList = (event.currentTarget as HTMLElement).parentElement;
  tabList?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
}
const canReport = ref(false);
const canReviewExtensions = ref(false);
const pendingExtensions = ref<PendingExtension[]>([]);
const extensionDialog = ref<{ task: Task } | { request: PendingExtension }>();
const extensionNote = ref('');
const extensionDue = ref('');
const extensionStatus = {
  PENDING: '待总部审核',
  APPROVED: '已通过',
  REJECTED: '已驳回'
};
const assigned = ref<Task[]>([]);
const assignedMode = ref<'ACTIVE' | 'HISTORY'>('ACTIVE');
const assignedPage = ref(1);
const hasNextAssigned = ref(false);
const managed = ref<Task[]>([]);
const targets = ref<Target[]>([]);
const selected = ref<string[]>([]);
const title = ref('');
const referenceFiles = ref<File[]>([]);
const referenceInput = ref<HTMLInputElement>();
const referenceError = ref('');
const category = ref('');
const suggestedCategories = ['巡店任务', '周任务', '月任务', '门店自查'];
const description = ref('');
const checklistDrafts = ref<ChecklistItem[]>([]);
const reviewMode = ref<'REQUIRED' | 'AUTO_COMPLETE'>('AUTO_COMPLETE');
const ccUsernames = ref<string[]>([]);
const ccCandidates = ref<CcOption[]>([]);
const ccLoading = ref(false);
const ccError = ref('');
const checkedItems = ref<Array<number | string>>([]);
const due = ref('');
const cadence = ref<'ONCE' | Cadence>('ONCE');
const dueHours = ref<number | null>(24);
const schedules = ref<Schedule[]>([]);
const scheduleQuery = ref('');
const schedulePage = ref(1);
const matchingSchedules = computed(() => {
  const q = scheduleQuery.value.trim().toLowerCase();
  return schedules.value.filter(s => !q || [s.title, s.category, ...s.targets.map(t => t.storeName + ' ' + t.targetName)]
    .some(value => value?.toLowerCase().includes(q)));
});
watch(scheduleQuery, () => { schedulePage.value = 1; });
watch(matchingSchedules, rows => {
  schedulePage.value = Math.min(schedulePage.value, Math.max(1, Math.ceil(rows.length / 20)));
});
const pageSchedules = computed(() => matchingSchedules.value.slice((schedulePage.value - 1) * 20, schedulePage.value * 20));
const reminders = ref<Reminder[]>([]);
const recurring = computed(() => cadence.value !== 'ONCE' && !sourceTask.value);
const dispatchAttempt = ref<{ id: string; signature: string }>();
const showDispatchErrors = ref(false);
const dispatchForm = ref<HTMLFormElement>();
const selectedTask = ref<Task>();
const editingSchedule = ref<Schedule>();
const sourceTask = ref<Task>();
const sourceItemIndex = ref<number>();
const issueNotes = ref<Record<string, string>>({});
const reopenTask = ref<Task>();
const reopenNote = ref('');
const reopenDue = ref('');
const visibleTargets = computed(() =>
  sourceTask.value
    ? targets.value.filter(
        (target) => target.storeId === sourceTask.value?.storeId
      )
    : targets.value
);
const submission = ref('');
const photos = ref<File[]>([]);
const itemPhotos = ref<Record<string, File>>({});
const photoError = ref('');
const previewUrl = ref('');
let previewRequest: AbortController | undefined;
const auth = useAuthStore();
const busy = ref(false);
const errorMessage = ref('');
const feedback = ref('');
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'short'
});
const targetValue = (target: Pick<Target, 'storeId' | 'targetKey'>) => `${target.storeId}/${target.targetKey}`;
const normalizedChecklist = (task?: Task): ChecklistItem[] =>
  (task?.checklist ?? []).map((item, index) =>
    typeof item === 'string'
      ? { id: String(index), label: item, mode: 'CONFIRM' }
      : item
  );
const structuredChecklist = (task?: Task) =>
  Boolean(task?.checklist?.some((item) => typeof item === 'object'));
const checklistLabel = (task: Task, id: string) =>
  normalizedChecklist(task).find((item) => item.id === id)?.label ??
  `检查项 ${id}`;
const addChecklistItem = () => {
  if (checklistDrafts.value.length >= 20) return;
  checklistDrafts.value.push({
    id: browserUuid(),
    label: '',
    mode: 'CONFIRM'
  });
};
const removeChecklistItem = (id: string) => {
  checklistDrafts.value = checklistDrafts.value.filter(
    (item) => item.id !== id
  );
};
const targetCategory = ref<'all' | 'management' | 'positions'>('all');
const targetOptions = computed(() =>
  visibleTargets.value.map((target) => ({
    value: targetValue(target),
    label: `${target.storeName} · ${target.targetName}`,
    managementGroup: target.targetKey.startsWith('group:')
  }))
);
const managementTargetOptions = computed(() => targetOptions.value.filter((option) => option.managementGroup));
const positionTargetOptions = computed(() => targetOptions.value.filter((option) => !option.managementGroup));
const options = computed(() => {
  if (targetCategory.value === 'management') return managementTargetOptions.value;
  if (targetCategory.value === 'positions') return positionTargetOptions.value;
  return [
    { type: 'group' as const, key: 'management', label: '门店管理组', children: managementTargetOptions.value },
    { type: 'group' as const, key: 'positions', label: '其他岗位', children: positionTargetOptions.value }
  ].filter((group) => group.children.length);
});
const targetFallbackOption = (value: string | number) =>
  targetOptions.value.find((option) => option.value === value) ?? { value, label: '原执行目标已失效，请重新选择' };
const selectedLabels = computed(() => {
  const labels = new Map(targetOptions.value.map(t => [t.value, t.label]));
  for (const t of editingSchedule.value?.targets ?? []) {
    if (!labels.has(targetValue(t))) labels.set(targetValue(t), t.storeName + ' · ' + t.targetName + '（失效）');
  }
  return labels;
});
const dispatchTargets = computed(() =>
  visibleTargets.value.filter((target) => selected.value.includes(targetValue(target)))
);
const dispatchTimeRequired = computed(() =>
  !editingSchedule.value || cadence.value !== editingSchedule.value.cadence
);
const dispatchTime = computed(() => due.value ? new Date(due.value + '+08:00') : undefined);

function openDispatchTimePicker(event: MouseEvent) {
  const input = event.currentTarget as HTMLInputElement;
  try {
    input.showPicker?.();
  } catch {
    // Browsers that restrict programmatic opening can still use the native control.
  }
}

const dispatchPreviewTime = computed(() => {
  const model = editingSchedule.value;
  if (!model) return null;
  const preview = dispatchTime.value ?? (!dispatchTimeRequired.value ? new Date(model.nextRunAt) : undefined);
  return preview && Number.isFinite(preview.getTime()) ? time.format(preview) : null;
});
const dispatchErrors = computed(() => {
  const targetCount = dispatchTargets.value.length;
  const timeValue = dispatchTime.value;
  return {
    title: title.value.trim() ? '' : '请填写任务名称',
    description: description.value.trim() ? '' : '请填写整单说明',
    targets: !targetCount ? '请选择任务执行门店和岗位'
      : targetCount !== selected.value.length ? '部分执行目标已失效，请重新选择'
      : targetCount > 50 ? '每批最多选择 50 个执行目标' : '',
    due: !timeValue && dispatchTimeRequired.value ? '请选择派发时间或截止时间'
      : timeValue && !Number.isFinite(timeValue.getTime()) ? '请输入有效的日期和时间'
      : timeValue && timeValue <= new Date(taskClock.value) ? '请选择晚于当前时间的日期和时间' : '',
    dueHours: recurring.value && (dueHours.value === null || !Number.isInteger(dueHours.value) || dueHours.value < 1 || dueHours.value > 168)
      ? '请填写 1 到 168 小时的完成时限' : '',
    checklist: checklistDrafts.value.some((item) => !item.label.trim())
      ? '请填写标红的任务项，或删除空项' : ''
  };
});
const selectedStoreKey = computed(() =>
  [
    ...new Set(
      visibleTargets.value
        .filter((target) => selected.value.includes(targetValue(target)))
        .map((target) => target.storeId)
    )
  ]
    .sort()
    .join(',')
);
const ccOptions = computed(() =>
  ccCandidates.value.map((account) => ({
    value: account.value,
    label: `${account.displayName} · ${
      account.allStores ? '全部门店' : account.stores.join('、')
    }`,
    disabled:
      ccUsernames.value.length >= 5 &&
      !ccUsernames.value.includes(account.value)
  }))
);
let ccLoadSequence = 0;
let pendingCcOptions: Promise<void> | undefined;

async function loadCcOptions(storeIds: string) {
  const sequence = ++ccLoadSequence;
  ccCandidates.value = [];
  ccError.value = '';
  if (!storeIds) {
    ccLoading.value = false;
    ccUsernames.value = [];
    return;
  }
  ccLoading.value = true;
  try {
    const rows = await request<CcOption[]>(
      `${base}/cc-options?storeIds=${encodeURIComponent(storeIds)}`
    );
    if (sequence !== ccLoadSequence) return;
    ccCandidates.value = rows;
    const available = new Set(rows.map((item) => item.value));
    ccUsernames.value = ccUsernames.value.filter((username) =>
      available.has(username)
    );
  } catch (error) {
    if (sequence === ccLoadSequence) ccError.value = (error as Error).message;
  } finally {
    if (sequence === ccLoadSequence) ccLoading.value = false;
  }
}

watch(selectedStoreKey, (storeIds) => { pendingCcOptions = loadCcOptions(storeIds); });
const taskClock = ref(Date.now());
const isExpired = (task: Task) => new Date(task.dueAt).getTime() <= taskClock.value;
const statusText = (task: Task) => {
  if (
    (task.status === 'PENDING' || task.status === 'CLAIMED') &&
    isExpired(task)
  )
    return '已逾期';
  return {
    PENDING: '待认领',
    CLAIMED: '执行中',
    SUBMITTED: '待确认',
    DONE: '已完成'
  }[task.status];
};
const managementStatusTone = (task: Task) => {
  if ((task.status === 'PENDING' || task.status === 'CLAIMED') && isExpired(task)) return 'error';
  return ({ PENDING: 'default', CLAIMED: 'info', SUBMITTED: 'warning', DONE: 'success' } as const)[task.status];
};

async function load(
  page = managementPage.value,
  filters = appliedFilters.value,
  refreshTargets = false,
  nextAssignedPage = assignedPage.value,
  nextAssignedMode = assignedMode.value
) {
  const query = new URLSearchParams({
    layout:'batch',
    page: String(page),
    assignedPage: String(nextAssignedPage),
    assignedMode: nextAssignedMode
  });
  if (filters.storeId) query.set('storeId', filters.storeId);
  if (filters.status) query.set('status', filters.status);
  if (filters.kind) query.set('kind', filters.kind);
  if (filters.focus) query.set('focus', filters.focus);
  if (filters.keyword.trim()) query.set('keyword', filters.keyword.trim());

  const data = await request<{
    canManage: boolean;
    canReport: boolean;
    canReviewExtensions: boolean;
    assigned: Task[];
    hasNextAssigned: boolean;
    reminders: Reminder[];
    managed: Task[];
    managementStores: Array<{ id: string; name: string; status: string }>;
    hasNext: boolean;
  }>(`${base}?${query}`);
  assigned.value = data.assigned;
  assignedPage.value = nextAssignedPage;
  assignedMode.value = nextAssignedMode;
  hasNextAssigned.value = data.hasNextAssigned;
  reminders.value = data.reminders;
  managed.value = data.managed;
  if (!data.managed.some((task) => task.id === expandedManagedTaskId.value)) {
    expandedManagedTaskId.value = null;
  }
  canManage.value = data.canManage;
  canReport.value = data.canReport;
  canReviewExtensions.value = data.canReviewExtensions;
  if (!sectionInitialized.value) {
    if (data.canManage && activeSection.value === 'mine')
      activeSection.value = 'manage';
    sectionInitialized.value = true;
  } else if (
    !data.canManage &&
    ['manage', 'settings'].includes(activeSection.value)
  ) {
    activeSection.value = 'mine';
  }
  managementStores.value = data.managementStores;
  managementPage.value = page;
  hasNextPage.value = data.hasNext;
  appliedFilters.value = { ...filters };

  if (refreshTargets) {
    const [nextTargets, nextSchedules] = await Promise.all([
      request<Target[]>(`${base}/targets`),
      request<Schedule[]>(`${base}/schedules`)
    ]);
    targets.value = nextTargets;
    schedules.value = nextSchedules;
    const available = new Set(targets.value.map(targetValue));
    selected.value = selected.value.filter((value) => available.has(value));
    if (data.canManage) {
      const [nextGroups, nextStorage] = await Promise.all([
        request<ManagementGroupStore[]>(`${base}/management-groups`),
        request<EvidenceStorage>(`${base}/evidence-storage`)
      ]);
      managementGroups.value = nextGroups;
      storage.value = nextStorage;
    } else {
      managementGroups.value = [];
      storage.value = undefined;
    }
  }
  if (refreshTargets || !data.canReviewExtensions) await loadExtensions();
}

function saveManagementGroup(store: ManagementGroupStore) {
  void run(async () => {
    await request(`${base}/management-groups/${encodeURIComponent(store.id)}`, {
      method: 'POST',
      body: JSON.stringify({ employmentIds: store.memberEmploymentIds })
    });
    feedback.value = `${store.name}门店管理组已保存`;
    await load(managementPage.value, appliedFilters.value, true);
  });
}

async function loadExtensions() {
  pendingExtensions.value = canReviewExtensions.value
    ? await request<PendingExtension[]>(`${base}/extensions`)
    : [];
}

function openExtension(target: { task: Task } | { request: PendingExtension }) {
  extensionDialog.value = target;
  extensionNote.value = '';
  extensionDue.value = '';
  errorMessage.value = '';
}

function submitExtension(approved?: boolean) {
  const dialog = extensionDialog.value;
  if (!dialog || !extensionNote.value.trim()) return;
  void run(async () => {
    if ('task' in dialog) {
      await request(
        `${base}/${encodeURIComponent(dialog.task.id)}/extensions`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: extensionNote.value.trim() })
        }
      );
      feedback.value = '补交申请已提交';
    } else {
      await request(
        `${base}/extensions/${encodeURIComponent(dialog.request.id)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            approved,
            note: extensionNote.value.trim(),
            dueAt: approved
              ? new Date(extensionDue.value + '+08:00').toISOString()
              : undefined
          })
        }
      );
      feedback.value = approved ? '任务已开放补交' : '补交申请已驳回';
    }
    extensionDialog.value = undefined;
    await load();
    await loadExtensions();
  });
}

function applyManagementFilters() {
  const filters = { ...managementFilters.value };
  void run(async () => {
    await load(1, filters);
    showManagementFilters.value = false;
  });
}

function selectManagementQueue(queue: (typeof managementQueues)[number]) {
  managementFilters.value.status = queue.status;
  managementFilters.value.focus = queue.focus;
  if (queue.focus) managementFilters.value.kind = null;
  applyManagementFilters();
}

function clearManagementFilters() {
  if (busy.value) return;
  managementFilters.value = emptyFilters();
  applyManagementFilters();
}

function browseAssigned(page: number, mode = assignedMode.value) {
  void run(() =>
    load(managementPage.value, appliedFilters.value, false, page, mode)
  );
}

function refresh() {
  return run(async () => {
    await load(managementPage.value, appliedFilters.value, true);
    inbox.value = await request<TaskInbox>(`${base}/inbox`);
  });
}

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  reminderRequest?.abort();
  busy.value = true;
  errorMessage.value = '';
  feedback.value = '';
  try {
    await action();
  } catch (error) {
    errorMessage.value = (error as Error).message;
  } finally {
    busy.value = false;
  }
}

async function dispatch() {
  if (busy.value) return;
  showDispatchErrors.value = true;
  taskClock.value = Date.now();
  if (referenceError.value || Object.values(dispatchErrors.value).some(Boolean)) {
    await nextTick();
    const firstInvalid = dispatchForm.value?.querySelector<HTMLElement>('[data-dispatch-invalid="true"]');
    firstInvalid?.scrollIntoView({ block: 'center' });
    return;
  }
  void run(async () => {
    await pendingCcOptions;
    const formTargets = dispatchTargets.value.map(({ storeId, targetKey }) => ({ storeId, targetKey }));
    const formTitle = title.value.trim();
    const formCategory = category.value.trim() || undefined;
    const formCcUsernames = [...new Set(ccUsernames.value)];
    const formDescription = description.value.trim();
    const checklist = checklistDrafts.value.map((item) => ({
      ...item, label: item.label.trim()
    }));
    if (
      checklist.length > 20 ||
      checklist.some((item) => item.label.length > 120) ||
      new Set(checklist.map((item) => item.label)).size !== checklist.length ||
      checklist.filter((item) => item.mode === 'PHOTO_REQUIRED').length > 12
    ) {
      throw new Error(
        '最多 20 个检查项、其中拍照项最多 12 个，名称不能重复且不超过 120 字'
      );
    }
    if(sourceTask.value && checklist.length && !checklist.some(item=>item.mode==='PHOTO_REQUIRED'))
      throw new Error('整改须提供现场照片，请将至少一个任务项设为拍照');
    const time = dispatchTime.value?.toISOString();
    const cadenceValue = cadence.value;
    const isRecurring = cadenceValue !== 'ONCE' && !sourceTask.value;
    if (isRecurring && (!formTargets.length || !dueHours.value)) {
      throw new Error('循环模板需要至少一个执行目标和完成时限');
    }
    const payload = isRecurring
      ? {
          title: formTitle,
          category: formCategory,
          description: formDescription,
          checklist,
          reviewMode: reviewMode.value,
          ccUsernames: formCcUsernames,
          cadence: cadenceValue,
          firstRunAt: time,
          dueHours: dueHours.value,
          targets: formTargets
        }
      : {
          title: formTitle,
          category: formCategory,
          description: formDescription,
          checklist,
          reviewMode: reviewMode.value,
          ccUsernames: formCcUsernames,
          dueAt: time,
          sourceTaskId: sourceTask.value?.id,
          sourceItemIndex: sourceTask.value ? sourceItemIndex.value : undefined,
          sourceSubmittedAt:
            sourceTask.value && sourceItemIndex.value !== undefined
              ? sourceTask.value.submittedAt
              : undefined,
          targets: formTargets
        };
    const signature = JSON.stringify({
      payload,
      references: referenceFiles.value.map((file) => [file.name, file.size, file.lastModified])
    });
    if (dispatchAttempt.value?.signature !== signature) {
      dispatchAttempt.value = { signature, id: browserUuid() };
    }
    const id = dispatchAttempt.value.id;
    if (editingSchedule.value) {
      const schedule = editingSchedule.value;
      await request(`${base}/schedules/${encodeURIComponent(schedule.id)}`, {
        method: 'PATCH', body: JSON.stringify({ ...payload, updatedAt: schedule.updatedAt, version: schedule.version })
      });
      feedback.value = '已保存，修改只用于后续派发';
      editingSchedule.value = undefined;
      activeSection.value = 'automation';
    } else if (isRecurring) {
      const result = await submitPublish('schedules', { ...payload, requestId: id });
      feedback.value = `已创建 1 个循环模板，覆盖 ${result.count} 个执行目标`;
    } else {
      const result = await submitPublish('dispatch', { ...payload, batchId: id });
      feedback.value = `已发布 ${result.count} 项任务`;
    }
    if(sourceTask.value) activeSection.value='manage';
    if(!sourceTask.value && !editingSchedule.value && activeSection.value==='dispatch'){
      try{sessionStorage.removeItem(draftKey())}catch{/* session storage unavailable */}
    }
    resetDispatchForm();
    if(activeSection.value==='dispatch')activeSection.value=isRecurring?'automation':canManage.value?'manage':'mine';
    await load(1, appliedFilters.value, isRecurring);
  });
}

function clearReferences() {
  referenceFiles.value = [];
  referenceError.value = '';
  if (referenceInput.value) referenceInput.value.value = '';
}

function chooseReferences(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  dispatchAttempt.value = undefined;
  if (files.length > 3 || files.some((file) => file.size > 5 * 1024 * 1024)) {
    clearReferences();
    referenceError.value = '最多选择 3 张图片，单张不超过 5 MB';
    return;
  }
  referenceError.value = '';
  referenceFiles.value = files;
}

function submitPublish(endpoint: 'schedules' | 'dispatch', payload: object) {
  if (!referenceFiles.value.length) {
    return request<{ count: number }>(`${base}/${endpoint}`, {
      method: 'POST', body: JSON.stringify(payload)
    });
  }
  const form = new FormData();
  form.set('payload', JSON.stringify(payload));
  for (const file of referenceFiles.value) form.append('references', file);
  return request<{ count: number }>(`${base}/${endpoint}-with-references`, {
    method: 'POST', body: form
  });
}

function resetDispatchForm() {
  targetCategory.value = 'all';
  cadence.value='ONCE';
  draftMessage.value='';
  showDispatchErrors.value = false;
  dispatchAttempt.value = undefined;
  title.value = '';
  clearReferences();
  category.value = '';
  description.value = '';
  checklistDrafts.value = [];
  reviewMode.value = 'AUTO_COMPLETE';
  ccUsernames.value = [];
  due.value = '';
  selected.value = [];
  sourceTask.value = undefined;
}

function cancelScheduleEdit() {
  resetDispatchForm();
  editingSchedule.value = undefined;
  cadence.value = 'ONCE';
  activeSection.value = 'automation';
}

function loadScheduleForm(schedule: Schedule, copy = false) {
  targetCategory.value = schedule.targets.every(t => t.targetKey.startsWith('group:')) ? 'management' : 'all';
  showDispatchErrors.value = false;
  clearReferences();
  sourceTask.value = undefined;
  editingSchedule.value = copy ? undefined : schedule;
  title.value = schedule.title;
  description.value = schedule.description;
  category.value = schedule.category ?? '';
  checklistDrafts.value = (schedule.checklist ?? []).map((item) =>
    typeof item === 'string' ? { id: browserUuid(), label: item, mode: 'CONFIRM' } : { ...item }
  );
  ccUsernames.value = schedule.ccRecipients?.map(({ accountId, username }) => accountId ? `id:${accountId}` : username) ?? [];
  reviewMode.value = schedule.reviewMode;
  selected.value = schedule.targets.map(targetValue);
  cadence.value = schedule.cadence;
  dueHours.value = schedule.dueHours;
  due.value = '';
  errorMessage.value = '';
  dispatchAttempt.value = undefined;
  activeSection.value = 'dispatch';
}

function toggleSchedule(schedule: Schedule, enabled = !schedule.enabled) {
  void run(async () => {
    await request(
      `${base}/schedules/${encodeURIComponent(schedule.id)}/enabled`,
      {
        method: 'POST',
        body: JSON.stringify({ enabled, version: schedule.version })
      }
    );
    schedules.value = await request<Schedule[]>(`${base}/schedules`);
    feedback.value = enabled ? '已恢复循环派发' : '已暂停循环派发';
  });
}

function archiveSchedule(schedule: Schedule) {
  return run(async () => {
    await request(
      `${base}/schedules/${encodeURIComponent(schedule.id)}/archive`,
      {
        method: 'POST', body: JSON.stringify({ version: schedule.version })
      }
    );
    schedules.value = schedules.value.filter(({ id }) => id !== schedule.id);
    feedback.value = '已移除循环模板，已发布的任务仍保留';
  });
}

function openSubmission(task: Task) {
  issueNotes.value = {};
  checkedItems.value = [];
  submission.value = '';
  photos.value = [];
  itemPhotos.value = {};
  photoError.value = '';
  errorMessage.value = '';
  selectedTask.value = task;
}

function chooseItemPhoto(itemId: string, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  photoError.value = '';
  if (!file) {
    const next = { ...itemPhotos.value };
    delete next[itemId];
    itemPhotos.value = next;
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    input.value = '';
    photoError.value = '单张照片不能超过 5 MB';
    return;
  }
  itemPhotos.value = { ...itemPhotos.value, [itemId]: file };
}

function choosePhotos(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  photoError.value = '';
  if (files.length > 3 || files.some((file) => file.size > 5 * 1024 * 1024)) {
    input.value = '';
    photos.value = [];
    photoError.value = '最多选择 3 张照片，每张不超过 5 MB';
    return;
  }
  photos.value = files;
}

function closePreview() {
  previewRequest?.abort();
  previewRequest = undefined;
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
}

async function openPhoto(taskId: string, evidenceId: string | number) {
  closePreview();
  errorMessage.value = '';
  const controller = new AbortController();
  previewRequest = controller;
  try {
    const response = await fetch(
      `${API_BASE_URL}${base}/${encodeURIComponent(taskId)}/${typeof evidenceId === 'number' ? 'references' : 'evidence'}/${encodeURIComponent(evidenceId)}`,
      {
        headers: { Authorization: `Bearer ${auth.accessToken}` },
        cache: 'no-store',
        signal: controller.signal
      }
    );
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('image/jpeg')
    ) {
      throw new Error('无法查看照片，请刷新任务或重新登录');
    }
    const blob = await response.blob();
    if (!controller.signal.aborted)
      previewUrl.value = URL.createObjectURL(blob);
  } catch (error) {
    if (!controller.signal.aborted)
      errorMessage.value = (error as Error).message;
  }
}

function act(task: Task, action: 'claim' | 'submit' | 'complete') {
  void run(async () => {
    let body: FormData | string | undefined;
    if (action === 'submit') {
      const items = normalizedChecklist(task);
      const structured = structuredChecklist(task);
      const requiredIds = items
        .filter((item) => item.mode === 'PHOTO_REQUIRED')
        .map((item) => item.id);
      if (
        task.sourceTaskId &&
        !photos.value.length &&
        !Object.keys(itemPhotos.value).length
      )
        throw new Error('请至少上传一张整改照片');
      if (requiredIds.some((id) => !itemPhotos.value[id]))
        throw new Error('请为每个拍照检查项上传一张照片');
      body = new FormData();
      body.set('submission', submission.value);
      if (structured) {
        body.set(
          'confirmedItems',
          JSON.stringify(checkedItems.value.map(String))
        );
      } else if (checkedItems.value.length) {
        body.set(
          'checkedItems',
          [...checkedItems.value]
            .sort((a, b) => Number(a) - Number(b))
            .join(',')
        );
      }
      const issues = Object.fromEntries(
        Object.entries(issueNotes.value)
          .filter(([, value]) => value.trim())
          .map(([key, value]) => [key, value.trim()])
      );
      if (Object.keys(issues).length)
        body.set('checklistIssues', JSON.stringify(issues));
      const photoItemIds: Array<string | null> = [];
      for (const itemId of requiredIds) {
        body.append('photos', itemPhotos.value[itemId]);
        photoItemIds.push(itemId);
      }
      for (const photo of photos.value) {
        body.append('photos', photo);
        photoItemIds.push(null);
      }
      if (photoItemIds.length)
        body.set('photoItemIds', JSON.stringify(photoItemIds));
    } else if (action === 'complete') {
      body = JSON.stringify({ submittedAt: task.submittedAt });
    }
    await request(`${base}/${encodeURIComponent(task.id)}/${action}`, {
      method: 'POST',
      body
    });
    selectedTask.value = undefined;
    photos.value = [];
    itemPhotos.value = {};
    await load();
    if(action==='complete')continueReview(task);
  });
}

function startRectification(task: Task, index?: number) {
  expandedManagedTaskId.value=null;
  targetCategory.value = 'all';
  showDispatchErrors.value = false;
  clearReferences();
  editingSchedule.value = undefined;
  sourceItemIndex.value = index;
  sourceTask.value = task;
  cadence.value = 'ONCE';
  reviewMode.value = 'REQUIRED';
  checklistDrafts.value = [];
  ccUsernames.value = [];
  title.value = `整改 · ${task.title}`.slice(0, 120);
  category.value = task.category ?? '';
  description.value =
    index === undefined
      ? ''
      : `${normalizedChecklist(task)[index]?.label}：${
          task.checklistIssues?.[normalizedChecklist(task)[index]?.id]
        }`;
  due.value = '';
  const sameTarget=visibleTargets.value.find(t=>t.targetKey===task.targetKey);
  selected.value = sameTarget ? [targetValue(sameTarget)] : [];
  errorMessage.value = '';
  activeSection.value = 'dispatch';
}

function openReopen(task: Task) {
  reopenTask.value = task;
  reopenNote.value = '';
  reopenDue.value = '';
  errorMessage.value = '';
}

function confirmReopen() {
  const task = reopenTask.value;
  if (!task || !reopenNote.value.trim()) return;
  const release = task.status === 'CLAIMED';
  if (release ? !task.claimedAt : !reopenDue.value) return;
  void run(async () => {
    const reason = reopenNote.value.trim();
    await request(
      `${base}/${encodeURIComponent(task.id)}/${release ? 'release' : 'reopen'}`,
      {
        method: 'POST',
        body: JSON.stringify(
          release
            ? { reason, claimedAt: task.claimedAt }
            : {
                reason,
                dueAt: new Date(reopenDue.value + '+08:00').toISOString(),
                submittedAt: task.submittedAt
              }
        )
      }
    );
    feedback.value = release
      ? '已释放认领，任务回到待认领'
      : '已打回并重新开放认领';
    reopenTask.value = undefined;
    await load();
    if(!release)continueReview(task);else expandedManagedTaskId.value=null;
  });
}

let reminderTimer: ReturnType<typeof setInterval> | undefined;
let reminderRequest: AbortController | undefined;

function readMessage(id: string) {
  void run(async () => {
    await request(`${base}/inbox/${encodeURIComponent(id)}/read`, {
      method: 'POST'
    });
    inbox.value = await request<TaskInbox>(`${base}/inbox`);
  });
}

async function refreshReminders() {
  if (busy.value || reminderRequest || document.hidden) return;
  const controller = new AbortController();
  reminderRequest = controller;
  try {
    const [items, messages] = await Promise.all([
      request<Reminder[]>(`${base}/reminders`, { signal: controller.signal }),
      request<TaskInbox>(`${base}/inbox`, { signal: controller.signal })
    ]);
    if (!controller.signal.aborted && !busy.value) {
      reminders.value = items;
      inbox.value = messages;
    }
  } catch {
    // A later refresh can retry without interrupting task editing.
  } finally {
    if (reminderRequest === controller) reminderRequest = undefined;
  }
}

const batchSelection = ref('');
const storePanel = ref<HTMLElement>();
const continuous = ref(true);
const batches = computed(() => {
  const map = new Map<string, Task[]>();
  for (const t of managed.value) {
    const key = t.dispatchKey || t.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  return Array.from(map, ([key, rows]) => {
    const stores = new Set(rows.map((t) => t.storeId));
    const open = new Set(rows.filter((t) => t.status !== 'DONE').map((t) => t.storeId));
    const pending = rows.filter((t) => t.status === 'SUBMITTED').length;
    const late = rows.filter((t) => statusText(t) === '已逾期').length;
    const done = stores.size - open.size;
    const priority = (t: Task) => {
      const filter = appliedFilters.value;
      if (filter.focus === 'ISSUES' && Object.keys(t.checklistIssues ?? {}).length) return -1;
      if (filter.status && (statusText(t) === '已逾期' ? 'EXPIRED' : t.status) === filter.status)
        return -1;
      return t.status === 'SUBMITTED' ? 0 : statusText(t) === '已逾期' ? 1 : t.status === 'DONE' ? 4 : 2;
    };
    const sorted = [...rows].sort(
      (a, b) => priority(a) - priority(b) || a.store.name.localeCompare(b.store.name, 'zh-CN')
    );
    return {
      key,
      rows: sorted,
      first: sorted[0],
      done,
      total: stores.size,
      pending,
      late,
      targets: [...new Set(rows.map((t) => t.targetName))].join('、'),
      dates: new Set(rows.map((t) => t.dueAt)).size,
      issues: rows.filter((t) => Object.keys(t.checklistIssues ?? {}).length).length
    };
  });
});
watch(
  () => auth.user?.id,
  () => {
    resetDispatchForm();
    editingSchedule.value = undefined;
    expandedManagedTaskId.value = null;
    managed.value = [];
    assigned.value = [];
    closePreview();
  }
);
const currentBatch = computed(
  () => batches.value.find((b) => b.key === batchSelection.value) ?? batches.value[0]
);
const reviewRows = computed(() => managed.value.filter((t) => t.id === expandedManagedTaskId.value));
function selectBatch(key: string) {
  batchSelection.value = key;
  void nextTick(() => {
    storePanel.value?.scrollTo(0, 0);
    if (window.innerWidth <= 1100) storePanel.value?.scrollIntoView({ block: 'start' });
  });
}
function continueReview(before: Task) {
  const ready = batches.value
    .flatMap((b) => b.rows)
    .filter((t) => t.status === 'SUBMITTED' && t.id !== before.id);
  const next = continuous.value
    ? (ready.find((t) => t.dispatchKey === before.dispatchKey) ?? ready[0])
    : undefined;
  expandedManagedTaskId.value = next?.id ?? null;
  if (next) batchSelection.value = next.dispatchKey;
}
const drawerCategory = ref('all');
const choosing = ref(false);
const choosingKeys = ref<string[]>([]);
const targetSearch = ref('');
const optionsInDrawer = computed(() =>
  targetOptions.value.filter(
    (o) =>
      (drawerCategory.value === 'all' ||
        o.managementGroup === (drawerCategory.value === 'management')) &&
      o.label.toLowerCase().includes(targetSearch.value.trim().toLowerCase())
  )
);
function chooseTargets() {
  choosingKeys.value = [...selected.value];
  targetSearch.value = '';
  drawerCategory.value = 'all';
  choosing.value = true;
}
function selectVisible(all: boolean) {
  const visible = new Set(optionsInDrawer.value.map((o) => o.value));
  choosingKeys.value = all
    ? [...new Set([...choosingKeys.value, ...visible])]
    : choosingKeys.value.filter((k) => !visible.has(k));
}
const draftMessage = ref('');
const draftKey = () => 'ops-dispatch-v1:' + auth.user?.id;
function currentDraft() {
  return {
    title: title.value,
    category: category.value,
    description: description.value,
    checklist: checklistDrafts.value,
    selected: selected.value,
    due: due.value,
    cadence: cadence.value,
    hours: dueHours.value,
    review: reviewMode.value,
    cc: ccUsernames.value,
    images: referenceFiles.value.length
  };
}
function saveDraft() {
  if (!auth.user || editingSchedule.value || sourceTask.value || activeSection.value !== 'dispatch')
    return;
  try {
    const data = currentDraft();
    if (
      !data.title &&
      !data.description &&
      !data.checklist.length &&
      !data.selected.length &&
      !data.category &&
      !data.due &&
      !data.images
    ) {
      sessionStorage.removeItem(draftKey());
      draftMessage.value = '';
      return;
    }
    sessionStorage.setItem(draftKey(), JSON.stringify(data));
    draftMessage.value = '本标签页已保存草稿' + (data.images ? ' · 刷新后需重选参考图' : '');
  } catch {
    draftMessage.value = '浏览器未能保存草稿';
  }
}
watch(currentDraft, saveDraft, { deep: true });
function openPublish() {
  if (activeSection.value === 'dispatch' && !editingSchedule.value && !sourceTask.value) return;
  if (editingSchedule.value || sourceTask.value) {
    resetDispatchForm();
    editingSchedule.value = undefined;
  }
  activeSection.value = 'dispatch';
  try {
    const raw = sessionStorage.getItem(draftKey());
    if (!raw || title.value || description.value) return;
    const d = JSON.parse(raw) as ReturnType<typeof currentDraft>;
    title.value = d.title;
    category.value = d.category;
    description.value = d.description;
    checklistDrafts.value = d.checklist;
    selected.value = d.selected;
    due.value = d.due;
    cadence.value = d.cadence;
    dueHours.value = d.hours;
    reviewMode.value = d.review;
    ccUsernames.value = d.cc;
    feedback.value = d.images ? '已恢复草稿，请重新选择参考图' : '已恢复上次未发布的草稿';
  } catch {
    draftMessage.value = '无法恢复本地草稿';
  }
}
onMounted(() => {
  void refresh();
  reminderTimer = setInterval(() => {
    taskClock.value = Date.now();
    void refreshReminders();
  }, 60_000);
});
onUnmounted(() => {
  clearInterval(reminderTimer);
  reminderRequest?.abort();
  closePreview();
});
</script>

<template>
  <section class="task-workspace space-y-4">
    <header class="workspace-header">
      <div>
        <h1 class="workspace-title">运营任务</h1>
      </div>
      <n-space align="center">

        <n-badge :value="inbox.unread" :max="99">
          <n-button @click="inboxOpen = true">任务消息</n-button>
        </n-badge>
        <RouterLink v-if="canReport" to="/v2/operational-tasks/report">
          <n-button>统计与导出</n-button>
        </RouterLink>
        <n-button :loading="busy" :disabled="busy" @click="refresh">
          刷新数据
        </n-button>
        <n-button type="primary" :disabled="busy" @click="openPublish">＋ 发布任务</n-button>
      </n-space>
    </header>

    <div class="workspace-nav" role="tablist" aria-label="运营任务导航">
      <button
        v-for="(tab, index) in workspaceTabs"
        :id="'task-tab-' + tab.id"
        :key="tab.id"
        type="button"
        role="tab"
        class="workspace-tab"
        :aria-selected="activeSection === tab.id"
        :tabindex="activeSection === tab.id || (activeSection==='dispatch' && index===0) ? 0 : -1"
        aria-controls="task-workspace-panel"
        @click="activeSection = tab.id"
        @keydown="moveWorkspaceTab($event, index)"
      >
        {{ tab.label }}
      </button>
    </div>

    <n-alert
      v-if="errorMessage && !selectedTask && !reopenTask && !extensionDialog"
      type="error"
      >{{ errorMessage }}</n-alert
    >
    <n-alert v-if="feedback" type="success">{{ feedback }}</n-alert>

    <n-modal :show="inboxOpen" @update:show="inboxOpen = $event">
      <n-card
        size="small"
        title="任务消息"
        class="message-dialog"
        closable
        @close="inboxOpen = false"
      >
        <template #header-extra>
          <span class="message-count">{{ inbox.unread }} 条未读</span>
        </template>
        <div class="message-list">
          <p v-if="!inbox.rows.length">暂无任务消息</p>
          <p v-else>最多显示 30 条，未读优先。</p>
          <div
            v-for="message in inbox.rows"
            :key="message.id"
            class="border-b py-2"
          >
            <p class="font-semibold">
              {{ inboxLabels[message.kind] }} · {{ message.task.title }}
            </p>
            <p>
              {{ message.task.store.name }} ·
              {{ time.format(new Date(message.createdAt)) }}
            </p>
            <p v-if="message.reason" class="whitespace-pre-wrap break-words">
              {{ message.reason }}
            </p>
            <n-button
              v-if="!message.readAt"
              size="tiny"
              :disabled="busy"
              @click="readMessage(message.id)"
              >标为已读</n-button
            >
          </div>
        </div>
      </n-card>
    </n-modal>

    <div
      id="task-workspace-panel"
      class="space-y-4"
      role="tabpanel"
      :aria-labelledby="activeSection==='dispatch'?'task-dispatch':'task-tab-' + activeSection"
      tabindex="0"
    >
    <n-card
      v-if="canManage"
      v-show="activeSection === 'settings'"
      title="门店任务执行组"
    >
      <n-alert type="info" :bordered="false" class="mb-3">
        门店管理组只决定谁能共同处理本店任务，不会改变员工岗位、薪资或账号权限；组内任意一人提交后，本店任务即不再需要其他成员重复完成。
      </n-alert>
      <div
        v-for="store in managementGroups"
        :key="store.id"
        class="border-b py-3"
      >
        <strong>{{ store.name }} · 门店管理组</strong>
        <n-select
          v-model:value="store.memberEmploymentIds"
          multiple
          filterable
          :options="
            store.employments.map((employment) => ({
              value: employment.id,
              label: `${employment.employee.name} · ${employment.position.name} · ${employment.employee.employeeNo}`
            }))
          "
          placeholder="选择本店任职或分配到本店的管理人员"
          :disabled="busy"
        />
        <n-button
          class="mt-2"
          size="small"
          :disabled="busy"
          @click="saveManagementGroup(store)"
        >
          保存本店执行组
        </n-button>
      </div>
    </n-card>

    <n-card
      v-if="canManage && storage"
      v-show="activeSection === 'settings'"
      title="任务图片存储"
    >
      <p>
        当前 {{ storage.count }} 张，共 {{ formatStorage(storage.bytes) }}；最近
        30 天 {{ storage.recentCount }} 张，共
        {{ formatStorage(storage.recentBytes) }}。
      </p>
      <p v-if="storage.draftCount">
        另有 {{ storage.draftCount }} 张未提交暂存图片，共
        {{ formatStorage(storage.draftBytes) }}，24 小时后失效，后台每小时清理。
      </p>
      <p>
        上传原图单张不超过 5 MB，服务端压缩后单张不超过
        {{
          formatStorage(storage.perImageLimitBytes)
        }}，单次提交压缩后总量不超过
        {{
          formatStorage(storage.perSubmissionLimitBytes)
        }}。历史证据用于审计，不自动删除。
      </p>
    </n-card>

    <n-card
      v-show="activeSection === 'dispatch'"
      id="task-dispatch"
      :title="editingSchedule ? '编辑循环模板' : sourceTask ? '派发整改' : '发布任务'"
    >
      <n-space v-if="sourceTask" class="mb-3" align="center">
        <span
          >来源：{{ sourceTask.title }} · {{ sourceTask.store.name
          }}<template v-if="sourceItemIndex !== undefined">
            ·
            {{
              normalizedChecklist(sourceTask)[sourceItemIndex]?.label
            }}</template
          ></span
        >
        <n-button
          size="small"
          :disabled="busy"
          @click="
            resetDispatchForm(); activeSection = 'manage';
          "
          >取消整改派发</n-button
        >
      </n-space>
      <n-space v-if="editingSchedule" class="mb-3" align="center">
        <span>只调整以后派发的任务，已派发的任务保留原要求和结果。</span>
        <n-button v-if="canManage" size="small" :disabled="busy" @click="activeSection = 'settings'">维护门店执行组</n-button>
        <n-button size="small" :disabled="busy" @click="cancelScheduleEdit">取消编辑</n-button>
      </n-space>
      <form ref="dispatchForm" class="compose" novalidate @submit.prevent="dispatch">
        <section class="sheet space-y-3">
        <div class="scope-title"><h3><span>1</span>任务内容</h3><small v-if="!editingSchedule && !sourceTask">{{ draftMessage }}</small></div>
        <strong>任务名称</strong>
        <n-input
          v-model:value="title"
          maxlength="120"
          placeholder="任务名称"
          :status="showDispatchErrors && dispatchErrors.title ? 'error' : undefined"
          :data-dispatch-invalid="showDispatchErrors && Boolean(dispatchErrors.title)"
          :disabled="busy"
        />
        <p v-if="showDispatchErrors && dispatchErrors.title" class="dispatch-field-error" role="alert">{{ dispatchErrors.title }}</p>
        <label class="block">
          任务类型（选填）
          <input
            v-model="category"
            list="task-category-suggestions"
            maxlength="40"
            class="task-category-input"
            placeholder="选择或输入任务类型"
            :disabled="busy"
          />
          <datalist id="task-category-suggestions">
            <option
              v-for="suggestion in suggestedCategories"
              :key="suggestion"
              :value="suggestion"
            />
          </datalist>
        </label>
        <strong>整单说明</strong>
        <n-input
          v-model:value="description"
          type="textarea"
          maxlength="3000"
          placeholder="整单说明，例如巡店范围或统一要求"
          :status="showDispatchErrors && dispatchErrors.description ? 'error' : undefined"
          :data-dispatch-invalid="showDispatchErrors && Boolean(dispatchErrors.description)"
          :disabled="busy"
        />
        <p v-if="showDispatchErrors && dispatchErrors.description" class="dispatch-field-error" role="alert">{{ dispatchErrors.description }}</p>
        <label v-if="!editingSchedule" class="block">
          参考图片（选填，最多 3 张，单张不超过 5 MB）
          <input ref="referenceInput" type="file" class="block mt-1" multiple
            accept="image/jpeg,image/png,image/webp" :disabled="busy" @change="chooseReferences" />
        </label>
        <n-button v-if="referenceFiles.length || referenceError" size="small" :disabled="busy" @click="clearReferences">
          清空图片
        </n-button>
        <n-alert v-if="referenceError" type="error">{{ referenceError }}</n-alert>
        <fieldset class="min-w-0 space-y-3 rounded-lg border p-3">
          <legend class="px-1 font-semibold">任务项</legend>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="m-0 text-sm">逐项添加要执行的内容和完成方式，最多 20 项，其中拍照项最多 12 项。</p>
            <n-button size="small" type="primary" secondary
              :disabled="busy || checklistDrafts.length >= 20" @click="addChecklistItem">
              添加任务项
            </n-button>
          </div>
          <p v-if="showDispatchErrors && dispatchErrors.checklist" class="dispatch-field-error" role="alert">{{ dispatchErrors.checklist }}</p>
          <div v-for="(item, index) in checklistDrafts" :key="item.id"
            class="grid min-w-0 gap-2 rounded border p-2 md:grid-cols-[minmax(0,1fr)_auto]">
            <n-input v-model:value="item.label" :placeholder="`任务项 ${index + 1}，例如检查收银台`"
              :aria-label="`任务项 ${index + 1} 内容`" maxlength="120"
              :status="showDispatchErrors && !item.label.trim() ? 'error' : undefined"
              :data-dispatch-invalid="showDispatchErrors && !item.label.trim()" :disabled="busy" />
            <div class="flex flex-wrap items-center gap-2">
              <n-radio-group v-model:value="item.mode" :aria-label="`任务项 ${index + 1} 完成方式`" :disabled="busy">
                <n-radio-button value="CONFIRM">直接确认</n-radio-button>
                <n-radio-button value="PHOTO_REQUIRED">需要照片</n-radio-button>
              </n-radio-group>
              <n-button :disabled="busy" :aria-label="`删除任务项 ${index + 1}`" @click="removeChecklistItem(item.id)">删除</n-button>
            </div>
          </div>
        </fieldset>
        </section>
        <div class="space-y-3 min-w-0">
        <section class="sheet space-y-3">
        <div class="scope-title"><h3><span>2</span>执行范围</h3><n-button size="small" type="primary" secondary :disabled="busy" @click="chooseTargets">增删门店</n-button></div>
        <strong>{{selectedStoreKey?selectedStoreKey.split(',').length:0}} 家门店 · {{selected.length}} 个执行目标</strong>
        <n-select
          v-model:value="selected"
          :options="options"
          :fallback-option="targetFallbackOption"
          multiple
          filterable
          :max-tag-count="editingSchedule ? 1 : 4"
          :status="showDispatchErrors && dispatchErrors.targets ? 'error' : undefined"
          :data-dispatch-invalid="showDispatchErrors && Boolean(dispatchErrors.targets)"
          :placeholder="targetCategory === 'management' ? '按门店搜索并添加管理组' : '按门店或岗位搜索'"
          :disabled="busy"
        />
        <div v-if="editingSchedule && selected.length" class="schedule-chips">
          <button v-for="key in selected" :key="key" type="button" :disabled="busy"
            :aria-label="'移除' + selectedLabels.get(key)" @click="selected = selected.filter(item => item !== key)">
            {{ selectedLabels.get(key) }} ×
          </button>
        </div>
        <p v-if="targetCategory === 'management' && !managementTargetOptions.length">
          当前范围内没有可选的门店管理组，请先维护本店执行组。
        </p>
        <p v-if="showDispatchErrors && dispatchErrors.targets" class="dispatch-field-error" role="alert">{{ dispatchErrors.targets }}</p>
        <p>
          可选择门店岗位或门店管理组；同一执行组只需一人提交，系统自动记录实际完成人。
        </p>
        </section><section class="sheet space-y-3">
        <h3><span>3</span>派发与验收</h3>
        <strong>验收方式</strong>
        <n-select
          v-model:value="reviewMode"
          :options="[
            { label: '提交即完成', value: 'AUTO_COMPLETE' },
            { label: '提交后需要审核', value: 'REQUIRED' }
          ]"
          :disabled="busy"
        />
        <strong v-if="!sourceTask">派发频率</strong>
        <n-select
          v-if="!sourceTask"
          v-model:value="cadence"
          :options="editingSchedule ? cadenceOptions.slice(1) : cadenceOptions"
          :disabled="busy"
        />
        <strong>结果抄送账号（选填）</strong>
        <n-select
          v-model:value="ccUsernames"
          :options="ccOptions"
          multiple
          filterable
          :max-tag-count="3"
          :loading="ccLoading"
          :disabled="busy || !selectedStoreKey"
          placeholder="结果抄送账号（选填，最多 5 个）"
        />
        <p v-if="selectedStoreKey && !ccLoading && !ccOptions.length">
          当前没有同时具备全部已选门店任务管理权限的可用账号。
        </p>
        <n-alert type="info" :bordered="false">
          抄送人仅接收提交结果，不参与执行。可选账号须有全部已选门店的任务管理权限。
        </n-alert>
        <n-alert v-if="ccError" type="error" :bordered="false">{{
          ccError
        }}</n-alert>
        <section class="dispatch-schedule">
          <label for="task-dispatch-time" class="dispatch-time-label">
            {{ editingSchedule ? '调整下次派发时间' : recurring ? '首次派发时间' : '截止时间' }}
            <span>北京时间 · {{ dispatchTimeRequired ? '必填' : '选填' }}</span>
          </label>
          <input id="task-dispatch-time" v-model="due" class="dispatch-time-input"
            type="datetime-local"
            :aria-required="dispatchTimeRequired"
            :aria-invalid="showDispatchErrors && Boolean(dispatchErrors.due)"
            :data-dispatch-invalid="showDispatchErrors && Boolean(dispatchErrors.due)"
            aria-describedby="task-dispatch-time-help"
            :disabled="busy"
            @click="openDispatchTimePicker"
          />
          <p v-if="showDispatchErrors && dispatchErrors.due" class="dispatch-field-error" role="alert">{{ dispatchErrors.due }}</p>
          <p id="task-dispatch-time-help" v-if="editingSchedule">
            {{ dispatchTimeRequired ? '已调整循环周期，请指定下次派发时间。' : '留空沿用原派发时间。' }}
            <template v-if="dispatchPreviewTime">预计下次派发 {{ dispatchPreviewTime }}。</template>
            {{ editingSchedule.enabled ? '' : '模板当前暂停。' }}
          </p>
          <label v-if="recurring" class="dispatch-time-label">
            每次任务的完成时限（小时）
            <n-input-number
              v-model:value="dueHours"
              :min="1"
              :max="168"
              :precision="0"
              :status="showDispatchErrors && dispatchErrors.dueHours ? 'error' : undefined"
              :data-dispatch-invalid="showDispatchErrors && Boolean(dispatchErrors.dueHours)"
              :disabled="busy"
            />
          </label>
          <p v-if="showDispatchErrors && dispatchErrors.dueHours" class="dispatch-field-error" role="alert">{{ dispatchErrors.dueHours }}</p>
        </section>
        <p v-if="recurring && !editingSchedule">
          所有所选门店共用一个循环模板，按门店和岗位分别派发。每月日期不足时，安排在当月最后一天。
        </p>
        <p v-else-if="selected.length > 50">每批最多派发 50 项任务</p>
        </section></div>
        <div class="compose-footer">
        <p aria-live="polite"><b>{{checklistDrafts.length}} 个任务项 · {{checklistDrafts.filter(t=>t.mode==='PHOTO_REQUIRED').length}} 项需拍照</b>　
        <template v-if="selected.length">
          已选 {{ selectedStoreKey.split(',').length }} 家门店、{{
            selected.length
          }}
          个执行组。{{ recurring ? (editingSchedule ? '保存后从下次派发生效。' : '将创建 1 个循环模板。') : `将发布 ${selected.length} 项任务。` }}
          </template><template v-if="ccUsernames.length"
            >提交结果时将抄送 {{ ccUsernames.length }} 人。</template
          >
        </p>
        <n-button
          attr-type="submit"
          type="primary"
          :disabled="busy"
        >
          {{
            editingSchedule ? '保存模板' : recurring ? '创建循环任务' : sourceTask ? '发布整改' : '立即发布'
          }}
        </n-button>
        </div>
      </form>
      <n-drawer v-model:show="choosing" width="min(490px, 100vw)">
        <n-drawer-content title="选择门店与岗位" closable>
          <div class="space-y-3">
            <n-radio-group v-model:value="drawerCategory"
              ><n-radio-button value="all">全部</n-radio-button
              ><n-radio-button value="management">门店管理组</n-radio-button
              ><n-radio-button value="positions">其他岗位</n-radio-button></n-radio-group
            >
            <n-input v-model:value="targetSearch" clearable placeholder="搜索门店或岗位" />
            <n-space
              ><n-button size="small" @click="selectVisible(true)">全选当前结果</n-button
              ><n-button size="small" @click="selectVisible(false)">取消当前结果</n-button></n-space
            >
            <p v-if="!optionsInDrawer.length">暂无匹配的门店或岗位</p>
            <label v-for="opt in optionsInDrawer" :key="opt.value" class="picker-row"
              ><input type="checkbox" v-model="choosingKeys" :value="opt.value" />{{ opt.label }}</label
            >
          </div>
          <template #footer
            ><n-space align="center"
              ><span>已选 {{ choosingKeys.length }} / 50 个目标</span
              ><n-button @click="choosing = false">取消</n-button
              ><n-button
                type="primary"
                :disabled="choosingKeys.length > 50"
                @click="
                  selected = choosingKeys;
                  targetCategory = 'all';
                  choosing = false;
                "
                >确认选择</n-button
              ></n-space
            ></template
          >
        </n-drawer-content>
      </n-drawer>
    </n-card>

    <n-card
      v-show="activeSection === 'automation'"
      :title="`循环模板（${schedules.length}）`"
    >
      <div class="schedule-tools">
        <n-input v-model:value="scheduleQuery" clearable placeholder="搜索任务、类型、门店或岗位" />
        <span>共 {{ matchingSchedules.length }} 个模板 · 同次创建的门店共用一个模板</span>
      </div>
      <p v-if="!matchingSchedules.length">{{ schedules.length ? '未找到匹配模板' : '暂无循环模板' }}</p>
      <div v-for="schedule in pageSchedules" :key="schedule.id" class="schedule-entry">
        <div>
          <strong>{{ schedule.title }}</strong>
          <n-tag class="schedule-state" size="small" :bordered="false" :type="!schedule.enabled?'default':schedule.targets.some(t=>!t.enabled)?'warning':'success'">{{ !schedule.enabled ? '已暂停' : schedule.targets.some(t => !t.enabled) ? '部分暂停' : '启用中' }}</n-tag>
          <p>{{ schedule.category ? schedule.category + ' · ' : '' }}{{ cadenceLabels[schedule.cadence] }} · 限时 {{ schedule.dueHours }} 小时
            <template v-if="schedule.enabled"> · 下次派发 {{ time.format(new Date(schedule.nextRunAt)) }}</template>
            <template v-else-if="schedule.pauseReason"> · {{ schedule.pauseReason }}</template>
          </p>
          <details>
            <summary>{{ schedule.storeCount }} 家门店 · {{ schedule.targets.length }} 个执行目标 · 查看明细</summary>
            <div class="schedule-chips">
              <span v-for="t in schedule.targets" :key="targetValue(t)">{{ t.storeName }} · {{ t.targetName }}{{ !t.enabled ? '（' + (t.pauseReason || '已暂停') + '）' : '' }}</span>
            </div>
          </details>
        </div>
        <div class="schedule-actions">
        <n-button type="primary" secondary size="small" :disabled="busy" @click="loadScheduleForm(schedule)">编辑</n-button>
        <n-button v-if="schedule.enabled && schedule.targets.some(t => !t.enabled)" size="small" :disabled="busy" @click="toggleSchedule(schedule, true)">全部恢复</n-button>
        <n-button
          :disabled="busy"
          size="small"
          @click="toggleSchedule(schedule)"
        >
          {{ schedule.enabled ? '暂停' : '恢复' }}
        </n-button>

        <n-button class="ml-2" size="small" :disabled="busy" @click="loadScheduleForm(schedule, true)">复制内容</n-button>
        <n-popconfirm @positive-click="archiveSchedule(schedule)">
          <template #trigger>
            <n-button class="ml-2" size="small" :disabled="busy">移除</n-button>
          </template>
          移除该模板将停止以上 {{ schedule.storeCount }} 家门店的后续派发，已发布任务保留。
        </n-popconfirm>
        </div>
      </div>
      <n-pagination v-if="matchingSchedules.length > 20" v-model:page="schedulePage"
        :item-count="matchingSchedules.length" :page-size="20" :page-slot="5" />
    </n-card>

    <n-alert
      v-if="reminders.length"
      v-show="activeSection === 'mine'"
      type="warning"
      title="未来 2 小时内截止"
    >
      <ul>
        <li v-for="reminder in reminders" :key="reminder.id">
          {{ reminder.title }} · {{ reminder.store.name }} ·
          {{ time.format(new Date(reminder.dueAt)) }}
        </li>
      </ul>
    </n-alert>

    <n-card v-show="activeSection === 'mine'" title="我的任务">
      <n-space class="mb-3">
        <n-button
          :type="assignedMode === 'ACTIVE' ? 'primary' : 'default'"
          :disabled="busy"
          @click="browseAssigned(1, 'ACTIVE')"
          >待处理</n-button
        >
        <n-button
          :type="assignedMode === 'HISTORY' ? 'primary' : 'default'"
          :disabled="busy"
          @click="browseAssigned(1, 'HISTORY')"
          >历史任务</n-button
        >
      </n-space>
      <p v-if="!assigned.length">当前页暂无任务</p>
      <div v-for="task in assigned" :key="task.id" class="border-b py-3">
        <p class="font-semibold">
          {{ task.title }} ·
          <template v-if="task.category">{{ task.category }} · </template
          >{{ task.sourceTaskId ? '整改 · ' : '' }}{{ statusText(task) }}
        </p>
        <p>
          {{ task.store.name }} · {{ task.targetName }} · 截止
          {{ time.format(new Date(task.dueAt)) }}
        </p>
        <p class="whitespace-pre-wrap break-words">{{ task.description }}</p>
        <details v-if="task.checklist?.length">
          <summary>
            检查清单 · {{ task.checklistConfirmed ? '已逐项确认' : '待确认' }}
          </summary>
          <ol class="list-decimal pl-6">
            <li
              v-for="(item, index) in normalizedChecklist(task)"
              :key="item.id"
            >
              {{ item.label
              }}{{ item.mode === 'PHOTO_REQUIRED' ? '（需拍照）' : '' }}
              <p
                v-if="task.checklistIssues?.[item.id]"
                class="whitespace-pre-wrap break-words"
              >
                异常：{{ task.checklistIssues[item.id] }}
              </p>
            </li>
          </ol>
        </details>
        <p v-if="task.submission" class="whitespace-pre-wrap break-words">
          完成说明：{{ task.submission }}
        </p>
        <n-space v-if="task.referenceImageCount || task.evidence.length" class="my-2">
          <n-button v-for="number in task.referenceImageCount ?? 0" :key="'reference-' + number"
            size="small" @click="openPhoto(task.id, number - 1)">参考图 {{ number }}</n-button>
          <n-button
            v-for="(photo, index) in task.evidence"
            :key="photo.id"
            size="small"
            @click="openPhoto(task.id, photo.id)"
          >
            {{
              photo.checklistItemId
                ? checklistLabel(task, photo.checklistItemId)
                : `照片 ${index + 1}`
            }}
          </n-button>
        </n-space>
        <p v-if="task.reopenHistory[0]" class="whitespace-pre-wrap">
          最近{{
            task.reopenHistory[0].action === 'RELEASE' ? '释放认领' : '打回'
          }}原因：{{ task.reopenHistory[0].reason }}
        </p>
        <n-button
          v-if="
            (task.status === 'PENDING' || task.status === 'CLAIMED') &&
            !isExpired(task)
          "
          :disabled="busy"
          @click="openSubmission(task)"
          >填写并提交</n-button
        >
      </div>
      <n-space align="center" class="mt-4">
        <n-button
          :disabled="busy || assignedPage <= 1"
          @click="browseAssigned(assignedPage - 1)"
          >上一页</n-button
        >
        <span>第 {{ assignedPage }} 页</span>
        <n-button
          :disabled="busy || !hasNextAssigned"
          @click="browseAssigned(assignedPage + 1)"
          >下一页</n-button
        >
      </n-space>
    </n-card>

    <section v-if="canManage && activeSection === 'manage'" class="management-workspace" aria-label="任务管理">
      <details v-if="canReviewExtensions && pendingExtensions.length" class="management-approvals">
        <summary>
          <strong>补交审批</strong>
          <n-tag size="small" :type="pendingExtensions.length ? 'warning' : 'default'" :bordered="false">
            {{ pendingExtensions.length === 50 ? '最早 50' : pendingExtensions.length }} 项待审批
          </n-tag>
        </summary>
        <p v-if="!pendingExtensions.length" class="management-approval-content">暂无待审批申请</p>
        <div v-for="extension in pendingExtensions" :key="extension.id" class="management-approval-content">
          <div class="management-approval-copy">
            <strong>{{ extension.task.title }}</strong>
            <p>{{ extension.task.store.name }} · {{ extension.task.targetName }}</p>
            <p>原截止 {{ time.format(new Date(extension.previousDueAt)) }}</p>
            <p class="whitespace-pre-wrap">{{ extension.reason }}</p>
          </div>
          <n-button v-if="extension.canReview" size="small" :disabled="busy"
            @click="openExtension({ request: extension })">
            审核补交
          </n-button>
          <p v-else>需由其他总部管理员审核</p>
        </div>
      </details>

      <section class="management-panel" aria-labelledby="management-title" :aria-busy="busy">
        <div class="batch-grid">
          <section class="batch-table">
            <div class="management-toolbar">
              <h2 id="management-title" class="sr-only">任务管理</h2>
              <div class="management-queues" role="group" aria-label="快捷筛选">
                <button
                  v-for="queue in managementQueues"
                  :key="queue.label"
                  class="management-queue"
                  type="button"
                  :aria-pressed="
                    queue.status === appliedFilters.status && queue.focus === appliedFilters.focus
                  "
                  :disabled="busy"
                  @click="selectManagementQueue(queue)"
                >
                  {{ queue.label }}
                </button>
              </div>
              <form
                class="management-filters"
                :class="{ 'management-filters-expanded': showManagementFilters }"
                @submit.prevent="applyManagementFilters"
              >
                <label class="management-filter management-search">
                  <span class="sr-only">任务名称</span>
                  <n-input
                    v-model:value="managementFilters.keyword"
                    maxlength="120"
                    placeholder="搜索任务名称"
                    :disabled="busy"
                  />
                </label>
                <div id="management-store-filter" class="management-filter">
                  <span id="management-store-label" class="sr-only">门店</span>
                  <n-select
                    v-model:value="managementFilters.storeId"
                    :options="managementStoreOptions"
                    clearable
                    filterable
                    placeholder="全部授权门店"
                    aria-labelledby="management-store-label"
                    :disabled="busy"
                  />
                </div>
                <div id="management-status-filter" class="management-filter management-extra-filter">
                  <span id="management-status-label">状态</span>
                  <n-select
                    v-model:value="managementFilters.status"
                    :options="statusOptions"
                    clearable
                    placeholder="全部状态"
                    aria-labelledby="management-status-label"
                    :disabled="busy"
                  />
                </div>
                <div id="management-kind-filter" class="management-filter management-extra-filter">
                  <span id="management-kind-label">类型</span>
                  <n-select
                    v-model:value="managementFilters.kind"
                    :options="kindOptions"
                    clearable
                    placeholder="全部类型"
                    aria-labelledby="management-kind-label"
                    :disabled="busy"
                  />
                </div>
                <div class="management-filter-actions">
                  <n-button attr-type="submit" type="primary" :disabled="busy">查询</n-button>
                  <n-button
                    class="management-filter-toggle"
                    :aria-expanded="showManagementFilters"
                    aria-controls="management-status-filter management-kind-filter"
                    @click="showManagementFilters = !showManagementFilters"
                  >
                    {{ showManagementFilters ? '收起筛选' : '更多筛选' }}
                    <template v-if="!showManagementFilters && appliedManagementFilterCount">
                      · {{ appliedManagementFilterCount }}
                    </template>
                  </n-button>
                  <n-button :disabled="busy" @click="clearManagementFilters">重置</n-button>
                </div>
              </form>
            </div>

            <div v-if="batches.length" class="batch-line batch-head">
              <span>任务 / 执行对象</span><span>截止时间</span><span>完成门店</span><span>待处理</span>
            </div>
            <div v-else class="management-empty" role="status">
              {{ busy ? '正在加载任务…' : errorMessage ? '请刷新重试' : '没有符合当前条件的派发' }}
              <n-button v-if="hasManagementFilters" size="small" @click="clearManagementFilters"
                >清除筛选</n-button
              >
            </div>
            <button
              v-for="b in batches"
              :key="b.key"
              type="button"
              class="batch-line batch-row"
              :aria-pressed="currentBatch?.key === b.key"
              @click="selectBatch(b.key)"
            >
              <span
                ><strong>{{ b.first.title }}</strong
                ><small
                  >{{ b.first.sourceTaskId ? '整改' : b.first.scheduleId ? '循环' : '一次性' }} ·
                  {{ b.targets }}</small
                ></span
              >
              <span>{{ b.dates > 1 ? '各店不同' : time.format(new Date(b.first.dueAt)) }}</span>
              <span
                ><b>{{ b.done }}</b> / {{ b.total }} 家<span class="batch-track"
                  ><i
                    :class="{ complete: b.done === b.total }"
                    :style="{ width: (b.done / b.total) * 100 + '%' }" /></span
              ></span>
              <span
                ><n-tag
                  size="small"
                  :bordered="false"
                  :type="b.pending ? 'warning' : b.late ? 'error' : b.done === b.total ? 'success' : 'info'"
                  >{{
                    b.pending
                      ? b.pending + ' 待确认'
                      : b.late
                        ? b.late + ' 已逾期'
                        : b.done === b.total
                          ? '已完成'
                          : '进行中'
                  }}</n-tag
                ><small v-if="b.issues">{{ b.issues }} 项异常</small
                ><small v-if="b.pending && b.late">{{ b.late }} 已逾期</small></span
              >
            </button>
            <footer v-if="managed.length || managementPage > 1" class="management-pagination">
              <span role="status">第 {{ managementPage }} 页 · 本页 {{ batches.length }} 次派发</span>
              <div>
                <n-button
                  size="small"
                  :disabled="busy || managementPage <= 1"
                  @click="run(() => load(managementPage - 1))"
                  >上一页</n-button
                >
                <n-button
                  size="small"
                  :disabled="busy || !hasNextPage"
                  @click="run(() => load(managementPage + 1))"
                  >下一页</n-button
                >
              </div>
            </footer>
          </section>
          <aside v-if="currentBatch" ref="storePanel" class="store-panel">
            <h3>{{ currentBatch.first.title }}</h3>
            <p>
              {{ currentBatch.first.scheduleId ? '循环派发' : '单次派发' }} ·
              {{
                currentBatch.dates > 1
                  ? '截止时间见各店'
                  : time.format(new Date(currentBatch.first.dueAt)) + ' 截止'
              }}
            </p>
            <p>
              {{ currentBatch.rows.length }} 个执行目标 · {{ currentBatch.done }} /
              {{ currentBatch.total }} 家门店完成
            </p>
            <span class="batch-track"
              ><i :style="{ width: (currentBatch.done / currentBatch.total) * 100 + '%' }"
            /></span>
            <div class="batch-sub">
              <b>门店明细</b
              ><small
                >待确认 {{ currentBatch.pending }} · 执行中
                {{ currentBatch.rows.filter((t) => statusText(t) === '执行中').length }} · 已逾期
                {{ currentBatch.late }}</small
              >
            </div>
            <button
              v-for="task in currentBatch.rows"
              :key="task.id"
              class="store-line"
              @click="expandedManagedTaskId = task.id"
            >
              <span
                ><b>{{ task.store.name }}</b
                ><small>{{ task.targetName }} · {{ task.claimerName || '未认领' }}</small
                ><small v-if="currentBatch.dates > 1"
                  >{{ time.format(new Date(task.dueAt)) }} 截止</small
                ></span
              >
              <n-tag size="small" :type="managementStatusTone(task)" :bordered="false">{{
                statusText(task)
              }}</n-tag>
              <strong>{{ task.status === 'SUBMITTED' ? '复核' : '详情' }} ›</strong>
            </button>
          </aside>
        </div>
<n-drawer :show="!!reviewRows.length" :width="'min(580px, 100vw)'" @update:show="expandedManagedTaskId=null">
<n-drawer-content v-for="task in reviewRows" :key="task.id" :title="task.status==='SUBMITTED'?'复核任务':'门店任务详情'" closable>
<div class="review-title"><h3>{{task.title}}</h3><p>{{task.store.name}} · {{task.targetName}} · {{task.claimerName||'未认领'}}</p><p>{{statusText(task)}} · {{time.format(new Date(task.dueAt))}} 截止</p><small v-if="task.submittedAt">{{time.format(new Date(task.submittedAt))}} 提交</small></div>
<n-alert v-if="errorMessage" type="error">{{errorMessage}}</n-alert>
<div class="management-details">
            <div class="management-details-grid">
              <div class="management-detail-column">
                <section class="management-detail-group">
                  <h4>任务说明</h4>
                  <p>{{ task.description }}</p>
                </section>
                <section v-if="task.checklist?.length" class="management-detail-group">
                  <h4>
                    检查清单 · {{ task.checklistConfirmed ? '已逐项确认' : '待确认' }}
                  </h4>
                  <ol class="list-decimal pl-6">
                    <li
                      v-for="(item, index) in normalizedChecklist(task)"
                      :key="item.id"
                    >
                      {{ item.label
                      }}{{ item.mode === 'PHOTO_REQUIRED' ? '（需拍照）' : '' }}
                      <p
                        v-if="task.checklistIssues?.[item.id]"
                        class="whitespace-pre-wrap break-words"
                      >
                        异常：{{ task.checklistIssues[item.id] }}
                      </p>
                      <n-button
                        v-if="
                          task.checklistIssues?.[item.id] &&
                          !task.sourceTaskId &&
                          (task.status === 'SUBMITTED' || task.status === 'DONE')
                        "
                        size="tiny"
                        :disabled="busy"
                        @click="startRectification(task, index)"
                        >从此项发起整改</n-button
                      >
                    </li>
                  </ol>
                </section>
                <section v-if="task.submission" class="management-detail-group">
                  <h4>完成说明</h4>
                  <p>{{ task.submission }}</p>
                </section>
              </div>
              <div class="management-detail-column">
                <section v-if="task.referenceImageCount || (task.evidence.length && !task.sourceIssue?.evidenceIds?.length)" class="management-detail-group">
                  <h4>任务照片</h4>
                  <TaskEvidenceThumb v-for="number in task.referenceImageCount ?? 0" :key="'ref-'+number" :task-id="task.id" :photo="number-1" :label="'参考图 '+number" @open="openPhoto(task.id,number-1)"/>
                  <TaskEvidenceThumb v-for="(photo,index) in (task.sourceTaskId && task.sourceIssue?.evidenceIds?.length ? [] : task.evidence)" :key="photo.id" :task-id="task.id" :photo="photo.id" :label="photo.checklistItemId?checklistLabel(task,photo.checklistItemId):'现场照片 '+(index+1)" @open="openPhoto(task.id,photo.id)"/>

                </section>
                <section v-if="task.sourceIssue || task.sourceTask || task.ccRecipients?.length" class="management-detail-group">
                  <h4>{{ task.sourceTaskId ? '整改关联' : '抄送' }}</h4>
                  <p v-if="task.ccRecipients?.length">
                    抄送：{{ task.ccRecipients.map((item) => item.username).join('、') }}
                  </p>
                  <p v-if="task.sourceIssue" class="whitespace-pre-wrap break-words">
                    原检查项：{{ task.sourceIssue.label }} ·
                    {{ time.format(new Date(task.sourceIssue.submittedAt)) }}<br />
                    原异常：{{ task.sourceIssue.reason }}
                  </p>
                  <div v-if="task.sourceTaskId && task.sourceIssue?.evidenceIds?.length" class="grid gap-2 md:grid-cols-2">
                    <div>
                      <strong>整改前</strong>
                      <n-space>
                        <TaskEvidenceThumb v-for="(id, index) in task.sourceIssue.evidenceIds" :key="id" :task-id="task.sourceTaskId" :photo="id" :label="'整改前 '+(index+1)" @open="openPhoto(task.sourceTaskId,id)"/>
                      </n-space>
                    </div>
                    <div>
                      <strong>整改后</strong>
                      <n-space v-if="task.evidence.length">
                        <TaskEvidenceThumb v-for="(photo, index) in task.evidence" :key="photo.id" :task-id="task.id" :photo="photo.id" :label="'整改后 '+(index+1)" @open="openPhoto(task.id,photo.id)"/>
                      </n-space>
                      <p v-else>待上传整改照片</p>
                    </div>
                  </div>
                  <p v-if="task.sourceTask">来源任务：{{ task.sourceTask.title }}</p>
                </section>
                <details v-if="task.extensions?.length" class="my-2">
                  <summary>
                    补交申请（{{ extensionStatus[task.extensions[0].status] }}）
                  </summary>
                  <div v-for="entry in task.extensions" :key="entry.id" class="py-2">
                    <p>
                      {{ time.format(new Date(entry.createdAt)) }} ·
                      {{ extensionStatus[entry.status] }}
                    </p>
                    <p class="whitespace-pre-wrap break-words">
                      申请原因：{{ entry.reason }}
                    </p>
                    <p v-if="entry.reviewNote" class="whitespace-pre-wrap break-words">
                      审核说明：{{ entry.reviewNote }}
                    </p>
                    <p v-if="entry.newDueAt">
                      新截止：{{ time.format(new Date(entry.newDueAt)) }}
                    </p>
                  </div>
                </details>
                <details v-if="task.reopenHistory.length" class="my-2">
                  <summary>处理历史（{{ task.reopenHistory.length }} 次）</summary>
                  <div
                    v-for="(entry, index) in task.reopenHistory"
                    :key="index"
                    class="py-2"
                  >
                    <p>
                      {{ time.format(new Date(entry.createdAt)) }} ·
                      {{ entry.previousClaimerName || '员工' }}
                    </p>
                    <p class="whitespace-pre-wrap break-words">
                      {{ entry.action === 'RELEASE' ? '释放原因' : '打回原因' }}：{{
                        entry.reason
                      }}
                    </p>
                    <p
                      v-if="entry.previousSubmission"
                      class="whitespace-pre-wrap break-words"
                    >
                      原提交：{{ entry.previousSubmission }}
                    </p>
                    <p v-if="entry.checklistConfirmed">该轮检查清单已逐项确认</p>
                    <ul v-if="entry.checklistIssues">
                      <li
                        v-for="(note, index) in entry.checklistIssues"
                        :key="index"
                        class="whitespace-pre-wrap break-words"
                      >
                        {{ checklistLabel(task, index) }}：{{ note }}
                      </li>
                    </ul>
                    <n-space v-if="entry.evidence?.length">
                      <n-button
                        v-for="(photo, photoIndex) in entry.evidence"
                        :key="photo.id"
                        size="small"
                        @click="openPhoto(task.id, photo.id)"
                      >
                        历史照片 {{ photoIndex + 1 }}
                      </n-button>
                    </n-space>
                  </div>
                </details>
              </div>
            </div>
          </div>
          <template #footer><div class="management-detail-actions">
              <n-checkbox v-if="task.status==='SUBMITTED'" v-model:checked="continuous">连续复核</n-checkbox>
              <n-button
                v-if="
                  (task.status === 'PENDING' || task.status === 'CLAIMED') &&
                  isExpired(task) &&
                  task.extensions?.[0]?.status !== 'PENDING'
                "
                size="small"
                :disabled="busy"
                @click="openExtension({ task })"
                >申请补交</n-button
              >
              <n-button
                v-if="task.status === 'CLAIMED' && task.claimedAt && !isExpired(task)"
                :disabled="busy"
                @click="openReopen(task)"
                >释放认领</n-button
              >
              <n-button
                v-if="task.status === 'SUBMITTED'"
                :disabled="busy"
                @click="openReopen(task)"
                >打回重开</n-button
              >
              <n-button
                v-if="
                  !task.sourceTaskId &&
                  (task.status === 'SUBMITTED' || task.status === 'DONE')
                "
                :disabled="busy"
                @click="startRectification(task)"
                >发起整改</n-button
              >
              <n-button
                v-if="task.status === 'SUBMITTED'"
                :disabled="busy"
                type="primary"
                @click="act(task, 'complete')"
                >确认完成</n-button
              >
            </div></template>
          </n-drawer-content>
        </n-drawer>

      </section>
    </section>

    </div>
    <n-modal
      :show="Boolean(extensionDialog)"
      :mask-closable="false"
      @update:show="extensionDialog = undefined"
    >
      <n-card
        :title="
          extensionDialog && 'request' in extensionDialog
            ? '审核补交'
            : '申请补交'
        "
        style="width: min(480px, 92vw)"
      >
        <div v-if="extensionDialog" class="space-y-3">
          <p>
            {{
              'task' in extensionDialog
                ? extensionDialog.task.title
                : extensionDialog.request.task.title
            }}
          </p>
          <n-input
            v-model:value="extensionNote"
            type="textarea"
            maxlength="1000"
            :placeholder="'task' in extensionDialog ? '补交原因' : '审核说明'"
            :disabled="busy"
          />
          <label v-if="'request' in extensionDialog">
            通过后的截止时间（北京时间）
            <input
              v-model="extensionDue"
              type="datetime-local"
              :disabled="busy"
            />
          </label>
          <n-alert v-if="errorMessage" type="error">{{ errorMessage }}</n-alert>
          <n-space>
            <n-button :disabled="busy" @click="extensionDialog = undefined"
              >取消</n-button
            >
            <n-button
              v-if="'task' in extensionDialog"
              type="primary"
              :disabled="busy || !extensionNote.trim()"
              @click="submitExtension()"
              >提交申请</n-button
            >
            <template v-else>
              <n-button
                :disabled="busy || !extensionNote.trim()"
                @click="submitExtension(false)"
                >驳回</n-button
              >
              <n-button
                type="primary"
                :disabled="
                  busy ||
                  !extensionNote.trim() ||
                  !extensionDue ||
                  extensionDialog.request.task.store.status !== 'OPERATING'
                "
                @click="submitExtension(true)"
                >通过并开放补交</n-button
              >
            </template>
          </n-space>
        </div>
      </n-card>
    </n-modal>

    <n-modal
      :show="Boolean(reopenTask)"
      :mask-closable="false"
      @update:show="reopenTask = undefined"
    >
      <n-card
        :title="
          reopenTask?.status === 'CLAIMED' ? '释放认领' : '打回并重新开放认领'
        "
        style="width: min(480px, 92vw)"
      >
        <form class="space-y-3" @submit.prevent="confirmReopen">
          <p>{{ reopenTask?.title }}</p>
          <n-input
            v-model:value="reopenNote"
            type="textarea"
            maxlength="1000"
            :placeholder="
              reopenTask?.status === 'CLAIMED' ? '填写释放原因' : '填写打回原因'
            "
          />
          <label v-if="reopenTask?.status !== 'CLAIMED'"
            >新截止时间（北京时间）
            <input v-model="reopenDue" type="datetime-local" required
          /></label>
          <n-alert v-if="errorMessage" type="error">{{ errorMessage }}</n-alert>
          <n-space>
            <n-button :disabled="busy" @click="reopenTask = undefined"
              >取消</n-button
            >
            <n-button
              attr-type="submit"
              type="primary"
              :disabled="
                busy ||
                !reopenNote.trim() ||
                (reopenTask?.status !== 'CLAIMED' && !reopenDue)
              "
              >{{
                reopenTask?.status === 'CLAIMED' ? '确认释放' : '确认打回'
              }}</n-button
            >
          </n-space>
        </form>
      </n-card>
    </n-modal>

    <n-modal
      :show="Boolean(selectedTask)"
      :mask-closable="false"
      @update:show="selectedTask = undefined"
    >
      <n-card
        title="提交任务结果"
        style="width: min(540px, 92vw); max-height: 90vh; overflow: auto"
      >
        <p>{{ selectedTask?.title }}</p>
        <n-input
          v-model:value="submission"
          type="textarea"
          maxlength="3000"
          placeholder="填写完成说明"
        />
        <div v-if="normalizedChecklist(selectedTask).length" class="mt-3">
          <p>提交前请逐项确认</p>
          <n-checkbox-group v-model:value="checkedItems" :disabled="busy">
            <n-space vertical>
              <div
                v-for="item in normalizedChecklist(selectedTask)"
                :key="item.id"
                class="space-y-1"
              >
                <n-checkbox :value="item.id" :label="item.label" />
                <label v-if="item.mode === 'PHOTO_REQUIRED'" class="block">
                  现场照片（必传 1 张）
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    :disabled="busy"
                    @change="chooseItemPhoto(item.id, $event)"
                  />
                </label>
                <n-input
                  v-model:value="issueNotes[item.id]"
                  type="textarea"
                  :autosize="{ minRows: 1, maxRows: 3 }"
                  maxlength="500"
                  placeholder="异常说明（无异常可留空）"
                  :disabled="busy"
                />
              </div>
            </n-space>
          </n-checkbox-group>
        </div>
        <div v-if="!structuredChecklist(selectedTask)" class="mt-3">
          <label>
            {{
              selectedTask?.sourceTaskId
                ? '整改照片（至少一张）'
                : '任务照片（选填）'
            }}
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              :disabled="busy"
              @change="choosePhotos"
            />
          </label>
          <p>最多 3 张，每张不超过 5 MB。</p>
          <p v-if="photoError" role="alert">{{ photoError }}</p>
        </div>
        <n-alert v-if="errorMessage" type="error">{{ errorMessage }}</n-alert>
        <n-space class="mt-4">
          <n-button :disabled="busy" @click="selectedTask = undefined"
            >取消</n-button
          >
          <n-button
            type="primary"
            :disabled="
              busy ||
              !submission.trim() ||
              Boolean(photoError) ||
              checkedItems.length !==
                normalizedChecklist(selectedTask).length ||
              normalizedChecklist(selectedTask).some(
                (item) => item.mode === 'PHOTO_REQUIRED' && !itemPhotos[item.id]
              ) ||
              (Boolean(selectedTask?.sourceTaskId) &&
                !photos.length &&
                !Object.keys(itemPhotos).length)
            "
            @click="selectedTask && act(selectedTask, 'submit')"
            >提交</n-button
          >
        </n-space>
      </n-card>
    </n-modal>
    <n-modal :show="Boolean(previewUrl)" @update:show="closePreview">
      <n-card
        title="任务照片"
        style="width: min(760px, 94vw)"
        closable
        @close="closePreview"
      >
        <img
          v-if="previewUrl"
          :src="previewUrl"
          alt="任务提交照片"
          class="mx-auto max-w-full max-h-[75vh] object-contain"
        />
      </n-card>
    </n-modal>
  </section>
</template>

<style scoped>
.schedule-entry,.schedule-tools,.schedule-actions,.schedule-chips { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.schedule-tools,.schedule-entry {justify-content:space-between;}
.schedule-tools .n-input {flex:1 1 300px}
.schedule-entry details{margin-top:10px}
.schedule-entry .schedule-chips{margin-top:8px}
.schedule-entry strong{font-size:16px}
.schedule-entry {padding:16px 0;border-bottom:1px solid #e5eaf2;overflow-wrap:anywhere}
.schedule-entry>div:first-child {flex:1 1 380px;min-width:0}
.schedule-entry p,.schedule-tools span {color:#58677b;margin:5px 0}
.schedule-state,.schedule-entry summary {color:#2361ab;font-size:13px}
.schedule-state {margin-left:12px}
.schedule-entry summary {cursor:pointer}
.schedule-chips {margin-top:8px}
.schedule-chips>* {background:#f1f6fc;border-radius:6px;padding:5px 10px;color:#27476c;border:1px solid #dbe7f5}
.schedule-chips button:hover {cursor:pointer;color:#b42318;background:#fff3f2}
.schedule-actions .n-button {margin:0}
.schedule-entry + .n-pagination {margin-top:16px}

.dispatch-schedule {
  display: grid;
  gap: 0.55rem;
  padding: 1rem;
  border: 1px solid var(--task-border, #dce6f1);
  border-radius: 0.75rem;
}
.dispatch-time-label { display: grid; gap: 0.4rem; font-weight: 600; }
.dispatch-time-label span { font-size: 0.82rem; font-weight: 400; color: #516579; }
.dispatch-time-input {
  box-sizing: border-box;
  width: min(100%, 21rem);
  min-width: 0;
  min-height: 48px;
  border: 1px solid #acbfd0;
  border-radius: 8px;
  padding: 0.65rem 0.85rem;
  background: var(--task-surface, #fff);
  color: inherit;
  font: inherit;
}
.dispatch-time-input:enabled { cursor: pointer; }
.dispatch-time-input:focus-visible { outline: 2px solid #1671d9; outline-offset: 2px; }
.dispatch-time-input[aria-invalid="true"] { border-color: #c4384d; }
.dispatch-field-error { margin: 0; color: #b4233b; font-size: 0.875rem; }
.task-category-input {
  display: block;
  width: min(100%, 320px);
  margin-top: 4px;
  padding: 6px 10px;
  border: 1px solid var(--task-border);
  border-radius: 4px;
}

.task-workspace {
  --task-border: #e3e9f1;
  --task-muted: #64748b;
  --task-ink: #172033;
}

.workspace-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 20px;
  border: 1px solid #dce7f4;
  border-radius: 14px;
  background: #fff;
}

.workspace-title {
  margin: 0;
  color: var(--task-ink);
  font-size: 26px;
  font-weight: 750;
  line-height: 1.25;
}

.workspace-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.overview-item {
  min-width: 0;
  padding: 16px 18px;
  border: 1px solid var(--task-border);
  border-radius: 14px;
  background: #fff;
  color: var(--task-muted);
  text-align: left;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    transform 0.18s ease;
}

.overview-item:hover {
  border-color: #9cc0ee;
  box-shadow: 0 8px 22px rgb(37 99 235 / 9%);
  transform: translateY(-1px);
}

.overview-item span,
.overview-item small {
  display: block;
}

.overview-item strong {
  display: block;
  margin: 3px 0 1px;
  color: var(--task-ink);
  font-size: 25px;
  line-height: 1.2;
}

.overview-item small {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px;
  border: 1px solid #d9e2ef;
  border-radius: 12px;
  background: #eef3f9;
}

.workspace-tab {
  position: relative;
  flex: 1 1 108px;
  min-height: 48px;
  padding: 10px 12px;
  border: 1px solid #ccd8e8;
  border-radius: 8px;
  background: #fff;
  color: #34445e;
  font-size: 15px;
  font-weight: 650;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.workspace-tab:hover {
  border-color: #82a8ec;
  background: #f5f9ff;
  color: #174597;
}

.workspace-tab[aria-selected='true'] {
  border-color: #6e9af0;
  background: #dce9ff;
  color: #174397;
  font-weight: 750;
}

.workspace-tab[aria-selected='true']::after {
  position: absolute;
  inset: auto 16px 0;
  height: 3px;
  border-radius: 3px 3px 0 0;
  background: var(--bc-primary, #2563eb);
  content: '';
}

.workspace-tab:focus-visible {
  outline: 2px solid #174397;
  outline-offset: 2px;
}

.management-workspace {
  display: grid;
  gap: 12px;
  min-width: 0;
  color: var(--task-ink);
  container-type: inline-size;
}

.management-panel,
.management-approvals {
  min-width: 0;
  border: 1px solid var(--task-border);
  border-radius: 14px;
  background: #fff;
}

.management-approvals summary {
  padding: 12px 18px;
  cursor: pointer;
}

.management-approvals summary strong {
  margin-inline: 6px 10px;
}

.management-approval-content {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 12px 18px;
  border-top: 1px solid var(--task-border);
  overflow-wrap: anywhere;
}

.management-approval-copy {
  flex: 1 1 240px;
  min-width: 0;
}

.management-approval-copy p {
  margin-top: 4px;
  color: var(--task-muted);
}

.management-toolbar {
  display: grid;
  gap: 14px;
  padding: 18px;
}

.management-toolbar h2 {
  font-size: 19px;
  font-weight: 700;
}

.management-queues,
.management-filter-actions,
.management-detail-actions,
.management-pagination > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.management-queue {
  min-height: 36px;
  padding: 5px 12px;
  border: 1px solid #d7e1ed;
  border-radius: 8px;
  color: #42536c;
  cursor: pointer;
}

.management-queue:hover:not(:disabled),
.management-queue[aria-pressed='true'] {
  border-color: #9db9ee;
  background: #eaf2ff;
  color: #174397;
}

.management-queue[aria-pressed='true'] { font-weight: 700; }
.management-queue:disabled { cursor: default; opacity: 0.65; }
.management-queue:focus-visible,
.management-approvals summary:focus-visible,
.management-details summary:focus-visible {
  outline: 2px solid #174397;
  outline-offset: 2px;
}

.management-filters {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(120px, 1fr) auto;
  align-items: end;
  gap: 10px;
}

.management-filter {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.management-filter > span {
  color: #42536c;
  font-size: 13px;
  font-weight: 600;
}

 .management-filters:not(.management-filters-expanded) .management-extra-filter { display: none; }

.management-row-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1.35fr) minmax(8rem, 1fr) minmax(4.5rem, 0.65fr) 7rem;
  align-items: center;
  gap: 14px;
  padding: 12px 18px;
}

.management-list-header {
  border-block: 1px solid var(--task-border);
  background: #f4f7fb;
  color: #52647c;
  font-size: 12px;
  font-weight: 700;
}

.management-task + .management-task {
  border-top: 1px solid var(--task-border);
}

.management-task-row {
  min-height: 72px;
  overflow-wrap: anywhere;
}

.management-task-row:hover { background: #f9fbfe; }
.management-task-expanded .management-task-row { background: #f1f6ff; }
.management-task-identity h3 { font-size: 14px; font-weight: 700; line-height: 1.45; }
.management-task-target strong { display: block; font-weight: 600; }
.management-task-meta,
.management-task-row small {
  display: block;
  margin-top: 3px;
  color: var(--task-muted);
  font-size: 12px;
}

.management-task-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
}

.management-task-deadline time { font-size: 13px; font-variant-numeric: tabular-nums; }
.management-overdue { color: #ae243b; font-weight: 600; }
.management-task-row .management-mobile-label { display: none; }

.management-details {
  padding: 16px 18px;
  border-top: 1px solid #dee8f6;
  background: #f8fafd;
  overflow-wrap: anywhere;
}

.management-details-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 16px;
}

.management-detail-column {
  display: grid;
  align-content: start;
  gap: 12px;
  min-width: 0;
}

.management-detail-group,
.management-detail-column > details {
  padding: 12px;
  border: 1px solid var(--task-border);
  border-radius: 8px;
  background: #fff;
}

.management-detail-group h4 { margin-bottom: 6px; font-weight: 700; }
.management-detail-group p { white-space: pre-wrap; }
.management-detail-group ol li + li { margin-top: 8px; }
.management-detail-column > details { margin: 0; }
.management-detail-column summary { cursor: pointer; font-weight: 600; }
.management-detail-column :deep(.n-button) { max-width: 100%; }
.management-detail-column :deep(.n-button__content) {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}

.management-detail-actions {
  justify-content: flex-end;
  margin-top: 12px;
}

.management-detail-actions:empty { display: none; }

.management-empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 36px 16px;
  border-top: 1px solid var(--task-border);
  color: var(--task-muted);
  text-align: center;
}

.management-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--task-border);
  color: var(--task-muted);
  font-size: 13px;
}

@container (max-width: 790px) {
  .management-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .management-filter-actions { grid-column: 2; justify-self: end; }
  .management-list-header { display: none; }
  .management-task-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'title status' 'target deadline' 'entry entry';
    align-items: start;
    gap: 8px 12px;
  }
  .management-task:first-of-type { border-top: 1px solid var(--task-border); }
  .management-task-identity { grid-area: title; }
  .management-task-target { grid-area: target; }
  .management-task-deadline { grid-area: deadline; text-align: right; }
  .management-task-row .management-mobile-label { display: block; margin-top: 0; }
  .management-task-status { grid-area: status; max-width: 8rem; text-align: right; }
  .management-task-entry { grid-area: entry; justify-self: end; }
  .management-details-grid { grid-template-columns: minmax(0, 1fr); }
}

@container (max-width: 430px) {
  .management-toolbar,
  .management-row-grid,
  .management-details,
  .management-pagination { padding-inline: 12px; }
  .management-search { grid-column: 1 / -1; }
  .management-filter-actions { grid-column: 1 / -1; justify-self: start; }


}

@media (prefers-reduced-motion: reduce) {
  .workspace-tab {
    transition: none;
  }
}

.message-dialog {
  max-height: 82vh;
}

.message-list {
  max-height: 66vh;
  overflow-y: auto;
  padding-right: 6px;
}

.message-count {
  color: var(--task-muted);
  font-size: 13px;
}

@media (max-width: 900px) {
  .workspace-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    padding: 14px;
  }

  .workspace-overview {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .workspace-overview {
    grid-template-columns: 1fr;
  }

  .workspace-header :deep(.n-space) {
    width: 100%;
  }
}
.task-workspace {
  color: #182a40;
}
.workspace-header {
  padding: 4px 0;
  border: 0;
  background: transparent;
}
.task-workspace .sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.workspace-nav {
  padding: 0;
  gap: 22px;
  background: none;
  border: 0;
  border-bottom: 1px solid #dce3ed;
  border-radius: 0;
  flex-wrap: nowrap;
  overflow: auto;
}
.workspace-nav .workspace-tab {
  flex: none;
  border: 0;
  border-radius: 0;
  background: none;
  padding: 8px 4px;
  color: #52637b;
}
.workspace-tab[aria-selected='true'] {
  color: #215edd;
}
.workspace-tab[aria-selected='true']::after {
  inset: auto 0 0;
}
.batch-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.65fr) minmax(314px, 1fr);
  align-items: start;
  border-top: 1px solid #e4eaf2;
}
.batch-table,
.store-panel {
  min-width: 0;
}
.batch-line,
.store-line,
.batch-sub {
  display: grid;
  align-items: center;
  gap: 12px;
  text-align: left;
  width: 100%;
  border-bottom: 1px solid #e9eef5;
  overflow-wrap: anywhere;
}
.batch-line {
  grid-template-columns: 1.45fr 1fr 1fr 86px;
  padding: 16px;
}
.batch-line > span,
.store-line > span {
  min-width: 0;
}
.batch-head {
  background: #f6f8fb;
  padding: 10px 16px;
  color: #607089;
  font-size: 13px;
}
.batch-row,
.store-line {
  cursor: pointer;
  background: white;
  min-height: 76px;
}
.batch-row:hover,
.store-line:hover {
  background: #f7faff;
}
.batch-row[aria-pressed='true'] {
  background: #eff5ff;
  box-shadow: inset 3px 0 #215edd;
}
.batch-grid small,
.review-title p,
.review-title small {
  display: block;
  color: #64748b;
  font-size: 13px;
  margin-top: 4px;
}
.batch-track {
  display: flex;
  background: #e5ebf4;
  height: 6px;
  border-radius: 4px;
  margin-top: 7px;
}
.batch-track i {
  background: #2563eb;
  border-radius: 4px;
}
.batch-track .complete {
  background: #099779;
}
.store-panel {
  border-left: 1px solid #e4eaf2;
  padding: 18px;
  position: sticky;
  top: 12px;
  max-height: 75vh;
  overflow: auto;
}
.store-panel h3,
.review-title h3,
.compose h3 {
  font-size: 18px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.store-panel p {
  color: #52657e;
  margin: 8px 0;
}
.batch-sub {
  grid-template-columns: 1fr auto;
  padding: 22px 0 10px;
}
.store-line {
  grid-template-columns: 1fr auto auto;
  padding: 10px 0;
  min-height: 65px;
}
.store-line strong {
  color: #215edd;
  font-size: 13px;
}
.review-title {
  margin-bottom: 16px;
}
.management-details {
  --task-border: #dfe7f1;
  --task-muted: #62738a;
  padding: 12px;
  background: #f5f8fc;
}
.management-details-grid {
  grid-template-columns: minmax(0, 1fr);
}
.management-detail-actions {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.compose {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(320px, 1fr);
  align-items: start;
  gap: 16px;
  background: #f5f8fc;
  padding: 16px;
  border-radius: 12px;
}
.compose section.sheet,
.compose-footer {
  background: white;
  padding: 18px;
  border-radius: 12px;
  border: 1px solid #e3eaf4;
  min-width: 0;
}
.compose .sheet > strong {
  display: block;
  margin-top: 16px;
}
.compose .sheet > strong + .n-select,
.compose .sheet > strong + .n-input {
  margin-top: 6px;
}
.compose h3 span {
  display: inline-block;
  font-size: 14px;
  border-radius: 6px;
  color: #215edd;
  background: #eaf1ff;
  padding: 2px 8px;
  margin-right: 8px;
}
.compose .sheet > p:not(.dispatch-field-error) {
  font-size: 13px;
  color: #53657e;
}
.compose-footer,
.scope-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.compose-footer {
  grid-column: 1/-1;
  bottom: 8px;
  position: sticky;
  z-index: 3;
  box-shadow: 0 4px 18px #24426010;
}
.compose-footer p {
  flex: 1;
  min-width: 180px;
}
.picker-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  border-bottom: 1px solid #e9eef5;
  cursor: pointer;
}
.picker-row input {
  accent-color: #215edd;
  width: 17px;
  height: 17px;
}
.management-panel {
  overflow: visible;
  border: 0;
  background: none;
}
.management-panel .batch-grid {
  border: 0;
  gap: 16px;
}
.batch-table,
.store-panel {
  background: white;
  border: 1px solid #e2e9f3;
  border-radius: 14px;
}
.batch-table {
  overflow: hidden;
}
.batch-row,
.store-line {
  border: 0;
  border-bottom: 1px solid #e9eef5;
  font: inherit;
  color: inherit;
}
.management-filters-expanded .management-filter-actions {
  grid-column: 3;
  grid-row: 1;
}
.management-queue {
  border: 0;
  background: transparent;
}
.management-queue[aria-pressed='true'] {
  background: #eaf1ff;
  color: #215edd;
}
.store-panel h3,
.batch-table h2 {
  margin: 0;
}
@media (max-width: 1200px) {
  .management-filters,
  .management-filters-expanded {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .management-filters .management-filter-actions {
    grid-row: auto;
    grid-column: 1/-1;
    justify-self: start;
  }
}
@media (max-width: 560px) {
  .management-filters {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 1100px) {
  .batch-grid,
  .compose {
    grid-template-columns: minmax(0, 1fr);
  }
  .store-panel {
    position: static;
    max-height: none;
    scroll-margin-top: 80px;
    border-left: 0;
  }
  .compose {
    padding: 8px;
  }
}
@media (max-width: 650px) {
  .batch-head {
    display: none;
  }
  .batch-row {
    grid-template-columns: 1.45fr 1fr;
  }
  .workspace-nav {
    gap: 12px;
  }
  .compose section.sheet,
  .compose-footer {
    padding: 12px;
  }
  .compose-footer {
    bottom: 0;
  }
  .store-line {
    gap: 6px;
  }
}
</style>
