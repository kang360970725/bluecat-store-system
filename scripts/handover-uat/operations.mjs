// Operational rules for the fictional acceptance store. Persisted via the same
// locked round, version check and append-only receipts as ordinary handovers.
import { newGap, gapDisplay, gapActions, traceGap } from './discrepancies.mjs';
import { Fault } from './duties.mjs';
import { sheetStatus, isUnmade } from '../../packages/shared/src/handover.ts';
export const goods = [
  ['C04', '香烟', '包', 30, 5, 1, 0],
  ['C05', '槟榔', '袋', 12, 0, 0, 0],
  ['C06', '打火机', '个', 16, 0, 0, 4],
  ['C07', '红牛', '罐', 24, 0, 0, 0]
];
const hardware = ['主机设备', '显示器', '鼠标③', '键盘', '耳机', '鼠标⑥'];
const stations = ['A08', 'A12', 'A16'];
const result = ['正常', '异常', '未核'];
const check = (key, title, options = result) => ({ key, title, options });
const input = (key, title) => ({ key, title });
const proof = input('proof', '核实依据');
const why = input('reason', '原因与处理依据');
const minutes = input('minutes', '下次复看前的分钟数');
const accepted = (l) => l.status === 'ACCEPTED';
const fail = (message) => {
  throw new Fault(400, message);
};
function number(raw, max = 99999999) {
  if (!/^\d{1,8}$/.test(raw) || Number(raw) > max)
    fail('请填写 0 至 ' + max + ' 的整数');
  return Number(raw);
}
function deadline(op, now) {
  const n = number(op.minutes, 1440);
  if (!n) fail('复看时间必须在 1 至 1440 分钟内');
  return now + n * 60000;
}
function money(raw) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(raw)) fail('实点金额须非负且最多两位小数');
  const [unit, dec = ''] = raw.split('.');
  return Number(unit) * 100 + Number(dec.padEnd(2, '0'));
}
const yuan = (n) => '¥' + (n / 100).toFixed(2);
const physical = ['STOCK', 'GEAR', 'BAG'];
const routine = ['DESK', 'STOCK', 'ZONE', 'SEAT', 'GEAR', 'CLEAN', 'LAST'];
function line(owner, id, kind, title, next, dueAt, extra = {}) {
  return {
    id,
    kind,
    title,
    next,
    dueAt,
    owner,
    version: 1,
    status: 'DRAFT',
    edition: 2,
    ...extra
  };
}
export function routineLines(post, owner, now) {
  const make = (id, kind, title, next, extra) =>
    line(owner, id, kind, title, next, now + 1800000, extra);
  if (post === 'CASHIER')
    return [
      make('C02', 'DESK', '吧台', '核查台面、柜内外、地面和交界处'),
      make('C03', 'DESK', '水吧操作台', '核查交界处及台面，不代替吧员批次核验'),
      ...goods.map(([id, name, unit, book, issued, service, redeemed]) =>
        make(
          id,
          'STOCK',
          name + ' · 演练装（' + unit + '）',
          '原账 ' +
            book +
            unit +
            (issued
              ? '，未扣领用 ' + issued + '（含客勤 ' + service + '）'
              : '') +
            (redeemed ? '，已扣兑换 ' + redeemed : '') +
            '。按原单核对数量',
          { holder: owner, unit, book, issued, service, redeemed }
        )
      )
    ];
  if (post === 'FLOOR')
    return [
      make(
        'F00',
        'ZONE',
        '责任区 · A 区',
        '普通区 A08、A12，高端区 A16。认区后逐台巡检'
      ),
      ...stations.map((seat) =>
        make(
          'F-' + seat,
          'SEAT',
          seat + ' · ' + (seat === 'A16' ? '高端区' : '普通区'),
          '按机号检查六列设备、座椅、地面及福利用品',
          { seat }
        )
      ),
      make(
        'F-CLEAN',
        'CLEAN',
        '卫生与环境',
        '分别核外设、桌面、换垫、通道、洗手间和能耗'
      ),
      ...[
        ['G01', 'S 级鼠标'],
        ['G02', '自选耳机'],
        ['G03', '备用键盘']
      ].map(([id, name]) =>
        make(
          id,
          'GEAR',
          name + ' · ' + id,
          '按标签确认唯一实际位置，位置不明须待核'
        )
      ),
      make(
        'F-Z',
        'LAST',
        '末巡与交接',
        '核对在座服务、呼叫、待清机位和未结承诺'
      )
    ];
  return [];
}
export function setup(lines, post, owner, now) {
  for (const l of lines) l.edition = 2;
  if (post === 'CASHIER') {
    const c = lines.find((l) => l.kind === 'CASH');
    c.title = '备用金 · 前台 01（人民币）';
    c.next = '按原表独立实点，标准以原件为准';
    lines.push(
      line(
        owner,
        'BAG',
        'BAG',
        '营业款 · 独立封袋',
        '按原件记录封袋。营业款与备用金分开',
        now + 1800000
      )
    );
  }
  if (post === 'BAR') {
    const cup = lines[0];
    Object.assign(cup, {
      title: '订单 027 · 第 2 杯 / 共 3 杯',
      target: 'B06',
      stage: '已做好',
      next: '第 1 杯已送达。本杯已做好，送至 B06',
      remakes: 0
    });
    lines.push({
      ...cup,
      id: '027-3',
      title: '订单 027 · 第 3 杯 / 共 3 杯',
      paused: true,
      next: '原单变更待核，暂停交付'
    });
    lines.push({
      ...cup,
      id: '031-1',
      title: '订单 031 · 热饮 1 杯',
      batch: '031',
      target: 'A16',
      stage: '待制',
      paused: true,
      next: '茶底 A 标签待核，暂停制作'
    });
    delete lines.at(-1).holder;
    Object.assign(lines[1], {
      kind: 'BATCH',
      holder: owner,
      title: '茶底 A · 热饮档',
      next: '开封标签待核。先记录批次、实余和存放位置',
      stopped: true
    });
  }
  return lines.concat(routineLines(post, owner, now));
}
export function carryable(l) {
  return (
    l.status === 'ACCEPTED' &&
    !l.completedAt &&
    (['ITEM', 'ACTION', 'PORTION', 'CASH', 'BAG', 'BATCH'].includes(l.kind) ||
      l.followUp)
  );
}
export function freshCarry(sheet, now) {
  const rows = sheet.lines
    .filter((l) => carryable(l) || !!l.delivery)
    .map((l) => {
      const copy = {
        ...l,
        origin: l.origin ?? sheet.id,
        fromRound: sheet.id,
        fromVersion: l.version,
        status: 'DRAFT',
        version: l.target ? l.version + 1 : 1
      };
      if (l.gap) {
        copy.gap = structuredClone(l.gap);
        traceGap(
          copy,
          { shiftNo: sheet.shiftNo + 1 },
          sheet.incoming,
          now,
          '跨班接续',
          '来自第 ' + (sheet.shiftNo + 1) + ' 轮 · ' + l.gap.status
        );
      }
      if (copy.coordination?.checkedAt) delete copy.coordination;
      if (l.kind === 'CASH') {
        for (const key of [
          'receivedCents',
          'outgoingCents',
          'counts',
          'lastTake'
        ])
          delete copy[key];
        copy.next = '本班重新独立实点，历史差额另核';
        copy.checked = false;
        copy.dueAt = now + 900000;
      }
      if (l.kind === 'BATCH') copy.checked = false;
      if (l.followUp && routine.includes(l.kind)) {
        copy.id = 'FOLLOW-' + (l.originShift ?? sheet.shiftNo) + '-' + l.id;
        copy.kind = 'ACTION';
        copy.originShift = sheet.shiftNo;
        delete copy.holder;
      }
      return copy;
    });
  if (sheet.lines.some((l) => l.edition === 2)) {
    for (const l of sheet.lines.filter(
      (x) =>
        x.coordination &&
        !x.coordination.checkedAt &&
        !carryable(x) &&
        !x.delivery
    )) {
      const key = l.managerOnly
        ? l.id
        : 'REV-' + sheet.shiftNo + '-' + rows.length;
      rows.push(
        line(
          l.coordination.manager,
          key,
          'NOTICE',
          l.title + ' · 管理复查',
          l.coordination.measure,
          l.coordination.dueAt,
          {
            managerOnly: true,
            coordination: l.coordination,
            fromRound: sheet.id,
            sourceLineId: l.id
          }
        )
      );
    }
    rows.push(...routineLines(sheet.post, sheet.incoming, now));
    if (sheet.post === 'CASHIER' && !rows.some((l) => l.kind === 'BAG'))
      rows.push(
        line(
          sheet.incoming,
          'BAG',
          'BAG',
          '营业款 · 独立封袋',
          '按本班原件重新核对',
          now + 1800000
        )
      );
  }
  return rows;
}
function accept(l, actor) {
  l.status = 'ACCEPTED';
  l.owner = actor.personId;
  if (physical.includes(l.kind) || l.kind === 'BATCH')
    l.holder = actor.personId;
}
function difference(sheet, l, actor, now, text) {
  const id = 'D' + sheet.shiftNo + '-' + l.id;
  sheet.lines.push({
    ...line(
      actor.personId,
      id,
      'ACTION',
      l.title + ' · 差异待核',
      text + '。只登记复核凭据，不改账',
      now + 900000
    ),
    status: 'ACCEPTED',
    sourceLineId: l.id,
    ...(sheet.fieldVersion >= 3
      ? { gap: newGap(sheet, l, actor.personId, now, now + 900000) }
      : {}),
    origin: sheet.id
  });
}
function differenceText(n, unit) {
  return (n > 0 ? '+' : '') + n + unit;
}
function cashier(s, l, a, add) {
  const out = a.role === 'OUT' && l.status === 'DRAFT';
  const incoming = a.role === 'IN' && l.status === 'SENT';
  if (l.kind === 'DESK' && out)
    add(
      'DESK',
      '登记台面',
      [
        check('surface', '台面'),
        check('cabinet', '柜内外'),
        check('ground', '地面及交界'),
        proof
      ],
      (op) => {
        l.checked = true;
        l.followUp = [op.surface, op.cabinet, op.ground].some(
          (v) => v !== '正常'
        );
        l.next =
          '台面' +
          op.surface +
          ' · 柜内外' +
          op.cabinet +
          ' · 地面及交界' +
          op.ground +
          ' · ' +
          op.proof;
      }
    );
  if (l.kind === 'STOCK' && a.canHold && (out || incoming)) {
    const count = input('qty', '实盘数量（' + l.unit + '）');
    if (out)
      add(
        'STOCK_OUT',
        l.checked ? '本项复点' : '盘点商品',
        [
          count,
          input('ref', '原单号及截止时点'),
          check('relation', '账外领用与兑换关系', ['已核清', '待核'])
        ],
        (op) => {
          delete l.lastTake;
          l.outQty = number(op.qty);
          l.checked = op.relation === '已核清';
          l.ref = op.ref;
          // Issued already includes service use. Redemptions are already in the book.
          l.expected = l.checked ? l.book - l.issued : null;
          l.next = l.checked
            ? '原账 ' +
              l.book +
              '，未扣领用 ' +
              l.issued +
              '（含客勤 ' +
              l.service +
              '），已扣兑换 ' +
              l.redeemed +
              '。应存 ' +
              l.expected +
              l.unit
            : '领用关系待核，不推算应存，请复点';
        }
      );
    if (incoming)
      add('STOCK_IN', '实盘并接收', [count], (op, now) => {
        delete l.lastTake;
        l.inQty = number(op.qty);
        accept(l, a);
        const text =
          '实收减交出 ' +
          differenceText(l.inQty - l.outQty, l.unit) +
          '，实收减应存 ' +
          differenceText(l.inQty - l.expected, l.unit);
        l.next = text;
        if (l.inQty !== l.outQty || l.inQty !== l.expected)
          difference(s, l, a, now, text);
      });
  }
  if (l.kind === 'CASH' && a.canHold && (out || incoming)) {
    const side = out ? 'OUT' : 'IN';
    const previous = l.counts?.[side];
    add(
      'COUNT',
      previous ? '复点备用金' : '实点备用金',
      [
        input('amount', '本人实点金额（元）'),
        check('currency', '币种', ['人民币']),
        input('ref', '实点依据')
      ],
      (op, now) => {
        if (out) delete l.lastTake;
        l.counts ??= {};
        l.counts[side] = { cents: money(op.amount), ref: op.ref, at: now };
        l.checked = true;
      }
    );
    if (incoming && previous)
      add(
        'RECEIVE',
        '确认实际收讫',
        [input('amount', '本人实际收讫（元）'), proof],
        (op, now) => {
          const received = money(op.amount);
          delete l.lastTake;
          l.receivedCents = received;
          l.holder = a.personId;
          accept(l, a);
          const delta = received - l.outgoingCents;
          l.next =
            '接班实点 ' + yuan(previous.cents) + '，实际收讫 ' + yuan(received);
          if (delta || previous.cents !== received)
            difference(
              s,
              l,
              a,
              now,
              '实收减交出 ' +
                yuan(delta) +
                '，实收减实点 ' +
                yuan(received - previous.cents)
            );
        }
      );
  }
  if (l.kind === 'BAG') {
    if (out && a.canHold && !l.seal) {
      add('SEAL', '登记封袋', [input('seal', '封签编号'), proof], (op) => {
        delete l.noBag;
        l.seal = op.seal;
        l.checked = true;
        l.holder = a.personId;
        l.next = '封签 ' + op.seal + ' · 待交接保管';
      });
      add('NO_BAG', '本班无营业款', [proof], (op, now) => {
        l.checked = true;
        l.noBag = true;
        l.next = '无款依据 · ' + op.proof;
      });
    }
    if (incoming && (l.noBag || a.canHold))
      add(
        'TAKE_BAG',
        l.noBag ? '核实无款' : '核封并接管',
        l.noBag ? [] : [input('seal', '核对封签编号')],
        (op, now) => {
          if (!l.noBag && l.seal !== op.seal) fail('封签不一致，请提出异议');
          accept(l, a);
          if (l.noBag) {
            delete l.holder;
            l.completedAt = now;
          } else l.next = '封签 ' + l.seal + ' · 等待授权收款人收讫';
        }
      );
    if (
      a.role === 'SUPERVISOR' &&
      a.canCollect &&
      accepted(l) &&
      !l.completedAt
    )
      add(
        'COLLECT',
        '授权收款',
        [input('seal', '封签编号'), input('receipt', '原收款收据号')],
        (op, now) => {
          if (op.seal !== l.seal) fail('封签不一致');
          l.completedAt = now;
          l.collector = a.personId;
          l.next = '收讫凭据 ' + op.receipt;
          delete l.holder;
        }
      );
  }
}

