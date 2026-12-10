import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { StoreMachineLayoutService } from './store-machine-layout.service';
import { HardwareListDto } from './hardware-library.dto';

class LinkStoreMachineHardwareDto {
  @IsString() @IsNotEmpty() @MaxLength(80) machineNumber!: string;
  @IsString() @IsNotEmpty() @MaxLength(191) hardwareUnitId!: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(191) replaceLinkId?: string;
}

class ApplyAreaHardwareDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) sourceMachineNumber?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(191) hardwareUnitId?: string;
  @IsOptional() @IsBoolean() replaceExisting?: boolean;
}

@ApiTags('v2-store-machine-layout')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('v2/master-data/stores/:storeId/machine-layout')
export class StoreMachineLayoutController {
  constructor(private readonly service: StoreMachineLayoutService) {}

  @Get()
  @RequirePermissions('store:view')
  read(@Param('storeId') storeId: string, @CurrentUserInfo() user: CurrentUser) {
    return this.service.read(storeId, user);
  }

  @Post('sync')
  sync(@Param('storeId') storeId: string, @CurrentUserInfo() user: CurrentUser) {
    return this.service.sync(storeId, user);
  }

  @Post('hardware')
  assign(@Param('storeId') storeId: string, @Body() dto: LinkStoreMachineHardwareDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.assign(storeId, dto.machineNumber, dto.hardwareUnitId, user, dto.replaceLinkId);
  }

  @Post('areas/:areaId/hardware')
  applyAreaHardware(@Param('storeId') storeId: string, @Param('areaId') areaId: string,
    @Body() dto: ApplyAreaHardwareDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.applyAreaHardware(storeId, areaId, dto, user);
  }

  @Get('hardware-models')
  listHardwareModels(@Param('storeId') storeId: string, @Query() query: HardwareListDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.listHardwareModels(storeId, query, user);
  }

  @Delete('hardware/:linkId')
  remove(@Param('storeId') storeId: string, @Param('linkId') linkId: string, @CurrentUserInfo() user: CurrentUser) {
    return this.service.remove(storeId, linkId, user);
  }
}
