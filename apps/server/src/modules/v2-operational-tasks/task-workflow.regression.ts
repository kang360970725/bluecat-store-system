import { Prisma, type V2OperationalTaskSchedule } from '@prisma/client';
import { dispatchKey, dispatchPage } from './dispatch-page';
import { groupSchedules } from './schedule-group';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
import sharp from 'sharp';
import {
  encodeTaskEvidence,
  maxEncodedEvidenceFileSize,
  maxEncodedEvidenceTotalSize,
  maxEvidenceFiles
} from './task-evidence';
import {
  checklistItems,
  normalizeChecklist,
  V2OperationalTasksService
} from './v2-operational-tasks.service';
import { TaskEvidenceObjectStorage } from './task-evidence-storage';
import type { PrismaService } from '../../database/prisma.service';
import { V2AttendanceService } from '../v2-attendance/v2-attendance.service';
import type { AuthService } from '../auth/auth.service';
import { V2OperationalTasksController } from './v2-operational-tasks.controller';

async function checkPublishing(reference: Buffer) {
  const ordinaryAccount = {
    status: 'ACTIVE',
    usesAccountRoles: true,
    employeeId: null,
    roles: [],
    storeScopes: []
  };
  const taskWrites: unknown[] = [];
  const notificationWrites: unknown[] = [];
  const templateWrites: V2OperationalTaskSchedule[] = [];
  const employees = Array.from({ length: 14 }, (_, i) => ({
    store: { id: 'store-' + (i + 1), name: i + 1 + '店' },
    position: { id: 'cashier', name: '收银' },
    operationalTaskGroups: []
  }));
  const db = {
    $transaction: (action: (tx: unknown) => unknown) => action(db),
    v2Account: {
      findFirst: async () => ordinaryAccount,
      findMany: async () => [{ id: 'receiver' }]
    },
    v2Employment: {
      findMany: async () => employees
    },
    v2OrganizationEmployment: { findMany: async () => [] },
    v2OperationalTask: {
      findMany: async () => [],
      createMany: async ({ data }: { data: unknown[] }) =>
        taskWrites.push(...data),
      create: async ({ data }: { data: object }) => {
        const task = { ...data, id: 'scheduled-task' };
        taskWrites.push(task);
        return task;
      }
    },
    v2OperationalTaskNotification: {
      createMany: async ({ data }: { data: unknown[] }) =>
        notificationWrites.push(...data)
    },
    v2OperationalTaskSchedule: {
      findMany: async () =>
        templateWrites
          .filter((t) => !t.archivedAt)
          .map((t) => ({ ...t, store: { name: t.storeId } })),
      findFirst: async ({
        where
      }: {
        where: Partial<V2OperationalTaskSchedule>;
      }) =>
        templateWrites.find((t) =>
          where.id
            ? t.id === where.id
            : t.storeId === where.storeId && t.targetKey === where.targetKey
        ),
      createMany: async ({ data }: { data: V2OperationalTaskSchedule[] }) =>
        templateWrites.push(
          ...data.map((entry) => ({
            ...entry,
            enabled: true,
            updatedAt: new Date('2026-12-14T04:00:00Z')
          }))
        ),
      create: async ({ data }: { data: V2OperationalTaskSchedule }) =>
        templateWrites.push({
          ...data,
          referenceImages: Object.is(data.referenceImages, Prisma.DbNull)
            ? null
            : data.referenceImages,
          id: 'new-' + data.storeId,
          updatedAt: new Date()
        }),
      update: async ({
        where,
        data
      }: {
        where: { id: string };
        data: object;
      }) =>
        Object.assign(
          templateWrites.find((r) => r.id === where.id)!,
          data,
          'referenceImages' in data &&
            Object.is(data.referenceImages, Prisma.DbNull)
            ? { referenceImages: null }
            : {}
        ),
      updateMany: async ({
        where,
        data
      }: {
        where: { id: string | { in: string[] } };
        data: object;
      }) => {
        const rows = templateWrites.filter((t) =>
          typeof where.id === 'string'
            ? where.id === t.id
            : where.id.in.includes(t.id)
        );
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      }
    }
  };

  const config = new ConfigService();
  const storage = new TaskEvidenceObjectStorage(config);
  storage.put = async () => ({
    objectKey: 'references/photo.jpg', checksumSha256: 'image-checksum', etag: null
  });
  const service = new V2OperationalTasksService(
    db as unknown as PrismaService, config, storage,
    {} as V2AttendanceService
  );
  const targets = await service.dispatchTargets('ordinary-account');
  assert.equal(targets[0]?.targetKey, 'store:cashier');
  const input = {
    title: '卫生自查',
    description: '检查吧台',
    category: '门店自查',
    targets: [{ storeId: 'store-1', targetKey: 'store:cashier' }]
  };
  const future = new Date(Date.now() + 3_600_000).toISOString();
  assert.deepEqual(await service.dispatch('ordinary-account', {
    ...input, batchId: 'single', dueAt: future
  }), { count: 1 });
  await assert.rejects(service.dispatch('ordinary-account', {
    ...input, batchId: 'rectification', sourceTaskId: 'original', dueAt: future
  }), /缺少运营任务权限/);
  await assert.rejects(service.dispatch('ordinary-account', {
    ...input, batchId:'invalid',sourceTaskId:'source',dueAt:future,
    checklist:[{id:'inspect',mode:'CONFIRM',label:'整改'}]
  }), /整改清单至少需要一个拍照项/);
  assert.deepEqual(await service.createSchedule('ordinary-account', {
    ...input, requestId: 'recurring', cadence: 'DAILY', firstRunAt: future, dueHours: 2
  }), { count: 1 });
  Object.assign(templateWrites[0] as object, { nextRunAt: new Date(Date.now() - 1000) });
  await (service as unknown as { runSchedule(id: string): Promise<void> }).runSchedule('recurring:0');
  assert.equal(taskWrites.length, 2);
  assert.deepEqual(notificationWrites, taskWrites.map((task) => ({
    taskId: (task as { id: string }).id, recipientId: 'receiver', kind: 'ASSIGNED'
  })));
  assert.deepEqual(taskWrites.map((task) => (task as { category: string }).category),
    ['门店自查', '门店自查']);

  const savedTask = structuredClone(taskWrites[1]);
  const edit = { ...input, title: '新版巡店要求', updatedAt: '2026-12-14T04:00:00Z', cadence: 'DAILY' as const, dueHours: 3 };
  await assert.rejects(service.updateSchedule('ordinary-account', 'recurring:0', {
    ...edit, updatedAt: '2026-12-13T04:00:00Z'
  }), /已更新/);
  await assert.rejects(service.updateSchedule('ordinary-account', 'recurring:0', {
    ...edit, cadence: 'WEEKLY'
  }), /下次派发时间/);
  const edited = await service.updateSchedule('ordinary-account', 'recurring:0', {
    ...edit, firstRunAt: future
  });
  assert.equal(edited.nextRunAt.toISOString(), future);
  assert.equal((templateWrites[0] as { title: string }).title, edit.title);
  assert.deepEqual(taskWrites[1], savedTask);
  assert.equal(taskWrites.length, 2);

  const read = async () => (await service.schedules('ordinary-account'))[0];
  const multi = employees.map((e) => ({
    storeId: e.store.id,
    targetKey: 'store:cashier'
  }));
  const save = async (targets: typeof multi) => {
    const row = await read();
    return service.updateSchedule('ordinary-account', row.id, {
      ...edit,
      targets,
      updatedAt: row.updatedAt.toISOString(),
      version: row.version
    });
  };
  await save(multi.slice(0, 13));
  const grouped = await read();
  assert.equal(grouped.storeCount, 13);
  assert.equal((await service.schedules('ordinary-account')).length, 1);
  await save(multi.slice(1));
  assert.equal(templateWrites.length, 14);
  assert.ok(templateWrites[0].archivedAt);
  await assert.rejects(
    service.setScheduleEnabled(
      'ordinary-account',
      (await read()).id,
      false,
      false,
      grouped.version
    ),
    /已更新/
  );
  await save(multi.slice(0, 13));
  assert.equal(templateWrites.length, 14);
  assert.equal(templateWrites[0].archivedAt, null);
  assert.deepEqual(taskWrites[1], savedTask);
  const changeState = async (enabled: boolean, archive = false) => {
    const row = await read();
    await service.setScheduleEnabled(
      'ordinary-account',
      row.id,
      enabled,
      archive,
      row.version
    );
  };
  await changeState(false);
  assert.ok((await read()).targets.every((t) => !t.enabled));
  await changeState(true);
  assert.ok((await read()).targets.every((t) => t.enabled));
  const sample = { ...templateWrites[0], store: { name: '一店' } };
  assert.equal(
    groupSchedules(
      Array.from({ length: 101 }, (_, i) => ({ ...sample, batchId: String(i) }))
    ).length,
    101
  );
  assert.equal(
    groupSchedules([sample, { ...sample, title: '独立修改' }]).length,
    2
  );
  await changeState(false, true);
  assert.equal(await read(), undefined);
  assert.deepEqual(taskWrites[1], savedTask);

  const [, dto] = Reflect.getMetadata(
    'design:paramtypes', V2OperationalTasksController.prototype, 'dispatchWithReferences'
  ) as Array<new () => object>;
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const payload = { ...input, batchId: '127c8c63-6df7-4fe2-8717-c1a0c07e3749', dueAt: future };
  const result = await pipe.transform(
    { payload: JSON.stringify(payload) }, { type: 'body', metatype: dto }
  );
  assert.equal(result.payload.title, input.title);
  await assert.rejects(pipe.transform(
    { payload: JSON.stringify({ ...payload, targets: [] }) }, { type: 'body', metatype: dto }
  ));
  assert.deepEqual(await service.dispatchWithReferences('ordinary-account', payload, [reference]),
    { count: 1 });
  const { id: attachedTaskId, ...attachedTask } = taskWrites.at(-1) as { id: string };
  assert.ok(attachedTaskId);
  assert.deepEqual(attachedTask, {
    storeId: 'store-1', targetKey: 'store:cashier', targetName: '收银',
    sourceTaskId: null, sourceIssue: undefined, title: input.title, category: input.category,
    referenceImages: [{ objectKey: 'references/photo.jpg', checksumSha256: 'image-checksum' }],
    referenceImageCount: 1, wechatPending: false, description: input.description,
    checklist: [], reviewMode: 'REQUIRED', ccRecipients: [], dueAt: new Date(future),
    batchId: payload.batchId, createdBy: 'ordinary-account'
  });
}

