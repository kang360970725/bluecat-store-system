import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  BindDto,
  CatalogDto,
  CreateHardwarePurchaseDto,
  HardwareListDto,
  UpdateHardwareUnitDto
} from './hardware-library.dto';
import { HardwareLibraryService } from './hardware-library.service';

@ApiTags('v2-hardware-library')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('v2/hardware-library')
export class HardwareLibraryController {
  constructor(private readonly service: HardwareLibraryService) {}

  @Get()
  list(@Query() query: HardwareListDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.list(query, user);
  }

  @Get('catalog')
  catalog(@CurrentUserInfo() user: CurrentUser) {
    return this.service.catalog(user);
  }

  @Post('catalog')
  create(@Body() dto: CatalogDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.saveCatalog(dto, user);
  }

  @Patch('catalog/:id')
  edit(@Param('id') id: string, @Body() dto: CatalogDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.saveCatalog(dto, user, id);
  }

  @Get('groups')
  groups(@Query() query: HardwareListDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.groups(query, user);
  }

  @Patch('bind')
  bind(@Body() dto: BindDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.bind(dto, user);
  }

  @Post('purchases')
  createPurchase(@Body() dto: CreateHardwarePurchaseDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.createPurchase(dto, user);
  }

  @Patch('units/:id')
  updateUnit(@Param('id') id: string, @Body() dto: UpdateHardwareUnitDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.updateUnit(id, dto, user);
  }
}