const hygiene = [
  '外设卫生',
  '桌面卫生',
  '换垫',
  '通道',
  '洗手间',
  '温度照明与能耗',
  '高端区'
];
const last = ['呼叫', '在座服务', '离客清台', '送餐', '未结承诺'];
const locations = [
  '柜内',
  '库房',
  '借出 A08',
  '借出 A12',
  '借出 A16',
  '出租',
  '送修',
  '待查'
];
const seatChecks = [...hardware, '座椅', '地面', '福利用品'];
function patrol(s, l, a, add) {
  const out = a.role === 'OUT' && l.status === 'DRAFT';
  const mine =
    a.role === 'IN' && accepted(l) && l.owner === a.personId && !l.completedAt;
  if (out && l.kind === 'ZONE')
    add(
      'ZONE',
      '认领责任区',
      [input('scope', '当班起止、支援范围和依据')],
      (op, now) => {
        l.checked = true;
        l.start = now;
        l.next = 'A08、A12、A16 · ' + op.scope;
      }
    );
  if (out && s.lines.some((x) => x.kind === 'ZONE' && x.checked)) {
    if (l.kind === 'GEAR' && a.canHold)
      add(
        'LOCATE',
        '核对标签与位置',
        [
          input('tag', '实物或原单标签'),
          check('place', '当前位置', locations),
          proof
        ],
        (op) => {
          const lastCheck = s.lines.find((x) => x.kind === 'LAST');
          if (lastCheck?.checked && lastCheck.status === 'DRAFT') {
            lastCheck.checked = false;
            lastCheck.version++;
            lastCheck.next = '位置有变动，须重做末巡';
          }
          if (op.tag !== l.id) fail('标签与原物不符');
          l.location = op.place;
          l.checked = true;
          l.followUp = op.place === '待查';
          l.requiredBeforeSign = l.followUp;
          if (op.place === '柜内') l.holder = a.personId;
          else delete l.holder;
          l.next = '位置 · ' + op.place + ' · ' + op.proof;
        }
      );
    const active = s.lines.some(
      (x) =>
        l.seat && (x.machine ?? x.id) === l.seat && x.outage && !x.completedAt
    );
    if (
      l.kind === 'SEAT' &&
      !active &&
      l.status === 'DRAFT' &&
      !s.lines.some(
        (x) => x.id === l.seat && ['FAULT', 'SWAP'].includes(x.kind)
      )
    ) {
      add(
        'OUTAGE',
        '登记新停机',
        [
          input('symptom', '故障现象'),
          input('measure', '隔离措施及对客安排'),
          input('next', '后续处理动作'),
          minutes
        ],
        (op, now) => {
          const key = 'DOWN-' + l.seat;
          if (s.lines.some((x) => x.id === key))
            fail('该机位已登记，请核实原记录');
          s.lines.push(
            line(
              a.personId,
              key,
              'ACTION',
              l.seat + ' 机位 · 未复机',
              op.measure + ' · ' + op.next,
              deadline(op, now),
              {
                fault: op.symptom,
                outage: true,
                machine: l.seat,
                sourceLineId: l.id
              }
            )
          );
          l.checked = false;
          l.next = '停机已登记，须按停机状态重新巡检';
          const final = s.lines.find((x) => x.kind === 'LAST');
          if (final?.checked) {
            final.checked = false;
            final.next = '新增停机，须重做末巡';
            final.version++;
          }
        }
      );
    }
    const checklist = { SEAT: seatChecks, CLEAN: hygiene, LAST: last }[l.kind];
    const blocked =
      l.kind === 'LAST' &&
      s.lines.some(
        (x) => ['SEAT', 'CLEAN', 'GEAR'].includes(x.kind) && !x.checked
      );
    if (
      checklist &&
      !blocked &&
      !s.lines.some(
        (x) => x.id === l.seat && ['SWAP', 'FAULT'].includes(x.kind)
      )
    )
      add(
        'INSPECT',
        l.kind === 'LAST'
          ? '登记末巡'
          : l.seat
            ? '巡检 ' + l.seat
            : '登记环境巡检',
        [
          ...checklist.map((key, i) =>
            check('p' + i, key, active && i === 0 ? ['停机'] : result)
          ),
          input('proof', '现场依据，异常或未核请写明原因与复看安排'),
          minutes
        ],
        (op, now) => {
          const due = deadline(op, now);
          l.results = checklist.map((key, i) => op['p' + i]);
          l.checked = true;
          l.inspectedAt = now;
          l.followUp = l.results.some((v) => v !== '正常' && v !== '停机');
          l.requiredBeforeSign = l.followUp;
          l.next = op.proof;
          if (l.followUp) l.dueAt = due;
          if (l.kind !== 'LAST') {
            const final = s.lines.find((x) => x.kind === 'LAST');
            if (final?.checked && final.status === 'DRAFT') {
              final.checked = false;
              final.version++;
              final.next = '巡检有变动，须重做末巡';
            }
          }
        }
      );
  }
  if (out && l.kind === 'SWAP')
    add(
      'DEFER',
      '保留停机并交接',
      [
        why,
        input('measure', '隔离措施及对客安排'),
        input('next', '后续处理动作'),
        minutes
      ],
      (op, now) => {
        l.kind = 'ACTION';
        l.outage = true;
        l.title = l.id + ' 机位 · 未复机';
        l.next = op.reason + ' · ' + op.measure + ' · ' + op.next;
        l.dueAt = deadline(op, now);
      }
    );
  if (mine && l.outage) {
    const fields = [
      input('proof', '复机检测凭据'),
      input('service', '对客恢复可用依据')
    ];
    const recover = (op, now) => {
      if (op.tag) {
        if (
          !/^[A-Z][A-Z0-9-]{1,31}$/.test(op.tag) ||
          s.lines.some((x) => x.id === op.tag)
        )
          fail('须使用未占用的大写旧件标签');
        s.lines.push(
          line(
            a.personId,
            op.tag,
            'ITEM',
            (l.machine ?? l.id) + ' 换下的旧件 · ' + op.tag,
            '按标签交接或登记送修',
            now + 3600000,
            { holder: a.personId, status: 'ACCEPTED', sourceLineId: l.id }
          )
        );
      }
      l.completedAt = now;
      l.title = (l.machine ?? l.id) + ' 机位 · 已复机';
      l.next =
        op.proof +
        ' · ' +
        op.service +
        (op.tag ? ' · 旧件 ' + op.tag : ' · 未换件');
    };
    add('RECOVER', '未换件复机', fields, recover);
    if (a.canHold)
      add(
        'FIX_SWAP',
        '换件复机并接管旧件',
        [...fields, input('tag', '旧件标签')],
        recover
      );
  }
}
function routineAcceptance(l, a, add) {
  if (a.role !== 'IN') return;
  if (
    l.status === 'SENT' &&
    ['DESK', 'SEAT', 'ZONE', 'LAST', 'CLEAN', 'GEAR', 'BATCH'].includes(l.kind)
  ) {
    const tangible =
      l.kind === 'BATCH' || (l.kind === 'GEAR' && l.location === '柜内');
    if (!tangible || a.canHold)
      add(
        'CHECK_IN',
        tangible ? '核实接物' : l.followUp ? '接手复看' : '核实接收',
        tangible ? [proof] : [],
        () => {
          accept(l, a);
          if (l.kind === 'GEAR' && !tangible) delete l.holder;
        }
      );
  }
  if (accepted(l) && l.followUp && !l.completedAt && l.owner === a.personId) {
    const gear = l.kind === 'GEAR';
    add(
      'RECHECK',
      '复看并核实',
      gear
        ? [check('place', '核实位置', locations.slice(0, -1)), proof]
        : [proof],
      (op, now) => {
        if (gear) {
          if (op.place === '柜内' && !a.canHold) fail('缺少保管资格');
          l.location = op.place;
          if (op.place === '柜内') l.holder = a.personId;
        }
        l.completedAt = now;
        l.resolution = op.proof;
      }
    );
  }
}

