import { computed, ref } from 'vue';

export type Role = 'OUT' | 'IN' | 'SUPERVISOR';
export type Post = 'FLOOR' | 'CASHIER' | 'BAR';
export const posts = { FLOOR: '外场', CASHIER: '收银', BAR: '吧员' };
export type Duty = {
  personId: string;
  revision: number;
  enabled: boolean;
  onDuty: boolean;
  canHold: boolean;
  canSign: boolean;
  canCollect: boolean;
  canApprove: boolean;
};
export type Action = {
  label: string;
  type: string;
  lineId?: string;
  version: number;
  fields: {
    key: string;
    title: string;
    options?: string[];
    camera?: boolean;
    screenshot?: boolean;
    wide?: boolean;
    reuse?: { id: string; source: string }[];
  }[];
};
type Line = {
  id: string;
  title: string;
  next: string;
  status: string;
  kind: string;
  progress?: string;
  display?: string[];
  cancelled?: boolean;
  outage?: boolean;
  followUp?: boolean;
  stopped?: boolean;
  target?: string;
  owner: string;
  holder?: string;
  outgoingCents?: number;
  receivedCents?: number;
  fromRound?: string;
  dueAt: number;
  fault?: string;
  reason?: string;
  completedAt?: number;
  requiredBeforeSign?: boolean;
  repair?: { destination: string; returnedAt?: number; location?: string };
};
type Receipt = {
  personId: string;
  operationId: string;
  version: number;
  acceptedAt: string;
  label: string;
  details: string;
  lineId?: string;
};
export type Alert = {
  item: string;
  cycle: number;
  recipient: string;
  level: string;
  ackAt?: string;
  dueAt: string;
};
type View = {
  alerts?: Alert[];
  queue?: Line[];
  summary?: string[];
  portions?: {
    id: string;
    title: string;
    holder?: string;
    delivered: boolean;
    target?: string;
    cancelled?: boolean;
    paused?: boolean;
  }[];
  sheet: {
    id: string;
    version: number;
    lines: Line[];
    signedBy?: string;
    incoming: string;
    outgoing: string;
    following?: { id: string };
    shiftNo: number;
    previousId?: string;
  };
  canHold: boolean;
  phase: 'RECOVERY' | 'PREPARING' | 'RECEIVING' | 'SIGNING' | 'DONE';
  actor: string;
  actions: Action[];
  receipts: Receipt[];
};
type Pending = {
  id: string;
  post: Post;
  shift: number;
  role: Role;
  operationId: string;
  operation: Record<string, string | number>;
};
type Adapter = {
  employee?: boolean;
  request: (
    path: string,
    token: string,
    body?: object
  ) => Promise<{ status: number; data: unknown }>;
  read: () => string | null;
  save: (pending: string) => void;
  clear: () => void;
};
export const phases = {
  RECOVERY: '接管中',
  PREPARING: '待交出',
  RECEIVING: '待接齐',
  SIGNING: '管理待签',
  DONE: '已交妥'
};
export const roles = { OUT: '交班人', IN: '接班人', SUPERVISOR: '管理签字' };
export const comparing =
  (
    globalThis as { location?: { pathname?: string } }
  ).location?.pathname?.startsWith('/comparison/') ?? false;
export const basePath =
  (comparing ? '/comparison' : '') + '/api/acceptance/floor';
export const storageKey =
  'bluecat.floor.uat.v1.pending' + (comparing ? '.comparison' : '');
