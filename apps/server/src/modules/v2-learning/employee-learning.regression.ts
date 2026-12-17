import 'reflect-metadata';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { prepareMedia } from './learning-media.service';
import { Test } from '@nestjs/testing';
import {
  ExecutionContext,
  UnauthorizedException,
  ValidationPipe
} from '@nestjs/common';
import { LearningBankModule } from './learning-bank.module';
import { DatabaseModule } from '../../database/database.module';
import { PrismaService } from '../../database/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { V2LearningDailyAttempt } from '@prisma/client';

async function main() {
  const image = await sharp({
    create: { width: 2000, height: 100, channels: 3, background: '#ffffff' }
  })
    .png()
    .toBuffer();
  const prepared = await prepareMedia({ mimetype: 'image/png', buffer: image });
  const info = await sharp(prepared.bytes).metadata();
  assert.equal(info.width, 1800);
  assert.equal(info.format, 'jpeg');
  await assert.rejects(prepareMedia({ mimetype: 'video/mp4', buffer: image }));
  await assert.rejects(
    prepareMedia({ mimetype: 'image/jpeg', buffer: Buffer.from('bad') })
  );
  const question = {
    code: 'one',
    stem: '题干',
    correctIndex: 1,
    options: ['甲', '乙', '丙', '丁'],
    materialCode: 'm',
    sourceSection: '1',
    explanation: '解析'
  };
  let attempt: V2LearningDailyAttempt | undefined;
  const db = {
    v2LearningCategory: {
      findMany: ({ where }: { where: unknown }) => {
        assert.deepEqual(where, {
          materials: { some: { status: 'PUBLISHED' } }
        });
        return [];
      }
    },
    v2LearningMedia: {
      findFirst: ({ where }: { where: unknown }) => {
        assert.deepEqual(where, {
          id: 'asset',
          material: { status: 'PUBLISHED' }
        });
        return null;
      }
    },
    v2LearningMaterial: { findFirst: () => null },
    v2LearningSettings: {
      findUniqueOrThrow: () => ({ dailyQuestionCount: 5 })
    },
    v2LearningQuestion: {
      findMany: ({ where }: { where: unknown }) => {
        assert.deepEqual(where, {
          status: 'PUBLISHED',
          material: { status: 'PUBLISHED' }
        });
        return [question];
      }
    },
    v2LearningDailyAttempt: {
      findUnique: () => attempt,
      createMany: ({ data }: { data: V2LearningDailyAttempt }) => {
        attempt = {
          ...data,
          id: 'attempt',
          answers: null,
          submittedAt: null,
          correctCount: null
        };
      },
      findUniqueOrThrow: () => attempt,
      findFirst: ({ where }: { where: { employeeId: string } }) =>
        where.employeeId === attempt?.employeeId ? attempt : null,
      updateMany: ({ data }: { data: Partial<V2LearningDailyAttempt> }) =>
        Object.assign(attempt!, data),
      aggregate: () => ({
        _count: 1,
        _sum: { questionCount: 1, correctCount: 1 }
      })
    }
  };
  const module = await Test.createTestingModule({
    imports: [DatabaseModule, LearningBankModule]
  })
    .overrideProvider(PrismaService)
    .useValue(db)
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest();
        const employeeId = req.headers['x-fixture'];
        if (!employeeId) throw new UnauthorizedException();
        req.user = {
          roles: [],
          employeeId,
          employeeTestSession: employeeId === 'test'
        };
        return true;
      }
    })
    .compile();
  const app = module.createNestApplication({ logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  try {
    const base = (await app.getUrl()) + '/v2/employee-learning/';
    async function call(
      path: string,
      status: number,
      body?: object,
      actor = 'employee'
    ) {
      const response = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-fixture': actor, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      assert.equal(response.status, status, path);
      return response.json();
    }
    await call('overview', 401, undefined, '');
    await call('overview', 403, undefined, 'test');
    assert.deepEqual(await call('materials', 200), []);
    await call('materials/m', 404);
    await call('media/asset', 403, undefined, 'test');
    await call('media/asset', 404);
    await call('../learning-bank/media/asset', 403);
    const first = await call('daily/start', 201, {});
    assert.equal(first.questionCount, 1);
    assert.deepEqual(Object.keys(first.questions[0]).sort(), [
      'code',
      'options',
      'stem'
    ]);
    assert.deepEqual(await call('daily/start', 201, {}), first);
    const submission = { attemptId: first.id, answers: [1] };
    await call('daily/submit', 404, submission, 'other');
    await call('daily/submit', 400, { ...submission, answers: [5] });
    const result = await call('daily/submit', 201, submission);
    assert.equal(result.correctCount, 1);
    assert.equal(result.questions[0].explanation, question.explanation);
    assert.deepEqual(
      await call('daily/submit', 201, { ...submission, answers: [0] }),
      result
    );
    const summary = await call('overview', 200);
    assert.equal(summary.completed, true);
    assert.equal(summary.week.accuracy, 100);
    assert.deepEqual(summary.week, summary.month);
    console.log('Employee learning routes, submission and score checks passed');
  } finally {
    await app.close();
  }
}
void main();