function bar(s, l, a, add) {
  if (l.delivery) return;
  if (l.returned) {
    if (
      !l.completedAt &&
      l.holder === a.personId &&
      a.canHold &&
      ((a.role === 'OUT' && l.status === 'DRAFT') ||
        (a.role === 'IN' && accepted(l)))
    ) {
      add(
        'REMAKE',
        '退回后原份补做',
        [why, input('disposal', '原杯处置')],
        (op) => {
          l.remakes++;
          l.stage = '待制';
          delete l.holder;
          delete l.returned;
          l.paused = !!(
            l.batch && s.lines.find((x) => x.id === l.batch)?.stopped
          );
          l.next = '原杯已退 · ' + op.disposal + ' · 沿用原份次制作';
        }
      );
      add(
        'CANCEL',
        '凭原单取消退杯',
        [proof, input('disposal', '原杯去向')],
        (op, now) => {
          l.cancelled = true;
          l.completedAt = now;
          l.next = '退杯已取消 · ' + op.disposal;
          delete l.holder;
          if (l.status === 'DRAFT') l.kind = 'NOTICE';
        }
      );
    }
    return;
  }
  const out = a.role === 'OUT' && l.status === 'DRAFT';
  const mine = a.role === 'IN' && accepted(l) && l.owner === a.personId;
  if (
    !(out || mine) ||
    !a.canHold ||
    (isUnmade(l) ? l.owner : l.holder) !== a.personId ||
    l.completedAt
  )
    return;
  if (l.kind === 'BATCH') {
    function stop() {
      l.stopped = true;
      l.ready = false;
      for (const p of s.lines.filter(
        (x) => x.batch === l.id && !x.completedAt
      )) {
        p.paused = true;
        p.next = '茶底 A 停用，核原单后再继续';
        p.version++;
      }
    }
    const batchFields = [
      input('batchNo', '批次号'),
      input('opened', '开封原标记，缺失填缺失'),
      input('qty', '实余毫升'),
      input('place', '保管位置'),
      proof
    ];
    function record(op) {
      l.batchNo = op.batchNo;
      l.opened = op.opened;
      l.ml = number(op.qty);
      l.location = op.place;
      l.checked = true;
      l.next =
        op.batchNo +
        ' · 开封 ' +
        op.opened +
        ' · 实余 ' +
        l.ml +
        ' ml · ' +
        op.place;
      stop();
      l.ready = l.ml > 0 && !/缺失|待核|不明|未知|无|未标/.test(op.opened);
    }
    if (out || l.stopped) add('BATCH', '核对在用批次', batchFields, record);
    if (l.stopped)
      add(
        'RESTOCK',
        '登记补料',
        [...batchFields, input('by', '补料人'), minutes],
        (op, now) => {
          record(op);
          l.next += ' · ' + op.by + ' 补料，待回查';
          l.dueAt = deadline(op, now);
        }
      );
    if (!l.stopped)
      add('STOP', '缺料或设备停用', [why, minutes], (op, now) => {
        stop();
        l.next += ' · ' + op.reason;
        l.dueAt = deadline(op, now);
      });
    if (l.stopped && l.ready)
      add(
        'REOPEN',
        '复核并恢复接单',
        [
          input('proof', '原标、设备及可制作核验依据'),
          input('approval', '恢复接单依据')
        ],
        () => {
          l.stopped = false;
          l.next += ' · 已复核恢复接单';
        }
      );
    return;
  }
  if (l.kind !== 'PORTION') return;
  const batch = s.lines.find((x) => x.id === l.batch);
  const blocked =
    l.batch && (!batch || batch.stopped || batch.holder !== a.personId);
  add('MOVE', '核实换位', [input('target', '新机号'), proof], (op) => {
    if (!/^[A-Z][0-9]{2,4}$/.test(op.target) || op.target === l.target)
      fail('请核实新机号，如 A16');
    l.target = op.target;
    l.next = '按原单核新机号 ' + op.target;
  });
  if (!l.paused)
    add('PAUSE', '暂停该份', [why, minutes], (op, now) => {
      l.paused = true;
      l.next = op.reason;
      l.dueAt = deadline(op, now);
    });
  if (l.paused) {
    add(
      'AMEND',
      '登记改单',
      [input('spec', '新规格与备注'), input('disposal', '原杯去向'), proof],
      (op) => {
        l.spec = op.spec;
        l.stage = '待制';
        delete l.holder;
        l.next = '已改单，待核实恢复制作 · ' + op.disposal;
      }
    );
    if (!blocked)
      add('RESUME', '核单恢复', [proof], () => {
        l.paused = false;
        l.next = '已核对原单，继续处理';
      });
  }
  add(
    'CANCEL',
    '确认取消该份',
    [input('proof', '原单取消凭据'), input('disposal', '原杯去向或未制作依据')],
    (op, now) => {
      l.cancelled = true;
      l.completedAt = now;
      l.next = '已取消 · ' + op.disposal + '，退款按原单另核';
      delete l.holder;
      if (out) l.kind = 'NOTICE';
    }
  );
  if (blocked || l.paused) return;
  if (['已做好', '已取待送'].includes(l.stage)) {
    if (l.stage === '已做好')
      add('PICKUP', '实取自送', [proof], () => {
        l.stage = '已取待送';
        l.next = '本人已取，须核最新机号送达';
      });
    add('REMAKE', '原份补做', [why, input('disposal', '原杯处置')], (op) => {
      l.remakes++;
      l.stage = '待制';
      delete l.holder;
      l.next = '沿用原份次补做 · ' + op.disposal;
    });
    add(
      'DELIVER',
      '核实送达',
      [
        input('target', '实际送达机号'),
        check(
          'method',
          '交付方式',
          l.stage === '已取待送' ? ['吧员自送'] : ['吧员自送', '顾客自取']
        ),
        input('proof', '交付凭据')
      ],
      (op, now) => {
        if (op.target !== l.target) fail('位置已变更，请核对最新机号');
        l.completedAt = now;
        delete l.holder;
        l.next = op.method + ' · ' + op.target + ' · 已交付';
        if (out) l.kind = 'NOTICE';
      }
    );
  } else
    add('MAKE', l.stage === '待制' ? '开始制作' : '确认做好', [proof], () => {
      l.holder = a.personId;
      l.stage = l.stage === '待制' ? '在制' : '已做好';
      l.next = l.stage === '在制' ? '按原单制作' : '核对位置，待取送';
    });
}
const required = (l) =>
  routine.includes(l.kind) || ['CASH', 'BAG', 'BATCH'].includes(l.kind);
