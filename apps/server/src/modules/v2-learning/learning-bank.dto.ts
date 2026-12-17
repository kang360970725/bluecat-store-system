import { Transform, Type } from 'class-transformer';
import {
  ValidateNested,
  Matches,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min
} from 'class-validator';

function Trim() {
  return Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value
  );
}

export class LearningQuestionQuery {
  @IsOptional()
  @Trim()
  @IsString()
  @Length(0, 120)
  keyword?: string;

  @IsOptional()
  @IsString()
  @Length(1, 48)
  categoryCode?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
}

export class SaveLearningQuestionDto {
  @Trim()
  @IsString()
  @Length(1, 64)
  materialCode!: string;

  @Trim()
  @IsString()
  @Length(1, 500)
  stem!: string;

  @Trim()
  @IsString()
  @Length(1, 180)
  sourceSection!: string;

  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @Length(1, 500, { each: true })
  options!: string[];

  @IsInt()
  @Min(0)
  @Max(3)
  correctIndex!: number;

  @Trim()
  @IsString()
  @Length(1, 3000)
  explanation!: string;

  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status!: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
}

class MediaPlacement {
  @IsString()
  @Matches(/^[a-f0-9-]{36}$/)
  id!: string;
  @Trim()
  @IsString()
  @Length(0, 160)
  caption!: string;
  @IsInt()
  @Min(0)
  @Max(12000)
  afterParagraph!: number;
}

export class SaveLearningMaterialDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => MediaPlacement)
  media?: MediaPlacement[];

  @Trim()
  @IsString()
  @Length(1, 48)
  categoryCode!: string;

  @Trim()
  @IsString()
  @Length(1, 160)
  title!: string;

  @Trim()
  @IsString()
  @Length(1, 180)
  sourceTitle!: string;

  @IsOptional()
  @Trim()
  @IsString()
  @Length(0, 48)
  sourceVersion?: string;

  @Trim()
  @IsString()
  @Length(1, 12000)
  body!: string;

  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status!: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
}

export class LearningSettingsDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  dailyQuestionCount!: number;
}
