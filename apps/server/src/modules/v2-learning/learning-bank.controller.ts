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
  Res,
  UploadedFile,
  UseInterceptors,
  UseGuards
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  LearningMediaService,
  type LearningUpload,
  mediaList,
  expiresTomorrow
} from './learning-media.service';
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
  constructor(
    private readonly prisma: PrismaService,
    private mediaService: LearningMediaService
  ) {}
  @Post('media')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 18 * 1024 * 1024, files: 1, fields: 0 }
    })
  )
  upload(@UploadedFile() file: LearningUpload) {
    return this.mediaService.upload(file);
  }
  @Get('media/:id')
  download(@Param('id') id: string, @Res() res: Response) {
    return this.mediaService.send(id, res, true);
  }

  @Get('catalog')
  async catalog() {
    const [categories, materials, settings] = await Promise.all([
      this.prisma.v2LearningCategory.findMany({
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }]
      }),
      this.prisma.v2LearningMaterial.findMany({
        select: { ...materialSummary, media: { select: { kind: true } } },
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
      include: { media: mediaList },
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
    const { media, ...fields } = dto;
    const data = { ...fields, sourceVersion: dto.sourceVersion || null };
    const paragraphs = dto.body.split(/\n\s*\n/).length;
    if (
      media &&
      (new Set(media.map((x) => x.id)).size !== media.length ||
        media.some((x) => x.afterParagraph > paragraphs))
    )
      throw new BadRequestException('请检查附件是否重复或段落位置已变动');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = code
          ? await tx.v2LearningMaterial.update({ where: { code }, data })
          : await tx.v2LearningMaterial.create({
              data: { ...data, code: randomUUID() }
            });
        if (media) {
          await tx.v2LearningMedia.updateMany({
            where: {
              materialCode: row.code,
              id: { notIn: media.map((x) => x.id) }
            },
            data: { materialCode: null, expiresAt: expiresTomorrow() }
          });
          for (const [sortOrder, item] of media.entries()) {
            const { count } = await tx.v2LearningMedia.updateMany({
              where: {
                id: item.id,
                OR: [
                  { materialCode: row.code },
                  {
                    materialCode: null,
                    expiresAt: { gt: new Date(Date.now() + 60000) }
                  }
                ]
              },
              data: {
                materialCode: row.code,
                sortOrder,
                caption: item.caption,
                afterParagraph: item.afterParagraph,
                expiresAt: null
              }
            });
            if (!count)
              throw new BadRequestException(
                '附件已过期或正在其他资料中使用，请重新上传'
              );
          }
        }
        return row;
      });
    } catch (error) {
      rethrowWriteError(error);
    }
  }
}