export function enhanced(s) {
  return s.lines.some((x) => x.edition === 2);
}
export function customize(s, a, list) {
  if (!enhanced(s)) return list;
  const actions = list.filter((action) => {
    const l = s.lines.find((x) => x.id === action.lineId);
    if (
      ['SEND', 'CARRY'].includes(action.type) &&
      s.lines.some((x) => x.delivery === 'OFFER')
    )
      return false;
    if (action.type === 'ACCEPT' && required(l)) return false;
    if (
      action.type === 'COMPLETE' &&
      (l.gap || l.outage || l.followUp || l.kind === 'PORTION')
    )
      return false;
    if (action.type === 'SIGN')
      action.fields = [input('opinion', '独立现场意见，说明停机与未结跟进')];
    if (action.type === 'ACCEPT' && l.outage) action.label = '接手停机跟进';
    if (action.type === 'SEND') {
      if (
        s.lines.some(
          (x) =>
            (required(x) && !x.checked) ||
            (!a.canHold && (physical.includes(x.kind) || x.kind === 'BATCH'))
        )
      )
        return false;
      action.fields = [];
    }
    return true;
  });
  for (const l of s.lines) {
    function add(type, label, fields, callback) {
      actions.push({
        type,
        label,
        lineId: l.id,
        version: l.version,
        fields,
        run: (op, now) => {
          const keys = [
            'type',
            'version',
            'lineId',
            ...fields.map((f) => f.key)
          ];
          if (
            Object.keys(op).some((k) => !keys.includes(k)) ||
            fields.some(
              ({ key, options }) =>
                typeof op[key] !== 'string' ||
                !op[key].trim() ||
                op[key].length > 200 ||
                op[key] !== op[key].trim() ||
                (options && !options.includes(op[key]))
            )
          )
            fail('请逐项核实必填内容和选项');
          callback(op, now);
          l.version++;
          s.version++;
          return s;
        }
      });
    }
    if (a.role === 'OUT' && l.status === 'DISPUTED' && required(l)) {
      // Reuse the original field controls, changing only the returned line.
      // A correction never reopens a sibling already received.
      const draft = { ...l, status: 'DRAFT' };
      function revise(type, label, fields, apply) {
        if (
          !['COUNT', 'STOCK_OUT', 'DESK', 'INSPECT', 'LOCATE', 'ZONE'].includes(
            type
          )
        )
          return;
        add('REVISE_' + type, '更正并重发 · ' + label, fields, (op, now) => {
          apply(op, now);
          if (!draft.checked) fail('更正前须核清关系');
          if (type === 'COUNT') {
            draft.outgoingCents = draft.counts.OUT.cents;
            delete draft.counts.IN;
          }
          delete l.reason;
          delete l.holder;
          Object.assign(l, draft, { status: 'SENT' });
          delete l.reason;
        });
      }
      if (s.post === 'CASHIER') cashier(s, draft, a, revise);
      if (s.post === 'FLOOR') patrol(s, draft, a, revise);
      if (l.kind === 'BAG' && a.canHold && l.seal)
        add(
          'RESEAL',
          '核实封签并重发',
          [input('seal', '更正后封签'), proof],
          (op) => {
            l.seal = op.seal;
            l.status = 'SENT';
            delete l.reason;
            l.next = '核实封签 ' + l.seal;
          }
        );
    }
    routineAcceptance(l, a, add);
    if (a.role === 'SUPERVISOR') {
      if (needsAttention(l)) {
        add(
          'COORDINATE',
          '登记协调',
          [input('measure', '现场处置和下一步'), minutes],
          (op, now) => {
            l.coordination = {
              manager: a.personId,
              at: now,
              measure: op.measure,
              dueAt: deadline(op, now)
            };
          }
        );
      }
      if (l.coordination && !l.coordination.checkedAt)
        add('VERIFY', '记录管理复查', [proof], (op, now) => {
          Object.assign(l.coordination, {
            checkedAt: now,
            checkedBy: a.personId,
            proof: op.proof
          });
        });
    }
    if (s.post === 'CASHIER') {
      cashier(s, l, a, add);
      if (
        a.role !== 'IN' ||
        s.lines.find((row) => row.id === l.gap?.source)?.status === 'ACCEPTED'
      )
        gapActions(s, l, a, add);
    }
    if (s.post === 'FLOOR') patrol(s, l, a, add);
    if (s.post === 'BAR') bar(s, l, a, add);
  }
  return actions;
}