async function checkWechatMessage() {
  const settings = {
    jwt: { secret: 'synthetic-test-encryption-key' },
    ATTENDANCE_WECHAT_APP_ID: 'wx-synthetic',
    ATTENDANCE_WECHAT_APP_SECRET: 'synthetic-app-secret',
    TASK_WECHAT_TEMPLATE_ID: 'synthetic-template',
    TASK_WECHAT_TITLE_FIELD: 'thing1',
    TASK_WECHAT_TIME_FIELD: 'time2',
    TASK_WECHAT_MINIPROGRAM_STATE: 'trial'
  };
  let openIdCipher = '';
  const db = {
    v2AttendanceSettings: { findUnique: async () => null },
    v2AttendanceWechatBinding: {
      updateMany: async ({ data }: { data: { taskOpenIdCipher: string } }) => {
        openIdCipher = data.taskOpenIdCipher;
        return { count: 1 };
      }
    }
  };
  const service = new V2AttendanceService(
    db as unknown as PrismaService, new ConfigService(settings), {} as AuthService
  );
  const originalFetch = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/jscode2session')) return Response.json({ openid: 'synthetic-open-id' });
    if (path.endsWith('/stable_token')) return Response.json({ access_token: 'test-token', expires_in: 7200 });
    assert.equal(path, '/cgi-bin/message/subscribe/send');
    calls.push(JSON.parse(String(options?.body)));
    return Response.json({ errcode: 0 });
  };
  try {
    const template = await service.taskWechatTemplate();
    assert.ok(template);
    await service.subscribeToTask('employee', 'synthetic-code', template.templateId);
    assert.ok(openIdCipher);
    assert.notEqual(openIdCipher, 'synthetic-open-id');
    const token = await service.taskWechatAccessToken(template.appid);
    await service.sendTaskWechatMessage(token, openIdCipher, template, {
      id: 'task-id', title: '门店自查', dueAt: new Date('2026-11-27T10:00:00Z')
    });
    assert.deepEqual(calls, [{
      touser: 'synthetic-open-id', template_id: 'synthetic-template',
      page: 'tasks/index/index?taskId=task-id', miniprogram_state: 'trial', lang: 'zh_CN',
      data: { thing1: { value: '门店自查' }, time2: { value: '2026-11-27 18:00' } }
    }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function checkEmployeeTestTaskScope() {
  const storeId = 'zhonghai';
  const store = { id: storeId, name: '中海国际店' };
  const target = { storeId, targetKey: 'group:managers' };
  const db = {
    $transaction: (action: (tx: unknown) => unknown) => action(db),
    v2Account: {
      findFirst: async ({ where }: { where: { mustChangePassword?: boolean } }) => {
        assert.equal(where.mustChangePassword, undefined);
        return { employeeId: 'employee', employee: { name: '员工' }, roles: [] };
      }
    },
    v2Employment: { findMany: async () => [] },
    v2OrganizationEmployment: {
      findMany: async ({ where }: { where: { costStoreId: string } }) => {
        assert.equal(where.costStoreId, storeId);
        return [{
          costStore: store, position: { id: 'manager', name: '店长' },
          operationalTaskGroups: [
            { group: { id: 'managers', name: '门店管理组', storeId } },
            { group: { id: 'old-group', name: '其他门店组', storeId: 'other' } }
          ]
        }];
      }
    },
    v2OperationalTask: {
      findMany: async () => [],
      findFirst: async ({ where }: { where: { id: string; storeId: string } }) => {
        assert.equal(where.storeId, storeId);
        return where.id === 'local-task' ? { ...target, id: where.id, status: 'PENDING' } : null;
      }
    },
    v2Store: { findUniqueOrThrow: async () => ({ name: '中海国际店' }) },
    v2OperationalTaskNotification: {
      count: async () => 0,
      findMany: async ({ where }: { where: { OR: { task: { OR: unknown[] } }[] } }) => {
        assert.equal(where.OR.length, 1);
        assert.deepEqual(where.OR[0].task.OR, [{ storeId, targetKey: 'org:manager' }, target]);
        return [];
      }
    }
  };
  const config = new ConfigService();
  const service = new V2OperationalTasksService(
    db as unknown as PrismaService, config,
    new TaskEvidenceObjectStorage(config), {} as V2AttendanceService
  );
  const list = await service.list('employee-account', { page: 1, assignedPage: 1 }, storeId);
  assert.equal(list.canManage, false);
  assert.equal(list.canReport, false);
  await service.inbox('employee-account', storeId);
  assert.equal((await service.assignedDetail('employee-account', 'local-task', storeId)).id, 'local-task');
  await assert.rejects(service.assignedDetail('employee-account', 'other-store-task', storeId), /无权处理/);
}

async function checkDispatchPaging() {
  const task = {
    id: '0',
    createdBy: 'u1',
    batchId: 'b1',
    schedule: null,
    scheduledFor: null,
    title: '交班巡检',
    category: null,
    reviewMode: 'REQUIRED' as const,
    checklist: null,
    description: '检查设备'
  };
  const run = { ...task, schedule: { createdBy: 'u1', batchId: 'template' }, scheduledFor: new Date(0) };
  assert.notEqual(dispatchKey(task), dispatchKey({ ...task, createdBy: 'u2' }));
  assert.equal(dispatchKey(run), dispatchKey({ ...run, batchId: 'other-target' }));
  assert.notEqual(dispatchKey(run), dispatchKey({ ...run, scheduledFor: new Date(86400000) }));
  const rows = [...Array.from({ length: 201 }, (_, i) => ({ ...task, id: String(i) })), run];
  assert.notEqual(dispatchKey(run), dispatchKey({ ...run, description: '不同的历史模板' }));
  const scope = { storeId: 's1' };
  const db = {
    v2OperationalTask: {
      findMany: async (query: Prisma.V2OperationalTaskFindManyArgs) => {
        assert.deepEqual(query.where, scope);
        const start = query.cursor ? Number(query.cursor.id) + Number(query.skip) : 0;
        return rows.slice(start, start + Number(query.take));
      }
    }
  } as unknown as Prisma.TransactionClient;
  const first = await dispatchPage(db, scope, 1, 1);
  assert.deepEqual([...first.batches.keys()], [dispatchKey(task)]);
  assert.equal(first.hasNext, true);
  const second = await dispatchPage(db, scope, 2, 1);
  assert.deepEqual([...second.batches.keys()], [dispatchKey(run)]);
  assert.equal(second.hasNext, false);
}
async function main() {
  await checkDispatchPaging();
  await checkWechatMessage();
  const legacy = normalizeChecklist(['门口整洁', '吧台无私人物品']);
  assert.deepEqual(legacy, [
    { id: '0', label: '门口整洁', mode: 'CONFIRM' },
    { id: '1', label: '吧台无私人物品', mode: 'CONFIRM' }
  ]);

  const structured = normalizeChecklist([
    { id: 'entrance', label: '门口整洁', mode: 'PHOTO_REQUIRED' },
    { id: 'counter', label: '吧台整洁', mode: 'CONFIRM' }
  ]);
  assert.equal(checklistItems(structured)[0]?.mode, 'PHOTO_REQUIRED');
  assert.throws(() =>
    normalizeChecklist([
      { id: 'a', label: '重复', mode: 'CONFIRM' },
      { id: 'b', label: '重复', mode: 'PHOTO_REQUIRED' }
    ])
  );
  assert.throws(() =>
    normalizeChecklist(
      Array.from({ length: 13 }, (_, index) => ({
        id: `photo_${index}`,
        label: `拍照项 ${index}`,
        mode: 'PHOTO_REQUIRED'
      }))
    )
  );

  const source = await sharp({
    create: {
      width: 2400,
      height: 1800,
      channels: 3,
      background: '#6f8fb8'
    }
  })
    .png()
    .toBuffer();
  await checkPublishing(source);
  await checkEmployeeTestTaskScope();
  const encoded = await encodeTaskEvidence(source);
  assert.ok(encoded.byteSize <= maxEncodedEvidenceFileSize);
  assert.ok(encoded.width <= 1440 && encoded.height <= 1440);
  const stamped = await encodeTaskEvidence(source, new Date('2026-12-14T06:23:45Z'));
  assert.notDeepEqual(stamped.image, encoded.image);
  assert.equal(stamped.width, encoded.width);
  assert.equal(stamped.height, encoded.height);
  assert.ok(stamped.byteSize <= maxEncodedEvidenceFileSize);
  assert.equal(maxEvidenceFiles, 12);
  assert.equal(maxEncodedEvidenceTotalSize, 9 * 1024 * 1024);

  let storedBody: Uint8Array<ArrayBufferLike> = new Uint8Array();
  const storage = new TaskEvidenceObjectStorage(new ConfigService());
  Object.assign(storage, {
    bucket: 'private-test',
    client: {
      send: async (command: {
        constructor: { name: string };
        input: { Body?: Uint8Array<ArrayBufferLike> };
      }) => {
        if (command.constructor.name === 'PutObjectCommand') {
          storedBody = command.input.Body ?? new Uint8Array();
          return { ETag: '"test-etag"' };
        }
        if (command.constructor.name === 'GetObjectCommand') {
          return { Body: { transformToByteArray: async () => storedBody } };
        }
        return {};
      }
    }
  });
  const uploaded = await storage.put(encoded.image);
  assert.match(uploaded.objectKey, /^task-evidence\/\d{4}\/\d{2}\/.+\.jpg$/);
  assert.equal(uploaded.etag, 'test-etag');
  assert.equal(uploaded.checksumSha256.length, 64);
  assert.deepEqual(
    await storage.get(uploaded.objectKey, uploaded.checksumSha256),
    Buffer.from(encoded.image)
  );
  await assert.rejects(() => storage.get(uploaded.objectKey, '0'.repeat(64)));
  await storage.delete(uploaded.objectKey);
  console.log('Operational task workflow regression checks passed');
}

void main();
