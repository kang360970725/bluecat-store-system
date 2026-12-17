import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Res,
  NotFoundException,
  Param,
  Post,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsInt, IsString, Max, Min } from 'class-validator';
import type { CurrentUser } from '@bluecat/shared';
import { Prisma, type V2LearningDailyAttempt } from '@prisma/client';
import type { Response } from 'express';
import { LearningMediaService, mediaList } from './learning-media.service';
import { randomInt } from 'node:crypto';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../database/prisma.service';

const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});
const dayMs = 86_400_000;

function currentDay() {
  return new Date(dayFormat.format(new Date()) + 'T00:00:00.000Z');
}

type SnapshotQuestion = {
  code: string;
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceSection: string;
  materialCode: string;
};

class SubmitDailyQuizDto {
  @IsString()
  attemptId!: string;

  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(3, { each: true })
  answers!: number[];
}

function employeeId(user: CurrentUser) {
  if (!user.employeeId || user.employeeTestSession || user.mustChangePassword) {
    throw new ForbiddenException('请用正式员工账号登录后使用业务学习');
  }
  return user.employeeId;
}

function showAttempt(attempt: V2LearningDailyAttempt) {
  const questions = attempt.questions as SnapshotQuestion[];
  return {
    id: attempt.id,
    businessDate: attempt.businessDate.toISOString().slice(0, 10),
    questionCount: attempt.questionCount,
    questions: attempt.submittedAt
      ? questions
      : questions.map(({ code, stem, options }) => ({ code, stem, options })),
    answers: attempt.submittedAt ? attempt.answers : null,
    correctCount: attempt.correctCount,
    submittedAt: attempt.submittedAt
  };
}

@ApiTags('v2-employee-learning')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('v2/employee-learning')
export class EmployeeLearningController {
  constructor(
    private readonly db: PrismaService,
    private mediaService: LearningMediaService
  ) {}
  @Get('media/:id')
  download(
    @CurrentUserInfo() user: CurrentUser,
    @Param('id') id: string,
    @Res() res: Response
  ) {
    employeeId(user);
    return this.mediaService.send(id, res);
  }

  @Get('materials')
  async materials(@CurrentUserInfo() user: CurrentUser) {
    employeeId(user);
    return this.db.v2LearningCategory.findMany({
      where: { materials: { some: { status: 'PUBLISHED' } } },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      select: {
        code: true,
        name: true,
        materials: {
          where: { status: 'PUBLISHED' },
          orderBy: [{ title: 'asc' }, { code: 'asc' }],
          select: {
            code: true,
            title: true,
            sourceTitle: true,
            sourceVersion: true,
            media: { select: { kind: true } }
          }
        }
      }
    });
  }

  @Get('materials/:code')
  async material(
    @CurrentUserInfo() user: CurrentUser,
    @Param('code') code: string
  ) {
    employeeId(user);
    const material = await this.db.v2LearningMaterial.findFirst({
      where: { code, status: 'PUBLISHED' },
      select: {
        title: true,
        body: true,
        media: mediaList,
        sourceTitle: true,
        sourceVersion: true,
        category: { select: { name: true } }
      }
    });
    if (!material) throw new NotFoundException('学习资料未发布或已归档');
    return material;
  }

  @Get('overview')
  async overview(@CurrentUserInfo() user: CurrentUser) {
    const id = employeeId(user);
    const today = currentDay();
    const weekStart = new Date(
      today.getTime() - ((today.getUTCDay() + 6) % 7) * dayMs
    );
    const monthStart = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)
    );
    const summarize = async (start: Date) => {
      const row = await this.db.v2LearningDailyAttempt.aggregate({
        where: {
          employeeId: id,
          businessDate: { gte: start, lte: today },
          submittedAt: { not: null }
        },
        _sum: { questionCount: true, correctCount: true },
        _count: true
      });
      const total = row._sum.questionCount ?? 0;
      const correct = row._sum.correctCount ?? 0;
      return {
        days: row._count,
        total,
        correct,
        accuracy: total ? Math.round((correct * 1000) / total) / 10 : null
      };
    };
    const [week, month, attempt, settings] = await Promise.all([
      summarize(weekStart),
      summarize(monthStart),
      this.db.v2LearningDailyAttempt.findUnique({
        where: {
          employeeId_businessDate: { employeeId: id, businessDate: today }
        },
        select: { submittedAt: true, questionCount: true }
      }),
      this.db.v2LearningSettings.findUniqueOrThrow({
        where: { key: 'default' }
      })
    ]);
    return {
      week,
      month,
      completed: Boolean(attempt?.submittedAt),
      dailyQuestionCount: attempt?.questionCount ?? settings.dailyQuestionCount
    };
  }

  @Post('daily/start')
  async start(@CurrentUserInfo() user: CurrentUser) {
    const businessDate = currentDay();
    const id = employeeId(user);
    const identity = { employeeId: id, businessDate };
    const where = { employeeId_businessDate: identity };
    const existing = await this.db.v2LearningDailyAttempt.findUnique({ where });
    if (existing) return showAttempt(existing);

    const [bank, settings] = await Promise.all([
      this.db.v2LearningQuestion.findMany({
        where: { status: 'PUBLISHED', material: { status: 'PUBLISHED' } },
        select: {
          code: true,
          stem: true,
          options: true,
          correctIndex: true,
          explanation: true,
          sourceSection: true,
          materialCode: true
        }
      }),
      this.db.v2LearningSettings.findUniqueOrThrow({
        where: { key: 'default' }
      })
    ]);
    const questionCount = Math.min(bank.length, settings.dailyQuestionCount);
    if (questionCount <= 0) return null;
    for (let index = 0; index < questionCount; index++) {
      const selected = randomInt(index, bank.length);
      [bank[index], bank[selected]] = [bank[selected], bank[index]];
    }
    const questions = bank.slice(0, questionCount) as Prisma.InputJsonArray;
    await this.db.v2LearningDailyAttempt.createMany({
      data: { ...identity, questionCount, questions },
      skipDuplicates: true
    });
    return showAttempt(
      await this.db.v2LearningDailyAttempt.findUniqueOrThrow({ where })
    );
  }

  @Post('daily/submit')
  async submit(
    @CurrentUserInfo() user: CurrentUser,
    @Body() dto: SubmitDailyQuizDto
  ) {
    const where = {
      id: dto.attemptId,
      employeeId: employeeId(user),
      businessDate: currentDay()
    };
    const attempt = await this.db.v2LearningDailyAttempt.findFirst({ where });
    if (!attempt) throw new NotFoundException('答题已换日或不存在，请重新进入');
    if (attempt.submittedAt) return showAttempt(attempt);
    const questions = attempt.questions as SnapshotQuestion[];
    if (dto.answers.length !== questions.length)
      throw new BadRequestException('请先回答本次所有题目');
    const correctCount = questions.filter(
      (question, index) => question.correctIndex === dto.answers[index]
    ).length;
    await this.db.v2LearningDailyAttempt.updateMany({
      where: { ...where, submittedAt: null },
      data: { answers: dto.answers, correctCount, submittedAt: new Date() }
    });
    return showAttempt(
      await this.db.v2LearningDailyAttempt.findUniqueOrThrow({
        where: { id: attempt.id }
      })
    );
  }
}
