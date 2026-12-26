import { Fault, verifyDuty } from './duties.mjs';
import { activePolicy, defaults } from './policies.mjs';
import { bindPhoto, photoFields } from './evidence.mjs';
export function weekly(day) {
  const dayNumber = new Date(day + 'T12:00:00+08:00').getUTCDay() || 7;
  return [
    null,
    null,
    ['全机位体验', '按机号核键盘、鼠标脚贴、垫面、机械臂与开关，记录当时处理'],
    ['全场玻璃', '核门窗玻璃上沿、下沿和污迹，记录指定清洁人'],
    [
      '空调与风口',
      '核空调表面、滤网、新排风口，含吧台、卫生间及包间，由有权人员处理'
    ],
    ['卫生间深清', '核墙面、门、死角及设备的深清结果'],
    ['库房整理', '核分区、分类、标签、货架、地面和堆放', 'CASHIER BAR'],
    ['消防专项', '核消防通道、灭火器清洁、有效期及合格情况']
  ][dayNumber];
}
const daily = [
  ['门口物料与过道', '门口、通道、吧台附近的堆物、积灰及通行'],
  ['收银台面', '清台，工作无关物品归位', 'CASHIER'],
  ['抽屉柜内', '分柜整理和标识，避开现金与顾客资料', 'CASHIER BAR'],
  ['操作台与器具', '清洁、归位和完好情况', 'BAR'],
  ['茶底、水果、材料', '核原料状态、批次标签和时效', 'BAR'],
  ['能耗与窗帘', '空置设备、包间和窗帘开合'],
  ['每台机位', '逐台核显示器、键鼠、鼠标垫、桌椅、地面和福利用品，含高端区'],
  ['日清机位与换垫', '指定机号、深清、换垫和清洗结果'],
  ['洗手间', '台盆、镜面、便器、地面、纸品和福利品'],
  [
    '员工仪容工装',
    '含保洁，管理人现场核对工牌、仪容与着装',
    'FLOOR BAR CASHIER'
  ]
];
const rounds = [
  ['员工在岗', '观察服务状态，及时调整岗位', 'FLOOR CASHIER BAR'],
  ['吧台', '分别核收银台和水吧整洁', 'CASHIER BAR'],
  ['收台积压', '离客即清。列出积压机号，超过 5 台须跟进'],
  ['桌面与餐具', '桌面垃圾及已用餐具'],
  ['营业区地面', '座位周边垃圾，单机位烟头超过 5 个须跟进'],
  ['空气与通风', '按区核烟味，上座率达到 50% 时核新风排风'],
  ['在座服务', '空杯、空壶、烟灰缸，取证避开可识别顾客'],
  ['温度与能耗', '本轮温度及空置区域设备'],
  ['游戏体验', '高端区刷新率、外设反馈，异常关联报修单'],
  ['洗手间', '核用品、设备、线路、异味、厕纸及当轮打卡表'],
  ['新品宣传', '核上新日期与原宣传截图。无适用活动需说明依据', 'BAR CASHIER']
];
const periods = [
  ['DAY', '日检', '09:00', '15:00', daily, [1, 2, 3, 4, 5, 6, 9]],
  [
    'PEAK',
    '高峰巡场',
    '17:00',
    '19:00',
    rounds.slice(0, 10),
    [2, 3, 4, 5, 7, 10]
  ],
  ['NIGHT', '夜巡', '21:00', '次日 00:00', rounds, [2, 3, 4, 5, 7, 10, 11]]
];
const fail = (msg) => {
  throw new Fault(400, msg);
};
const field = (key, title, options) => ({
  key,
  title,
  ...(options ? { options } : {})
});
const proof = field('proof', '现场结论与依据');
const minutes = field('minutes', '限几分钟内处理（1–1440）');
const point = field('point', '具体点位');
const future = (op, now) => {
  if (!/^[1-9]\d{0,3}$/.test(op.minutes) || Number(op.minutes) > 1440)
    fail('期限须为 1 至 1440 分钟');
  return now + Number(op.minutes) * 60000;
};
const measurements = {
  W02: ['A08', 'A12', 'A16'].map((id) =>
    field(id, id + ' 功能检查', ['正常', '异常', '未核'])
  ),
  A07: ['A08', 'A12', 'A16'].map((id) =>
    field(id, id + ' 机位', ['正常', '异常', '未核'])
  ),
  A08: [field('seats', '深清与换垫机号')],
  P03: [field('count', '积压台数'), field('seats', '积压机号，无填无')],
  P05: [field('count', '单机位最多烟头数')],
  P06: [
    field('load', '上座率（整数百分比）'),
    field('fan', '新风排风', ['已开启', '未开启', '未核'])
  ]
};
function checkObservation(op, code) {
  if (op.type === 'I_WAIT' || op.type === 'I_SKIP') return;
  if (op.count !== undefined && !/^\d{1,4}$/.test(op.count))
    fail('请填写非负整数');
  if (code === 'P03') {
    const seats = op.seats === '无' ? [] : op.seats.split(/[、,，\s]+/);
    if (
      seats.length !== Number(op.count) ||
      new Set(seats).size !== seats.length ||
      seats.some((v) => !/^[A-Z]\d{2,4}$/.test(v))
    )
      fail('请逐台填写机号，数量须一致');
  }
  if (
    op.load !== undefined &&
    (!/^\d{1,3}$/.test(op.load) || Number(op.load) > 100)
  )
    fail('上座率须为 0 至 100');
  if (
    ['I_OK', 'I_PASS'].includes(op.type) &&
    (Number(op.count) > 5 ||
      (Number(op.load) >= 50 && op.fan !== '已开启') ||
      (['A07', 'W02'].includes(code) &&
        ['A08', 'A12', 'A16'].some((k) => op[k] !== '正常')))
  )
    fail('现场存在异常或未核，请登记跟进');
}
export const inspectionRoot = (round) =>
  new Date(+round.createdAt + 8 * 3600000).toISOString().slice(0, 10);
