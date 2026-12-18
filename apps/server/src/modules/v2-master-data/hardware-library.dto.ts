import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator';
import { V2HardwareType } from '@bluecat/hardware-prisma';

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const hardwareTypes = Object.values(V2HardwareType);
export const hardwareBatchLimit = 1000;

export class HardwareListDto {
  @IsOptional() @IsString() @MaxLength(191) group?: string;
  @IsOptional() @IsIn(hardwareTypes) type?: V2HardwareType;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}

class GroupScopeDto extends HardwareListDto {
  @IsInt() @Min(1) count!: number;
}
export class CatalogDto {
  @IsOptional() @ValidateNested() @Type(() => GroupScopeDto) scope?: GroupScopeDto;
  @IsString() @MaxLength(60) category!: string;
  @IsIn(hardwareTypes) type!: V2HardwareType;
  @IsString() @MaxLength(80) brand!: string;
  @IsString() @MaxLength(120) model!: string;
  @IsString() @MaxLength(200) specification!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) estimatedPrice?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) valuation?: number | null;
}

export class BindDto extends HardwareListDto {
  @IsString() @MaxLength(191) catalogId!: string;
  @IsInt() @Min(1) count!: number;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(191, { each: true })
  ids?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  @MaxLength(191, { each: true })
  groups?: string[];
}

export class HardwarePurchaseLineDto {
  @IsString() @MaxLength(191) catalogId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) unitPrice!: number;
  @IsInt() @Min(1) @Max(hardwareBatchLimit) quantity!: number;
  @IsOptional() @IsString() @MaxLength(120) serialNumber?: string;
  @IsOptional() @IsString() @MaxLength(400) notes?: string;
}

export class CreateHardwarePurchaseDto {
  @IsOptional() @IsString() @MaxLength(64) batchNumber?: string;
  @IsOptional() @IsUUID('4') submissionId?: string;
  @Matches(dateOnly) purchasedOn!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => HardwarePurchaseLineDto)
  lines!: HardwarePurchaseLineDto[];
}

export class UpdateHardwareUnitDto {
  @IsOptional() @IsString() @MaxLength(191) catalogId?: string;
  @IsString() @MaxLength(120) serialNumber!: string;
  @IsString() @MaxLength(400) notes!: string;
}
