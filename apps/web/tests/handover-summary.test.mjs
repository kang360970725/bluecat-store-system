import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSummary } from '../src/acceptance/handover/audit-summary.ts';
test('督导按上海办理日统计，排除店长及财务，追踪按事项去重', () => {
  const t = Date.parse('2026-12-23T16:00:00Z');
  const event = (label, at = t, by = '区域督导') => ({ label, at, by });
  const rows = [
    {
      open: false,
      tracking: true,
      trail: [
        event('退回补证', t - 1),
        event('督导确认接管'),
        event('店长核准', t, '值班经理')
      ]
    },
    {
      open: true,
      tracking: true,
      trail: [
        event('第 2 轮 · 督导退回'),
        event('第 2 轮 · 督导核准'),
        event('财务终审通过', t, '验收财务')
      ]
    },
    { open: false, trail: [event('独立到场终核'), event('督导已归档')] }
  ];
  assert.deepEqual(auditSummary(rows, '2026-12-24'), {
    total: 5,
    accepted: 4,
    returned: 1,
    tracked: 2,
    waiting: 1,
    rate: '80.0%'
  });
  assert.equal(auditSummary(rows, '2026-12-23').rate, '0.0%');
  assert.equal(auditSummary([]).rate, '—');
});

import {
  regionalReport,
  regionalCsv
} from '../src/acceptance/handover/audit-summary.ts';
test('跨店报表在上海日界截取督导决定，追踪按现状，明细转义表格公式', () => {
  const at = Date.parse('2026-12-23T16:00:00Z');
  const event = (label, offset = 0) => ({
    by: '区域督导',
    label,
    at: at + offset
  });
  const s = {
    name: '虚构对照店',
    now: at + 12,
    entries: [
      {
        title: ' =1,"a"',
        kind: '证据归档',
        open: false,
        tracking: true,
        trail: [event('督导退回销毁', -1), event('督导核准销毁')],
        follow: [{ ...event('跟进'), due: at + 8 }]
      }
    ]
  };
  const day = '2026-12-24';
  const r = regionalReport(s, day, day);
  assert.equal(r.accepted, 1);
  assert.equal(r.returned, 0);
  assert.equal(r.late, 1);
  assert.equal(r.waiting, 1);
  assert.equal(regionalReport(s, '', '2026-12-23').returned, 1);
  assert.equal(regionalReport(s, '', '', '管理接管').rows.length, 0);
  const csv = regionalCsv([r], day, day, '');
  assert.ok(csv.includes(`"' =1,""a"""`));
  assert.ok(csv.includes('100.0%'));
});
