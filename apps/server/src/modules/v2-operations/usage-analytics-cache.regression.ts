import './seat-insights.regression';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { CurrentUser } from '@bluecat/shared';
import type { PrismaService } from '../../database/prisma.service';
import { V2UsageAnalyticsService } from './v2-usage-analytics.service';

async function run() {
  let activeStore = true;
  const prisma = {
    v2Store: {
      findMany: async ({
        where
      }: {
        where: {
          id: { in: string[] };
          deletedAt: null;
          status: { not?: string };
        };
      }) => {
        assert.deepEqual(where.id.in, ['store']);
        assert.equal(where.deletedAt, null);
        if (where.status.not) assert.equal(where.status.not, 'CLOSED');
        return [
          {
            id: 'store',
            name: '测试门店',
            code: 'TEST',
            shortName: null,
            dataSource: { sourceSystem: 'X_MANAGER', externalStoreId: 'test' }
          }
        ];
      },
      findFirst: async () =>
        activeStore
          ? {
              id: 'store',
              code: 'TEST',
              name: '测试门店',
              shortName: null,
              dataSource: { sourceSystem: 'X_MANAGER', externalStoreId: 'test' }
            }
          : null
    }
  } as unknown as PrismaService;
  const config = {
    get: (key: string) =>
      key === 'app.bluecatBridgeBaseUrl'
        ? 'http://bridge.test/bridge/bluecat'
        : 'fixture'
  } as ConfigService;
  const user = {
    roles: [],
    accessibleStoreIds: ['store']
  } as unknown as CurrentUser;
  const service = new V2UsageAnalyticsService(prisma, config);
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  let bridgeCalls = 0;
  let now = realNow();
  let failNext = false;
  Date.now = () => now;
  globalThis.fetch = async (input) => {
    bridgeCalls++;
    if (failNext) {
      failNext = false;
      return new Response(null, { status: 503 });
    }
    const query = new URL(String(input)).searchParams;
    if (query.get('start') === '2026-11-12') {
      assert.equal(query.has('summaryOnly'), false);
      return Response.json({
        contractVersion: '1.0',
        coverageDays: ['2026-11-12', '2026-11-13'],
        traffic: {
          sessionStarts: 4,
          uniqueVisitors: 6,
          identifiedSessionStarts: 3
        },
        dailyTraffic: [
          { date: '2026-11-12', sessionStarts: 4, uniqueVisitors: 2 }
        ]
      });
    }
    return Response.json({ contractVersion: '1.0' });
  };
  const read = (end = '2026-11-10') =>
    service.read('store', '2026-11-01', end, user);
  try {
    await Promise.all([read(), read()]);
    now += 30 * 60 * 1000 - 1;
    await read();
    assert.equal(
      bridgeCalls,
      1,
      'concurrent and repeated reads reuse the result'
    );

    await assert.rejects(
      service.read('store', '2026-11-01', '2026-11-10', {
        ...user,
        accessibleStoreIds: []
      }),
      /无权/
    );
    activeStore = false;
    await assert.rejects(read(), /已闭店/);
    activeStore = true;
    assert.equal(
      bridgeCalls,
      1,
      'cache hits still check store access and state'
    );

    now++;
    await read();
    assert.equal(bridgeCalls, 2, 'results expire after 30 minutes');
    failNext = true;
    await assert.rejects(read('2026-11-11'), /HTTP 503/);
    await read('2026-11-11');
    assert.equal(
      bridgeCalls,
      4,
      'date ranges are isolated and failures can retry'
    );
    assert.deepEqual(
      await service.dailyTraffic('test', '2026-11-12'),
      {
        sessionStarts: 4,
        uniqueVisitors: 2,
        hasUnidentifiedVisitors: true
      },
      'daily reports count visitors from the same set of starts'
    );
    const dining = () =>
      service.dining('store', '2026-11-01', '2026-11-02', user);
    await assert.rejects(
      service.dining('store', '2026-11-01', '2026-11-02', {
        ...user,
        accessibleStoreIds: []
      }),
      /无权/
    );
    await assert.rejects(
      service.dining('store', '2026-11-01', '2026-12-02', user),
      /31 天/
    );
    activeStore = false;
    await assert.rejects(dining(), /已闭店/);
    activeStore = true;
    const snapshot = {
      contractVersion: '1.0',
      externalStoreId: 'TEST',
      start: '2026-11-01',
      end: '2026-11-02',
      rows: [
        {
          ruleVersion: 'dining-session-v1',
          expectedDays: 2,
          salesDays: 2,
          sessionDays: 2,
          memberCount: 1,
          repeatMembers: 0,
          bothMembers: 0,
          diningLines: 2,
          outcomes: { matched: 1, noSession: 1 },
          timeBuckets: [1, 0, 0, 0, 0, 0],
          categories: [
            { category: 'food', lines: 1, members: 1 },
            { category: 'drink', lines: 0, members: 0 }
          ],
          topProducts: [{ name: '三明治', lines: 1, privateField: 'omit' }],
          topAreas: [],
          privateField: 'omit'
        }
      ]
    };
    globalThis.fetch = async () => Response.json(snapshot);
    const result = await dining();
    assert.equal(result.outcomes.matched, 1);
    assert.equal(JSON.stringify(result).includes('privateField'), false);
    snapshot.externalStoreId = 'OTHER';
    await assert.rejects(dining(), /范围/);
    snapshot.externalStoreId = 'TEST';
    snapshot.rows[0].diningLines = 99;
    await assert.rejects(dining(), /范围/);
    const at = '2026-10-27T20:00';
    const replay = () => service.guestReplay('store', at, user);
    await assert.rejects(
      service.guestReplay('store', at, { ...user, accessibleStoreIds: [] }),
      /无权/
    );
    await assert.rejects(
      service.guestReplay('store', '2999-12-31T20:00', user),
      /回放时间/
    );
    activeStore = false;
    await assert.rejects(replay(), /闭店/);
    activeStore = true;
    const body = {
      contractVersion: '1.0',
      mode: 'replay',
      ruleVersion: 'guest-replay-v1',
      externalStoreId: 'TEST',
      at,
      historyDays: 30,
      salesDays: 29,
      rows: [
        {
          seat: '001',
          area: '大厅',
          elapsed: 12,
          privateField: 'omit',
          profile: {
            days: 1,
            sessions: 1,
            minutes: 180,
            lastDate: '2026-10-26',
            seats: ['002'],
            bands: [1, 0, 0, 0, 0, 0],
            food: 1,
            drink: 0,
            products: [{ name: '测试', lines: 1 }],
            privateField: 'omit'
          }
        }
      ]
    };
    globalThis.fetch = async () => Response.json(body);
    const guest = await replay();
    assert.equal(guest.rows[0].profile?.minutes, 180);
    assert.equal(JSON.stringify(guest).includes('privateField'), false);
    body.mode = 'live';
    await assert.rejects(replay(), /范围/);
    body.mode = 'replay';
    body.externalStoreId = 'OTHER';
    await assert.rejects(replay(), /范围/);
    await assert.rejects(
      service.seats('store', '2026-11-01', '2026-11-07', {
        ...user,
        accessibleStoreIds: []
      }),
      /无权/
    );
    activeStore = false;
    await assert.rejects(
      service.seats('store', '2026-11-01', '2026-11-07', user),
      /闭店/
    );
    activeStore = true;
    let seatCalls = 0;
    globalThis.fetch = async (input) => {
      const meta = {
        contractVersion: '1.0',
        externalStoreId: 'TEST',
        start: '2026-11-01',
        end: '2026-11-07'
      };
      if (String(input).includes('seat-insights')) {
        seatCalls++;
        return Response.json({
          ...meta,
          ruleVersion: 'seat-v1',
          rows: [],
          sessionDays: 0,
          salesDays: 0,
          matchedLines: 0,
          diningLines: 0
        });
      }
      return Response.json({ ...meta, machines: [], coverageDays: [] });
    };
    const seats = () =>
      service.seats('store', '2026-11-01', '2026-11-07', user);
    await Promise.all([seats(), seats()]);
    await seats();
    assert.equal(seatCalls, 1);
    await assert.rejects(
      service.seats('store', '2026-11-01', '2026-11-07', {
        ...user,
        accessibleStoreIds: []
      }),
      /无权/
    );
    const day = '2026-10-01';
    let calls = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      const meta = {
        contractVersion: '1.0',
        externalStoreId: 'TEST',
        start: day,
        end: day
      };
      if (url.pathname.endsWith('/usage-window')) {
        calls++;
        return Response.json({
          ...meta,
          ruleVersion: 'usage-window-v1',
          begin: 1260,
          finish: 540,
          visitors: 1,
          daily: [
            { day, covered: true, starts: 1, peak: 1, occupiedSeconds: 3600 }
          ],
          rows: [
            {
              machine: 'A',
              starts: 1,
              occupiedSeconds: 3600,
              privateField: 'omit'
            }
          ]
        });
      }
      return Response.json({
        ...meta,
        coverageDays: [day],
        machines: ['A', 'B'].map((machineNumber) => ({
          machineNumber,
          areaName: '大厅'
        }))
      });
    };
    const night = (begin = '21:00', actor = user) =>
      service.usageWindow('store', day, day, begin, '09:00', actor);
    const [report] = await Promise.all([night(), night()]);
    await night();
    assert.equal(calls, 1);
    assert.equal(report.machines[1].occupiedSeconds, 0);
    assert.equal(JSON.stringify(report).includes('privateField'), false);
    await assert.rejects(night('20:30'), /不匹配/);
    await assert.rejects(night('09:00'), /相同/);
    await assert.rejects(night('24:00'), /有效/);
    await assert.rejects(
      night('21:00', { ...user, accessibleStoreIds: [] }),
      /无权/
    );
    activeStore = false;
    await assert.rejects(night(), /闭店/);
    assert.equal(calls, 2);
    activeStore = true;
    assert.equal((await service.storeOptions(user)).length, 1);
    let fullReads = 0;
    globalThis.fetch = async (input) => {
      fullReads++;
      assert.equal(
        new URL(String(input)).searchParams.has('summaryOnly'),
        false
      );
      return Response.json({
        contractVersion: '1.0',
        hourly: [],
        dailyTraffic: [],
        weekdayHourly: [],
        areas: [],
        machines: [{ machineNumber: 'A' }],
        expectedDays: 1,
        coverageDays: [],
        traffic: { sessionStarts: 0 },
        capacity: { machineCount: 1 },
        customerSegments: {},
        quality: { warnings: [] }
      });
    };
    for (const date of ['2026-10-02', '2026-10-03']) {
      const rank = () => service.ranking(date, date, user);
      const detail = () => service.read('store', date, date, user);
      if (date === '2026-10-02') await rank();
      else await Promise.all([detail(), rank()]);
      assert.equal((await detail()).machines[0].machineNumber, 'A');
      assert.equal((await rank()).availableStoreCount, 1);
    }
    assert.equal(
      fullReads,
      2,
      'one full Bridge request per period across rankings and detail'
    );
    globalThis.fetch = async () => Response.json({
      contractVersion: '1.0',
      hourly: [{ hour: 18, averageConcurrent: 1 }],
      weekdayHourly: [],
      areas: [{ usageHours: 8 }],
      totals: { usageHours: 8 },
      dailyTraffic: [{ usageHours: 8 }],
      expectedDays: 1,
      coverageDays: ['2026-11-22'],
      capacity: { machineCount: 1, seatRate: 33.33 },
      traffic: { sessionStarts: 2, peakConcurrent: 1 },
      customerSegments: {},
      quality: {
        warnings: ['surf_capacity_review_required'],
        pricingEligible: false,
        overCapacity: [{ date: '2026-11-22', machineNumber: '01', recordedSeconds: 90000 }]
      }
    });
    const reviewed = await service.ranking('2026-11-22', '2026-11-22', user);
    const flagged = reviewed.items[0];
    assert.ok(flagged.available);
    assert.equal(flagged.requiresReview, true);
    assert.deepEqual(flagged.suggestions, []);
    assert.equal(reviewed.benchmarks.seatRate, 0);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
  }
  console.log('Usage analytics cache regression checks passed');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