function stamp(n) {
  return new Date(n + 28800000).toISOString().slice(5, 16).replace('T', ' ');
}
export function needsAttention(l) {
  return (
    !l.completedAt &&
    (l.kind !== 'NOTICE' || l.delivery) &&
    (l.delivery ||
      !accepted(l) ||
      l.followUp ||
      ['ITEM', 'ACTION', 'PORTION', 'BAG'].includes(l.kind) ||
      l.stopped)
  );
}
export function project(s, a) {
  const summary = [];
  if (!enhanced(s)) return summary;
  const flow = {
    FLOOR: [
      'ZONE',
      'FAULT',
      'SWAP',
      'ACTION',
      'SEAT',
      'CLEAN',
      'GEAR',
      'LAST',
      'ITEM'
    ],
    CASHIER: ['DESK', 'CASH', 'STOCK', 'BAG', 'ACTION'],
    BAR: ['PORTION', 'BATCH']
  }[s.post];
  const rank = (l) =>
    flow.includes(l.kind) ? flow.indexOf(l.kind) : flow.length;
  s.lines.sort((a, b) => rank(a) - rank(b));
  const group = s.lines.filter((l) => required(l) && l.kind !== 'BAG');
  const sent = sheetStatus(s) !== 'PREPARING';
  const n = group.filter((l) => (sent ? accepted(l) : l.checked)).length;
  if (s.post === 'CASHIER')
    summary.push(
      '收银七项 · ' + (sent ? '已接 ' : '已核 ') + n + '/7，营业款独立交接'
    );
  if (s.post === 'FLOOR') {
    const seats = group.filter((l) => l.kind === 'SEAT');
    summary.push(
      '巡检与点交 · ' +
        (sent ? '已接 ' : '已核 ') +
        n +
        '/' +
        group.length +
        '　设备各列按正常 / 异常 / 未核 / 停机统计'
    );
    summary.push(
      hardware
        .map(
          (key, i) =>
            key +
            ' ' +
            [...result, '停机']
              .map(
                (v) =>
                  seats.filter((l) => (l.results?.[i] ?? '未核') === v).length
              )
              .join('/')
        )
        .join('　')
    );
  }
  if (s.post === 'BAR') {
    if (s.lines.some((x) => x.delivery === 'OFFER'))
      summary.push('已通知取餐，外场实取或撤回通知后可交班。');
    const pending = s.lines.filter(
      (l) => (l.kind === 'PORTION' || l.delivery) && !l.completedAt
    );
    summary.push(
      '027 剩余 ' +
        pending.filter((l) => l.id.startsWith('027-')).length +
        ' 份 · 031 剩余 ' +
        pending.filter((l) => l.batch).length +
        ' 份 · 暂停 ' +
        pending.filter((l) => l.paused).length +
        ' 份'
    );
  }
  for (const l of s.lines) {
    const rows = (l.display = []);
    gapDisplay(l, s, a);
    delete l.lastTake;
    if (l.coordination) {
      const c = l.coordination;
      rows.push(
        c.manager +
          ' 协调 · ' +
          c.measure +
          ' · ' +
          (c.checkedAt ? '已复查 ' + c.proof : '复查期限 ' + stamp(c.dueAt))
      );
    }
    if (needsAttention(l))
      rows.push('跟进 · ' + l.owner + '　期限 ' + stamp(l.dueAt));
    if (l.kind === 'CASH' && l.counts) {
      for (const side of ['OUT', 'IN']) {
        const c = l.counts[side];
        if (c && (a.role === side || accepted(l)))
          rows.push(
            (side === 'OUT' ? '交班' : '接班') +
              '实点 ' +
              yuan(c.cents) +
              ' · ' +
              c.ref
          );
      }
      delete l.counts;
    }
    if (l.kind === 'STOCK' && !accepted(l) && a.role !== 'OUT') delete l.ref;
    if (l.kind === 'STOCK' && l.checked) {
      if (!accepted(l) && a.role !== 'OUT') delete l.outQty;
      if (l.outQty != null)
        rows.push(
          '交出 ' +
            l.outQty +
            l.unit +
            (l.inQty == null ? '' : ' · 接收 ' + l.inQty + l.unit)
        );
      if (l.ref) rows.push(l.ref);
    } else if (l.kind === 'STOCK' && a.role !== 'OUT') delete l.outQty;
    if (l.results)
      rows.push(
        { SEAT: seatChecks, CLEAN: hygiene, LAST: last }[l.kind]
          .map((key, i) => key + ' ' + l.results[i])
          .join('　')
      );
    if (l.followUp && !l.completedAt) rows.push('待复看 · ' + l.owner);
    if (l.resolution)
      rows.push(
        '已复看 · ' + l.resolution + (l.location ? ' · ' + l.location : '')
      );
    if (l.delivery) {
      l.progress = {
        OFFER: '已通知待取',
        ONWAY: '外场配送中',
        HAND: '待点交',
        RETURN: '待收回'
      }[l.delivery];
      rows.push('保管 · ' + l.holder + ' · 配送记录见跨岗事项');
    }
    if (l.target)
      rows.push(
        l.target +
          ' · ' +
          (l.spec || '原单规格') +
          ' · ' +
          (l.cancelled
            ? '已取消'
            : l.completedAt
              ? '已送达'
              : (l.paused ? '暂停 · ' : '') + l.stage) +
          ' · 补做 ' +
          l.remakes +
          ' 次'
      );
    if (l.kind === 'BATCH')
      rows.push(
        l.stopped ? '停用 · 031 暂停，复核后方可恢复' : '可接单 · 逐份核实恢复'
      );
    if (l.outage && !l.completedAt)
      rows.push('停机跟进 · 接收或签字均不代表复机');
    if (l.managerOnly)
      l.progress = l.coordination.checkedAt ? '已复查' : '管理待复查';
    if (l.status === 'DRAFT' && required(l))
      l.progress = l.checked ? '已核待交' : '待核';
  }
  return summary;
}
