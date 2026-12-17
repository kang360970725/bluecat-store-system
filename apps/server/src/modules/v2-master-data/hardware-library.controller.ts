import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdoptRetailDto, MarketRunDto, PricingEditDto, PricingGroupDto, CreateHardwarePurchaseDto, HardwareListDto, HardwarePartnerDto, UpdateHardwareUnitDto } from './hardware-library.dto';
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

  @Get('market')
  market(@CurrentUserInfo() user: CurrentUser, @Query('week') week?: string) {
    return this.service.market(user, week);
  }

  @Post('market/sync')
  refreshMarket(@CurrentUserInfo() user: CurrentUser) {
    return this.service.refreshMarket(user);
  }

  @Post('market/run')
  run(@Body() dto: MarketRunDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.startRun(dto, user);
  }

  @Get('market/progress')
  progress(@CurrentUserInfo() user: CurrentUser) {
    return this.service.progress(user);
  }

  @Get('market/units')
  units(@Query() dto: PricingGroupDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.pricingUnits(dto, user);
  }

  @Patch('market/units')
  pricing(@Body() dto: PricingEditDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.updatePricing(dto, user);
  }

  @Post('units/:id/estimate')
  estimate(@Param('id') id: string, @Body() dto: AdoptRetailDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.adoptRetail(id, dto, user);
  }

  @Post('units/:id/estimate/undo')
  undo(@Param('id') id: string, @CurrentUserInfo() user: CurrentUser) {
    return this.service.adoptRetail(id, null, user);
  }

  @Get('partners')
  listPartners(@CurrentUserInfo() user: CurrentUser) {
    return this.service.listPartners(user);
  }

  @Post('partners')
  createPartner(@Body() dto: HardwarePartnerDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.savePartner(dto, user);
  }

  @Patch('partners/:id')
  updatePartner(@Param('id') id: string, @Body() dto: HardwarePartnerDto, @CurrentUserInfo() user: CurrentUser) {
    return this.service.savePartner(dto, user, id);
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