export function counts(line: Line) {
  if (line.outgoingCents === undefined) return '';
  const out = '交出 ¥' + (line.outgoingCents / 100).toFixed(2);
  if (line.receivedCents === undefined) return out;
  return (
    out +
    '　实收 ¥' +
    (line.receivedCents / 100).toFixed(2) +
    '　差额 ¥' +
    ((line.receivedCents - line.outgoingCents) / 100).toFixed(2)
  );
}
export function portionStatus(p: NonNullable<View['portions']>[number]) {
  return (
    (p.target ? p.target + ' · ' : '') +
    (p.cancelled
      ? '已取消'
      : p.delivered
        ? '已送达'
        : (p.paused ? '暂停 · ' : '') +
          (p.holder ? '保管 · ' + p.holder : '待制'))
  );
}
export function lineStatus(line: Line) {
  if (line.cancelled) return '已取消';
  if (line.progress) return line.progress;
  if (line.completedAt && line.target) return '已送达';
  if (line.completedAt && line.outage) return '已复机';
  if (
    line.status === 'ACCEPTED' &&
    !line.completedAt &&
    (line.followUp || line.outage)
  )
    return line.outage ? '停机跟进' : '待复看';
  if (line.completedAt)
    return line.kind === 'ITEM'
      ? '已归位'
      : line.kind === 'PORTION'
        ? '已送达'
        : line.requiredBeforeSign
          ? '已复看'
          : '已核实';
  if (line.repair) return line.repair.returnedAt ? '待验收' : '已送修';
  if (line.kind === 'NOTICE') return '已复机';
  return (
    {
      DRAFT: '未交出',
      SENT: '待接',
      DISPUTED: '已退回',
      ACCEPTED: '已接'
    } as Record<string, string>
  )[line.status];
}
class Rejected extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
export function useFloor(io: Adapter, initial: Role) {
  const post = ref<Post>('FLOOR'),
    shift = ref(0),
    pairCode = ref(''),
    paired = ref(false),
    duties = ref<Duty[]>([]),
    reason = ref(''),
    showDuties = ref(false);
  const role = ref<Role>(initial),
    view = ref<View>(),
    busy = ref(false),
    error = ref(''),
    notice = ref('');
  const edit = ref<Action>(),
    values = ref<Record<string, string>>({});
  const pending = ref<Pending>(),
    retry = ref(false);
  let token = '';
  const actions = (id?: string) =>
    view.value?.actions.filter((a) => a.lineId === id) ?? [];
  const items = computed(() => [
    ...(view.value?.queue ?? []),
    ...(view.value?.sheet.lines ?? [])
  ]);
  const part = computed(() =>
    view.value?.sheet.lines.find((l) => l.kind === 'ITEM')
  );
  const hint = computed(() => {
    const v = view.value;
    if (!v) return '请读取验收轮次';
    if (v.phase === 'RECOVERY')
      return '请按实物逐一核对，指定接管人实际接手后由独立督导复核。';
    if (v.sheet.following)
      return '本轮已接续，以下为交班时的历史记录。请在下一班办理。';
    if (v.queue?.some((l) => l.id.startsWith('D-')))
      return '按原份次核实机号。通知、实际取走和最终交付分别确认。退回时保留当前保管人，直至吧员实收。';
    if (v.queue?.some((l) => l.id.startsWith('I-')))
      return '请核实巡场点位并提交处理依据，等待店长到场复查。';
    if (!v.canHold && role.value !== 'SUPERVISOR')
      return '当前没有本岗保管资格，钱物暂不能移交。';
    if (v.summary?.length && v.phase === 'PREPARING')
      return {
        FLOOR:
          '先认领责任区，处理 A08 故障，逐台巡检并核完外设和环境后做末巡。',
        CASHIER: '双方分别实点，核清领用和兑换关系。营业款另核封袋或无款依据。',
        BAR: '逐份核对最新机号及制作状态。停用批次须单独登记，补料后再复核。'
      }[post.value];
    if (v.sheet.previousId && v.phase === 'PREPARING')
      return '已从上一班接续，核实原凭据和未结事项后交出。';
    if (v.phase === 'PREPARING' && post.value !== 'FLOOR')
      return post.value === 'CASHIER'
        ? '交班人独立实点钱箱，核对退款待办后交出。'
        : '核对余单份次、实际持有人和原料批次，再交出。';
    if (v.phase === 'PREPARING')
      return '交班人核实 A08 故障、复机结果与旧件标签，再交出本轮清单。';
    if (v.phase === 'RECEIVING')
      return v.sheet.lines.some((l) => l.status === 'DISPUTED')
        ? '请交班人只补充被退回的事项。'
        : '接班人逐项核对清单，实际接物后再确认。';
    if (post.value !== 'FLOOR') {
      const count = v.sheet.lines.filter(
        (l) =>
          !l.completedAt &&
          (['ACTION', 'PORTION', 'BAG'].includes(l.kind) ||
            l.followUp ||
            l.stopped)
      ).length;
      return (
        '本人交接已齐。' +
        (count
          ? '还有 ' + count + ' 项原业务待办。'
          : '本单暂时没有未结业务。') +
        (post.value === 'CASHIER' ? '钱箱下班重新实点，差额另核。' : '')
      );
    }
    if (v.phase === 'SIGNING')
      return v.sheet.lines.some((l) => l.requiredBeforeSign && !l.completedAt)
        ? '员工已接齐，请补齐所有必核项的复看结果后再签字。'
        : '员工已接齐，请值班经理独立核对签字。';
    if (v.sheet.lines.some((l) => l.outage && !l.completedAt))
      return '已完成交接签字。未复机故障须继续跟进，可接续下一班。';
    if (!part.value) return '交接已签，现场复看记录见各项回执。';
    return part.value?.completedAt
      ? '交接已签，旧件已验收归位。'
      : '交接已签。接班人继续跟进旧件，直至检测通过并归位。';
  });
  async function call<T>(path = '', data?: object): Promise<T> {
    const response = await io.request(basePath + path, token, data);
    if (response.status !== 200)
      throw new Rejected(
        response.status,
        (response.data as { message?: string })?.message || '服务未就绪'
      );
    return response.data as T;
  }
  async function run(fn: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    notice.value = '';
    try {
      await fn();
    } catch (e) {
      if (e instanceof Rejected && [401, 403].includes(e.status)) {
        view.value = undefined;
        paired.value = false;
        token = '';
        pairCode.value = '';
        cancel();
      }
      error.value =
        e instanceof Rejected
          ? e.message
          : '无法连接验收服务，请检查连接后重试。';
    } finally {
      busy.value = false;
    }
  }
  function cancel() {
    edit.value = undefined;
    values.value = {};
  }
  function clear() {
    io.clear();
    pending.value = undefined;
    retry.value = false;
  }
  async function reload() {
    const latest = await call<View>();
    if (
      (edit.value &&
        !latest.actions.some(
          (a) =>
            a.type === edit.value?.type &&
            a.lineId === edit.value.lineId &&
            a.version === edit.value.version
        )) ||
      latest.sheet.id !== view.value?.sheet.id ||
      latest.sheet.version !== view.value?.sheet.version
    )
      cancel();
    view.value = latest;
  }
  type Session = {
    token: string;
    role: Role;
    id: string;
    post: Post;
    shift: number;
  };
  function restore() {
    const raw = io.read();
    pending.value = raw ? JSON.parse(raw) : undefined;
  }
  async function enter(s: Session) {
    const p = pending.value;
    if (p && (p.id !== s.id || p.role !== s.role))
      throw new Rejected(403, '有待查回执，请使用原班次和原身份重新配对。');
    post.value = s.post;
    shift.value = s.shift;
    role.value = s.role;
    token = s.token;
    paired.value = true;
    pairCode.value = '';
    await reload();
    if (p) await check();
  }
  function disconnect() {
    if (busy.value) return;
    token = '';
    paired.value = false;
    pairCode.value = '';
    view.value = undefined;
    error.value = '';
    notice.value = '';
    cancel();
  }
  async function pair() {
    await run(async () => {
      restore();
      await enter(
        await call<Session>('/session', {
          code: pairCode.value.trim().toLowerCase()
        })
      );
    });
  }
  async function issue() {
    await run(async () => {
      pairCode.value = (
        await call<{ code: string }>('/pair', {
          post: post.value,
          role: role.value,
          shift: shift.value
        })
      ).code;
    });
  }
  async function manage(
    duty?: Duty,
    field?:
      'canHold' | 'onDuty' | 'enabled' | 'canSign' | 'canCollect' | 'canApprove'
  ) {
    await run(async () => {
      const change =
        duty && field
          ? {
              personId: duty.personId,
              revision: duty.revision,
              field,
              value: !duty[field],
              reason: reason.value
            }
          : undefined;
      duties.value = await call<Duty[]>('/duties', {
        post: post.value,
        change
      });
      showDuties.value = true;
      if (change) {
        reason.value = '';
        notice.value = '授权已更新，旧会话已失效。';
        pairCode.value = '';
        if (change.personId === view.value?.actor) {
          cancel();
          view.value = undefined;
        }
      }
    });
  }
  async function refresh(
    next = role.value,
    target = post.value,
    number = shift.value
  ) {
    await run(async () => {
      restore();
      if (io.employee) {
        if (!token) return;
        await reload();
        if (pending.value) await check();
        return;
      }
      const p = pending.value;
      next = p?.role ?? next;
      target = p?.post ?? target;
      number = p?.shift ?? number;
      if (
        next !== role.value ||
        post.value !== target ||
        number !== shift.value
      ) {
        view.value = undefined;
        cancel();
        showDuties.value = false;
        duties.value = [];
        reason.value = '';
      }
      pairCode.value = '';
      role.value = next;
      post.value = target;
      shift.value = number;
      await enter(
        await call<Session>('/session', {
          role: next,
          post: target,
          shift: number
        })
      );
    });
  }
  async function confirmed(result: Receipt) {
    clear();
    cancel();
    notice.value = '已受理 · 回执 #' + result.version + ' · ' + result.personId;
    view.value = undefined;
    await reload();
  }
  async function check() {
    const p = pending.value;
    if (!p) return;
    retry.value = false;
    try {
      await confirmed(
        await call<Receipt>('/' + p.id + '/receipts/' + p.operationId)
      );
    } catch (e) {
      if (e instanceof Rejected && e.status === 404) retry.value = true;
      throw e;
    }
  }
  async function send(p: Pending) {
    retry.value = false;
    let result: Receipt;
    try {
      result = await call<Receipt>('/' + p.id + '/commands', {
        operationId: p.operationId,
        operation: p.operation
      });
    } catch (e) {
      if (e instanceof Rejected && [400, 409].includes(e.status)) {
        clear();
        if (e.status === 409) await reload();
      }
      throw e;
    }
    await confirmed(result);
  }
  async function submit(a: Action) {
    if (!view.value || pending.value || busy.value) return;
    if (edit.value !== a && (a.fields.length || a.type === 'CARRY')) {
      cancel();
      edit.value = a;
      error.value = '';
      notice.value = '';
      return;
    }
    const operation: Pending['operation'] = {
      type: a.type,
      version: a.version
    };
    if (a.lineId) operation.lineId = a.lineId;
    for (const f of a.fields) {
      const val = values.value[f.key]?.trim();
      if (!val) {
        error.value = '请填写' + f.title;
        return;
      }
      operation[f.key] = val;
    }
    const p = {
      id: view.value.sheet.id,
      role: role.value,
      post: post.value,
      shift: shift.value,
      operationId:
        (/^[IDT]_/.test(a.type) ? 'w-' : '') +
        Date.now().toString(36) +
        '-' +
        Math.random().toString(36).slice(2) +
        '-' +
        Math.random().toString(36).slice(2),
      operation
    };
    await run(async () => {
      io.save(JSON.stringify(p));
      pending.value = p;
      await send(p);
    });
  }
  const uploadPhoto = (data: object) => call<{ id: string }>('/evidence', data);
  const acknowledge = (alert: Alert) =>
    run(async () => {
      await call('/alerts/ack', alert);
      await reload();
      notice.value = '已知悉提醒，原事项仍须办理。';
    });
  const repeat = () =>
    run(async () => {
      if (pending.value && retry.value) await send(pending.value);
    });
  return {
    post,
    shift,
    pairCode,
    paired,
    pair,
    disconnect,
    duties,
    reason,
    showDuties,
    manage,
    issue,
    role,
    view,
    busy,
    error,
    notice,
    edit,
    values,
    pending,
    retry,
    part,
    items,
    hint,
    actions,
    cancel,
    refresh,
    submit,
    repeat,
    uploadPhoto,
    acknowledge
  };
}
