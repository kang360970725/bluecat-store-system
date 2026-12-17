import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import type { CurrentUser } from '@bluecat/shared';
import { createHash, randomUUID } from 'node:crypto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../database/prisma.service';
import {
  LearningQuestionQuery,
  LearningSettingsDto,
  SaveLearningMaterialDto,
  SaveLearningQuestionDto
} from './learning-bank.dto';

@Injectable()
export class LearningBankAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: CurrentUser }>();
    if (!user?.roles.includes('super_admin')) {
      throw new ForbiddenException('仅超级管理员可管理业务学习题库');
    }
    return true;
  }
}

// Keep normalized question identity consistent with the starter bank importer.
const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, '')
    .replace(/[?!.。！？]+$/u, '');

const materialSummary = {
  code: true,
  categoryCode: true,
  title: true,
  sourceTitle: true,
  sourceVersion: true,
  status: true
} satisfies Prisma.V2LearningMaterialSelect;

function rethrowWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002')
      throw new ConflictException('已有相同题干，请查看并维护原题');
    if (error.code === 'P2003')
      throw new BadRequestException('所选分类或学习资料不存在');
    if (error.code === 'P2025') throw new NotFoundException('记录不存在');
  }
  throw error;
}

@ApiTags('v2-learning-bank')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, LearningBankAdminGuard)
@Controller('v2/learning-bank')
export class LearningBankController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('catalog')
  async catalog() {
    const [categories, materials, settings] = await Promise.all([
      this.prisma.v2LearningCategory.findMany({
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }]
      }),
      this.prisma.v2LearningMaterial.findMany({
        select: materialSummary,
        orderBy: [{ categoryCode: 'asc' }, { title: 'asc' }]
      }),
      this.prisma.v2LearningSettings.findUniqueOrThrow({
        where: { key: 'default' },
        select: { dailyQuestionCount: true }
      })
    ]);
    return {
      categories,
      materials,
      dailyQuestionCount: settings.dailyQuestionCount
    };
  }

  @Patch('settings')
  updateSettings(@Body() dto: LearningSettingsDto) {
    return this.prisma.v2LearningSettings.update({
      where: { key: 'default' },
      data: dto
    });
  }

  @Get('questions')
  async questions(@Query() query: LearningQuestionQuery) {
    const pageSize = 20;
    const where: Prisma.V2LearningQuestionWhereInput = {
      ...(query.categoryCode
        ? { material: { categoryCode: query.categoryCode } }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword
        ? {
            OR: [
              { stem: { contains: query.keyword } },
              { material: { sourceTitle: { contains: query.keyword } } }
            ]
          }
        : {})
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.v2LearningQuestion.findMany({
        where,
        include: { material: { select: materialSummary } },
        orderBy: [{ updatedAt: 'desc' }, { code: 'asc' }],
        skip: (query.page - 1) * pageSize,
        take: pageSize
      }),
      this.prisma.v2LearningQuestion.count({ where })
    ]);
    return { rows, total, pageSize };
  }

  @Post('questions')
  createQuestion(@Body() dto: SaveLearningQuestionDto) {
    return this.saveQuestion(dto);
  }

  @Patch('questions/:code')
  updateQuestion(
    @Param('code') code: string,
    @Body() dto: SaveLearningQuestionDto
  ) {
    return this.saveQuestion(dto, code);
  }

  @Get('materials/:code')
  async material(@Param('code') code: string) {
    const material = await this.prisma.v2LearningMaterial.findUnique({
      where: { code }
    });
    if (!material) throw new NotFoundException('学习资料不存在');
    return material;
  }

  @Post('materials')
  createMaterial(@Body() dto: SaveLearningMaterialDto) {
    return this.saveMaterial(dto);
  }

  @Patch('materials/:code')
  updateMaterial(
    @Param('code') code: string,
    @Body() dto: SaveLearningMaterialDto
  ) {
    return this.saveMaterial(dto, code);
  }

  private async saveQuestion(dto: SaveLearningQuestionDto, code?: string) {
    const options = dto.options.map((option) => option.trim());
    const normalizedOptions = options.map(normalize);
    const normalizedStem = normalize(dto.stem);
    if (
      !normalizedStem ||
      normalizedOptions.some((option) => !option) ||
      new Set(normalizedOptions).size !== options.length
    ) {
      throw new BadRequestException('请填写题干和四个不同的非空选项');
    }
    const data = {
      ...dto,
      options,
      stemHash: createHash('sha256').update(normalizedStem).digest('hex')
    };
    try {
      return code
        ? await this.prisma.v2LearningQuestion.update({
            where: { code },
            data
          })
        : await this.prisma.v2LearningQuestion.create({
            data: { ...data, code: randomUUID() }
          });
    } catch (error) {
      rethrowWriteError(error);
    }
  }

  private async saveMaterial(dto: SaveLearningMaterialDto, code?: string) {
    const data = { ...dto, sourceVersion: dto.sourceVersion || null };
    try {
      return code
        ? await this.prisma.v2LearningMaterial.update({
            where: { code },
            data
          })
        : await this.prisma.v2LearningMaterial.create({
            data: { ...data, code: randomUUID() }
          });
    } catch (error) {
      rethrowWriteError(error);
    }
  }
}