export function checks(context) {
  const { events, latest, actor, now } = context;
  const today = inspectionRoot({ createdAt: now });
  const dates = new Set([
    today,
    ...events
      .filter((e) => e.item.startsWith('I-'))
      .map((e) => e.snapshot.day ?? context.day)
  ]);
  const manager = actor.role === 'SUPERVISOR';
  const auditor = actor.role === 'AUDITOR';
  const all = [];
  for (const day of dates)
    for (const [period, name, start, end, items, photos] of periods) {
      const startAt = Date.parse(day + 'T' + start + ':00+08:00');
      const endAt =
        period === 'NIGHT'
          ? startAt + 10800000
          : Date.parse(day + 'T' + end + ':00+08:00');
      const extra =
        period === 'DAY' && latest.FLOOR.fieldVersion >= 2 && weekly(day);
      (extra ? [...items, extra] : items).forEach(
        ([title, hint, posts = 'FLOOR'], index) => {
          const code =
            index === 10 && extra
              ? 'W0' + (new Date(day + 'T12:00:00+08:00').getUTCDay() || 7)
              : (period === 'DAY' ? 'A' : 'P') +
                String(index + 1).padStart(2, '0');
          const id =
            'I-' + period + '-' + code + (day === context.day ? '' : '-' + day);
          const history = events.filter((e) => e.item === id);
          const previous = history.at(-1);
          const state = previous?.snapshot ?? { status: '未检查' };
          const photo = code.startsWith('W')
            ? !['W02', 'W06'].includes(code)
            : photos.includes(index + 1);
          const open = [
            '待整改',
            '待复看',
            '已退回',
            '待复查',
            '观察中',
            '督导待核'
          ].includes(state.status);
          if (day !== today && !previous) state.status = '未登记';
          if (
            !manager &&
            !auditor &&
            actor.role !== 'ADMIN' &&
            (!open ||
              state.owner !== actor.personId ||
              state.post !== actor.post)
          )
            return;
          const choices = posts
            .split(' ')
            .flatMap((post) => [latest[post].outgoing, latest[post].incoming]);
          const actions = [];
          const owner = field('owner', '指定本岗处理人', choices);
          const standard = [
            ...(measurements[code] ?? []),
            proof,
            ...(photo
              ? [
                  field(
                    'photo',
                    code === 'P11' ? '当轮宣传截图编号' : '当轮照片编号'
                  )
                ]
              : [])
          ];
          function add(type, label, fields) {
            actions.push({
              type,
              label,
              fields,
              lineId: id,
              version: previous?.version ?? 0
            });
          }
          if (manager && !previous && day === today) {
            add('I_OK', '正常', standard);
            add('I_FAIL', '登记异常', [...standard, point, owner, minutes]);
            add('I_WAIT', '暂未核', [
              point,
              field('proof', '未核原因和复看要求'),
              owner,
              minutes
            ]);
            if (code === 'P11')
              add('I_SKIP', '无适用活动', [
                field('proof', '活动范围及日期依据')
              ]);
          }
          if (manager && open && state.status !== '督导待核') {
            if (['待复查', '观察中'].includes(state.status)) {
              add('I_PASS', '到场通过', [
                ...(measurements[code] ?? []),
                field('visit', '复查方式', ['本人到场']),
                field('proof', '复查结果及现场凭据'),
                ...(photo ? [field('photo', '本次复查照片编号')] : [])
              ]);
              if (latest.FLOOR.fieldVersion >= 2) {
                const pass = actions.find((a) => a.type === 'I_PASS');
                if (code.startsWith('W') || state.independent) {
                  pass.type = 'I_REFER';
                  pass.label = '店内初核并送督导';
                } else add('I_REFER', '送督导终核', pass.fields);
              }
              add('I_RETURN', '退回补做', [
                field('proof', '未通过原因及要求'),
                minutes
              ]);
              add('I_OBSERVE', '继续观察', [proof, minutes]);
            } else add('I_ASSIGN', '改派', [owner, field('proof', '改派原因')]);
          }
          if (auditor && state.status === '督导待核') {
            add('I_FINAL', '独立到场终核', [
              field('visit', '复核方式', ['本人到场']),
              field('proof', '现场复核结论及依据')
            ]);
            add('I_REJECT', '退回该点补做', [
              field('proof', '退回原因和补做要求'),
              minutes
            ]);
          }
          if (
            !manager &&
            !auditor &&
            actor.role !== 'ADMIN' &&
            ['待整改', '待复看', '已退回'].includes(state.status)
          ) {
            add(
              'I_FIX',
              state.status === '待复看' ? '提交复看结果' : '提交整改',
              [
                field('proof', '处理结果及现场依据'),
                ...(photo ? [field('photo', '本次现场照片编号')] : [])
              ]
            );
          }
          for (const action of actions)
            photoFields(context, { id, day, period, code }, action);
          const trail = history.map((e) => ({
            imageId: e.snapshot.imageId,
            reusedFrom: e.snapshot.reusedFrom,
            person: e.personId,
            time: +e.acceptedAt,
            label: e.snapshot.label,
            proof: e.operation.proof,
            photo: e.operation.photo,
            details: e.snapshot.details
          }));
          const due = state.nextDue ?? state.dueAt;
          all.push({
            id,
            period,
            day,
            startAt,
            endAt,
            window: state.observedAt
              ? state.observedAt < startAt || state.observedAt > endAt
                ? '时段外演练'
                : '时段内登记'
              : now < startAt
                ? '尚未开始'
                : now > endAt
                  ? '已过时段'
                  : '当期',
            name,
            start,
            end,
            code,
            title,
            hint,
            photo,
            open,
            cycle: previous?.version ?? 0,
            overdue: !!(open && due < now),
            ...state,
            trail,
            actions
          });
        }
      );
    }
  return all;
}
export async function recordCheck(tx, context, row, op) {
  const { now, actor, events, latest } = context;
  const current =
    events.filter((e) => e.item === row.id).at(-1)?.snapshot ?? {};
  const status = {
    I_OK: '正常',
    I_SKIP: '不适用',
    I_WAIT: '待复看',
    I_FAIL: '待整改',
    I_FIX: '待复查',
    I_RETURN: '已退回',
    I_PASS: '已关闭',
    I_REFER: '督导待核',
    I_REJECT: '已退回',
    I_FINAL: '已关闭',
    I_OBSERVE: '观察中'
  };
  const next = {
    ...current,
    policy:
      current.policy ?? (row.trail.length ? defaults : activePolicy(events)),
    day: row.day,
    status: status[op.type] ?? current.status,
    label: row.actions.find((a) => a.type === op.type).label
  };
  for (const k of ['imageId', 'imageDigest', 'reusedFrom', 'wide'])
    delete next[k];
  await bindPhoto(tx, context, row, op, next);
  if (op.photo && !next.imageId) {
    const ref = op.photo.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{3,56}$/.test(ref))
      fail('照片编号请用 3 至 56 位字母、数字或短横线');
    if (
      events.some(
        (e) =>
          e.snapshot.photoRef === ref &&
          ((e.snapshot.day ?? context.day) !== row.day ||
            e.item.split('-')[1] !== row.period ||
            e.item === row.id ||
            op.type === 'I_PASS' ||
            op.type === 'I_FIX')
      )
    )
      fail('照片编号已用于其他轮次或本项旧记录，请核对当轮凭据');
    next.photoRef = ref;
  } else delete next.photoRef;
  if (op.owner) {
    if (op.owner === current.owner) fail('请选择另一位处理人');
    const post = Object.keys(latest).find((k) =>
      [latest[k].incoming, latest[k].outgoing].includes(op.owner)
    );
    await verifyDuty(
      tx,
      {
        personId: op.owner,
        storeId: actor.storeId,
        role: latest[post].incoming === op.owner ? 'IN' : 'OUT',
        post
      },
      true
    );
    next.owner = op.owner;
    next.post = post;
  }
  if (!row.trail.length) {
    checkObservation(op, row.code);
    next.result = next.status;
    next.observedAt = now;
    if (op.point) {
      next.point = op.point;
      next.dueAt = future(op, now);
    }
  }
  if (op.type === 'I_FIX') {
    next.firstSubmittedAt ??= now;
    next.submittedAt = now;
    next.by = actor.personId;
    next.attempt = (current.attempt ?? 0) + 1;
    next.nextDue = now + next.policy.review * 60000;
  }
  if (op.type === 'I_REFER') {
    if (next.by === actor.personId) fail('经办人与初核人须独立');
    checkObservation({ ...op, type: 'I_PASS' }, row.code);
    next.reviewer = actor.personId;
    next.reviewedAt = now;
    next.independent = true;
    next.nextDue = now + next.policy.final * 60000;
  }
  if (['I_FINAL', 'I_REJECT'].includes(op.type)) {
    if (
      actor.role !== 'AUDITOR' ||
      [next.by, next.reviewer].includes(actor.personId)
    )
      fail('需独立督导复核');
    next.auditor = actor.personId;
    next.auditAt = now;
    if (op.type === 'I_FINAL') next.closedAt = now;
    else next.nextDue = future(op, now);
  }
  if (['I_RETURN', 'I_OBSERVE', 'I_PASS'].includes(op.type)) {
    if (next.by === actor.personId) fail('复查人须独立');
    next.reviewedAt = now;
    next.reviewer = actor.personId;
    if (op.minutes) next.nextDue = future(op, now);
    if (op.type === 'I_PASS') {
      checkObservation(op, row.code);
      next.closedAt = now;
    }
  }
  next.details = row.actions
    .find((a) => a.type === op.type)
    .fields.filter((f) => !['proof', 'photo'].includes(f.key))
    .map((f) => f.title + ' ' + op[f.key])
    .join(' · ');
  return next;
}
