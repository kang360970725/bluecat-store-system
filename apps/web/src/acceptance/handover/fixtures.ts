import {
  recordHandover,
  type HandoverActor,
  type HandoverLine,
  type HandoverPost,
  type HandoverRecord,
  type HandoverSheet
} from '@bluecat/shared';

export const rounds = [
  {
    value: 'stable',
    label: '常规换班 · 白班交夜班',
    out: '白班',
    incoming: '夜班',
    date: '2026-12-23',
    time: '21:00'
  },
  {
    value: 'night',
    label: '跨年兼岗 · 夜班交早班',
    out: '跨年夜班',
    incoming: '早班',
    date: '2027-01-01',
    time: '08:30'
  }
];
export type SampleRound = (typeof rounds)[number];
export const labels = { FLOOR: '外场', CASHIER: '收银', BAR: '吧员' };
export const posts = Object.keys(labels) as HandoverPost[];

export function actorFor(
  sheet: HandoverSheet,
  role: HandoverActor['role']
): HandoverActor {
  return {
    storeId: sheet.storeId,
    post: sheet.post,
    role,
    onDuty: true,
    personId:
      role === 'OUT'
        ? sheet.outgoing
        : role === 'IN'
          ? sheet.incoming
          : '值班经理',
    canHold: role !== 'SUPERVISOR',
    canSign: role === 'SUPERVISOR'
  };
}

export const startTime = (round: SampleRound) =>
  Date.parse(round.date + 'T' + round.time + ':00+08:00');
export function samples(round: SampleRound) {
  const night = round.value === 'night';
  function create(post: HandoverPost): HandoverRecord {
    const outgoing =
      night && post !== 'FLOOR' ? '夜班兼岗员' : round.out + labels[post];
    const sheet: HandoverSheet = {
      id: round.value + '-' + post,
      storeId: 'fictional-store',
      post,
      outgoing,
      incoming: round.incoming + labels[post],
      requiresSignature: post === 'FLOOR',
      sourceComplete: true,
      version: 1,
      lines: []
    };
    function add(
      kind: HandoverLine['kind'],
      id: string,
      title: string,
      next: string,
      minutes: number,
      requiredBeforeSign = false
    ) {
      sheet.lines.push({
        id,
        title,
        next,
        kind,
        version: 1,
        status: 'DRAFT',
        requiredBeforeSign,
        owner: outgoing,
        holder: ['ITEM', 'CASH', 'PORTION'].includes(kind)
          ? outgoing
          : undefined,
        dueAt: startTime(round) + minutes * 60_000
      });
    }
    if (post === 'FLOOR') {
      add(
        'SWAP',
        'A08',
        'A08 机位 · 显卡故障',
        '已换备用显卡。核实复机结果，登记换下的旧件标签，演练标签为 M08',
        60
      );
      add(
        'ACTION',
        'A12',
        'A12 机位 · 待复看',
        '顾客离座后复查耳机和桌面，登记结果',
        20,
        true
      );
    } else if (post === 'CASHIER') {
      add(
        'CASH',
        'C01',
        '前台 01 · 备用金',
        '双方独立实点。接收只代表实物保管，差额另核',
        15
      );
      add(
        'ACTION',
        '052',
        '退款 052 · 等待到账核实',
        '已答复顾客，向有权经办人核实原退款凭据',
        30
      );
    } else if (night) {
      add(
        'EMPTY',
        'EMPTY',
        '已核原单，无待交事项',
        '样例已核完工位、批次与原挂单。双方各确认一次',
        10
      );
    } else {
      add(
        'PORTION',
        '027-2',
        '订单 027 · 第 2 杯 / 共 2 杯',
        '第 1 杯已送达。第 2 杯已做好，接班人实取后送至 B06',
        5
      );
      add(
        'ACTION',
        '031',
        '订单 031 · 原料待核',
        '暂停制作，核对在用批次标签后再决定是否恢复',
        15
      );
    }
    const record = { sheet, receipts: [] };
    if (post !== 'FLOOR' || !night) return record;
    const outgoingActor = actorFor(sheet, 'OUT');
    const restored = recordHandover(
      record,
      outgoingActor,
      'PRE-01',
      {
        type: 'RESTORE',
        lineId: 'A08',
        version: 1,
        proof: '更换显卡后开机正常',
        tag: 'M08'
      },
      startTime(round) - 180_000
    );
    return recordHandover(
      restored,
      outgoingActor,
      'PRE-02',
      { type: 'SEND', version: restored.sheet.version },
      startTime(round) - 120_000
    );
  }
  return {
    FLOOR: create('FLOOR'),
    CASHIER: create('CASHIER'),
    BAR: create('BAR')
  };
}
