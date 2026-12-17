import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString,
  IsUrl, IsUUID, Matches, Max, MaxLength, Min, ValidateNested
} from 'class-validator';
import { V2HardwarePartnerRole, V2HardwareReferenceKind, V2HardwareType } from '@bluecat/hardware-prisma';

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const hardwareTypes = Object.values(V2HardwareType);
export const hardwareBatchLimit = 1000;

export class HardwareListDto {
  @IsOptional() @IsIn(hardwareTypes) type?: V2HardwareType;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}

class HardwareValuationDto {
  @IsInt() @Min(1) @Max(180) usefulLifeMonths!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) residualPercent!: number;
}

export class HardwarePurchaseLineDto extends HardwareValuationDto {
  @IsOptional() @IsString() @MaxLength(191) manufacturerId?: string | null;
  @IsOptional() @IsString() @MaxLength(191) supplierId?: string | null;
  @IsIn(hardwareTypes) type!: V2HardwareType;
  @IsOptional() @IsString() @MaxLength(80) brand?: string;
  @IsString() @MaxLength(120) model!: string;
  @IsOptional() @IsString() @MaxLength(200) specification?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) unitPrice!: number;
  @IsInt() @Min(1) @Max(hardwareBatchLimit) quantity!: number;
  @IsOptional() @IsString() @MaxLength(120) serialNumber?: string;
  @IsOptional() @IsString() @MaxLength(400) notes?: string;
}

export class CreateHardwarePurchaseDto {
  @IsOptional() @IsString() @MaxLength(64) batchNumber?: string;
  @IsOptional() @IsUUID('4') submissionId?: string;
  @Matches(dateOnly) purchasedOn!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => HardwarePurchaseLineDto)
  lines!: HardwarePurchaseLineDto[];
}

class HardwareReferenceDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) amount!: number;
  @IsIn(Object.values(V2HardwareReferenceKind)) kind!: V2HardwareReferenceKind;
  @IsString() @MaxLength(160) source!: string;
  @IsOptional() @IsUrl({ protocols: ['https', 'http'], require_protocol: true }) @MaxLength(500) sourceUrl?: string;
  @Matches(dateOnly) observedOn!: string;
}

export class UpdateHardwareUnitDto extends HardwareValuationDto {
  @IsOptional() @IsString() @MaxLength(191) manufacturerId?: string | null;
  @IsOptional() @IsString() @MaxLength(191) supplierId?: string | null;
  @IsString() @MaxLength(120) serialNumber!: string;
  @IsString() @MaxLength(400) notes!: string;
  @IsOptional() @ValidateNested() @Type(() => HardwareReferenceDto)
  marketReference?: HardwareReferenceDto | null;
}

export class HardwarePartnerDto {
  @IsString() @MaxLength(120) name!: string;
  @IsIn(Object.values(V2HardwarePartnerRole)) role!: V2HardwarePartnerRole;
  @IsOptional() @IsString() @MaxLength(80) contact?: string | null;
  @IsOptional() @IsString() @MaxLength(50) phone?: string | null;
  @IsOptional() @IsUrl({ protocols: ['https', 'http'], require_protocol: true }) @MaxLength(320) website?: string | null;
  @IsOptional() @IsString() @MaxLength(400) notes?: string | null;
  @IsBoolean() active!: boolean;
}

export class MarketRunDto {
  @IsOptional() @IsIn(hardwareTypes) type?: V2HardwareType;
}

export class PricingGroupDto {
  @IsIn(hardwareTypes) type!: V2HardwareType;
  @IsString() @MaxLength(450) model!: string;
}

export class PricingEditDto extends PricingGroupDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @IsString({ each: true }) @MaxLength(191, { each:true }) ids!: string[];
  @IsString() @MaxLength(120) pricingModel!: string;
}

export class AdoptRetailDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1000000) amount!: number;
  @IsString() @MaxLength(450) model!: string;
}
