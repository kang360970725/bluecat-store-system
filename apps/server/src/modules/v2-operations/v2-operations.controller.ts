import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  CreateV2OperatingTargetDto,
  ApplyV2ScheduleCycleDto,
  SaveStaffingDto,
  SavePersonalScheduleDto,
  ScheduleDatesDto,
  CreateV2ScheduleAssignmentDto,
  CreateV2SchedulePeriodDto,
  UpdateV2ScheduleAssignmentDto,
  CreateV2ScorePlanDto,
  CreateV2ShiftTemplateDto,
  GenerateV2TargetAllocationsDto,
  MatchV2ExternalStoreCandidateDto,
  SaveV2WecomWebhookDto, PreviewManagementDto, ConfirmManagementDto,
  SaveV2StoreShiftDto,
  SaveV2ScheduleSuccessionDto,
  UpsertV2DataSourceDto
} from './dto';
import { V2OperationsService } from './v2-operations.service';
import { V2OperationsDashboardService } from './v2-operations-dashboard.service';
import { V2OperationsReportService } from './v2-operations-report.service';
import { V2UsageAnalyticsService } from './v2-usage-analytics.service';

@ApiTags('v2-operations')
@ApiBearerAuth()
@Controller('v2/operations')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class V2OperationsController {
  constructor(
    private readonly service: V2OperationsService,
    private readonly dashboardService: V2OperationsDashboardService,
    private readonly reportService: V2OperationsReportService,
    private readonly usageAnalyticsService: V2UsageAnalyticsService
  ) {}
  private requireSuperAdmin(user: CurrentUser) {
    if (!user.roles.includes('super_admin'))
      throw new ForbiddenException('仅超级管理员可以执行此操作');
  }
  @Get('overview') @RequirePermissions('store:view') overview(
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.overview(user);
  }
  @Post('shift-templates') @RequirePermissions('schedule:update') createShift(
    @Body() dto: CreateV2ShiftTemplateDto
  ) {
    return this.service.createShiftTemplate(dto);
  }
  @Post('stores/:storeId/shifts/inherit')
  @RequirePermissions('schedule:update')
  inheritShifts(@Param('storeId') storeId: string) {
    return this.service.inheritShifts(storeId);
  }
  @Post('schedules') @RequirePermissions('schedule:update') createSchedule(
    @Body() dto: CreateV2SchedulePeriodDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.createSchedulePeriod(dto, user);
  }
  @Get('stores/:storeId/schedules')
  @RequirePermissions('schedule:view')
  storeSchedules(
    @Param('storeId') storeId: string,
    @Query('month') month: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.listStoreSchedules(storeId, month, user);
  }
  @Put('stores/:storeId/shifts')
  @RequirePermissions('schedule:update')
  saveStoreShift(
    @Param('storeId') storeId: string,
    @Body() dto: SaveV2StoreShiftDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.saveStoreShift(storeId, dto, user);
  }
  @Delete('stores/:storeId/shifts/:shiftId')
  @RequirePermissions('schedule:update')
  disableStoreShift(
    @Param('storeId') storeId: string,
    @Param('shiftId') shiftId: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.disableStoreShift(storeId, shiftId, user);
  }
  @Put('stores/:storeId/schedule-successions')
  @RequirePermissions('schedule:update')
  saveScheduleSuccession(
    @Param('storeId') storeId: string,
    @Body() dto: SaveV2ScheduleSuccessionDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.saveScheduleSuccession(storeId, dto, user);
  }
  @Delete('stores/:storeId/schedule-successions/:id')
  @RequirePermissions('schedule:update')
  deleteScheduleSuccession(
    @Param('storeId') storeId: string,
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.deleteScheduleSuccession(storeId, id, user);
  }
  @Get('schedules/:id') @RequirePermissions('schedule:view') schedule(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.scheduleDetail(id, user);
  }
  @Put('stores/:storeId/schedule-staffing')
  @RequirePermissions('schedule:update')
  saveStaffing(
    @Param('storeId') storeId: string,
    @Body() dto: SaveStaffingDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.saveStaffing(storeId, dto, user);
  }
  @Get('stores/:storeId/schedule-options')
  @RequirePermissions('schedule:view')
  scheduleOptions(
    @Param('storeId') storeId: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.storeScheduleOptions(storeId, user);
  }
  @Post('schedule-assignments')
  @RequirePermissions('schedule:update')
  createAssignment(
    @Body() dto: CreateV2ScheduleAssignmentDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.createAssignment(dto, user);
  }
  @Delete('schedule-assignments/:id')
  @RequirePermissions('schedule:update')
  deleteAssignment(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.deleteAssignment(id, user);
  }
  @Put('schedule-assignments/:id')
  @RequirePermissions('schedule:update')
  updateAssignment(
    @Param('id') id: string,
    @Body() dto: UpdateV2ScheduleAssignmentDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.updateAssignment(id, dto, user);
  }
  @Put('schedules/:id/selected-dates')
  @RequirePermissions('schedule:update')
  scheduleDates(
    @Param('id') id: string,
    @Body() dto: ScheduleDatesDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.scheduleDates(id, dto, user);
  }
  @Put('schedules/:id/personal-rule')
  @RequirePermissions('schedule:update')
  savePersonalRule(
    @Param('id') id: string,
    @Body() dto: SavePersonalScheduleDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.savePersonalRule(id, dto, user);
  }
  @Post('schedules/:id/apply-cycle')
  @RequirePermissions('schedule:update')
  applyScheduleCycle(
    @Param('id') id: string,
    @Body() dto: ApplyV2ScheduleCycleDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.applyScheduleCycle(id, dto, user);
  }
  @Post('schedules/:id/copy-previous')
  @RequirePermissions('schedule:update')
  copyPreviousSchedule(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.copyPreviousSchedule(id, user);
  }
  @Post('schedules/:id/publish') @RequirePermissions('schedule:update') publish(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.publishSchedule(id, user);
  }
  @Post('schedules/:id/lock') @RequirePermissions('schedule:update') lock(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.lockSchedule(id, user);
  }
  @Post('targets') @RequirePermissions('performance:update') createTarget(
    @Body() dto: CreateV2OperatingTargetDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.createTarget(dto, user);
  }
  @Post('score-plans') @RequirePermissions('scoring:update') createScorePlan(
    @Body() dto: CreateV2ScorePlanDto
  ) {
    return this.service.createScorePlan(dto);
  }
  @Post('data-sources')
  @RequirePermissions('performance:update')
  saveDataSource(
    @Body() dto: UpsertV2DataSourceDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.upsertDataSource(dto, user);
  }
  @Post('data-sources/discover')
  @RequirePermissions('performance:update')
  discoverDataSources(@CurrentUserInfo() user: CurrentUser) {
    return this.service.discoverStores(user);
  }
  @Post('data-sources/login/qr')
  @RequirePermissions('performance:update')
  createDataSourceLoginQr(@CurrentUserInfo() user: CurrentUser) {
    return this.service.createCollectorLoginQr(user);
  }
  @Get('data-sources/login/qr/:xmId')
  @RequirePermissions('performance:update')
  checkDataSourceLoginQr(
    @Param('xmId') xmId: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.checkCollectorLoginQr(xmId, user);
  }
  @Post('data-sources/sync-machine-counts')
  @RequirePermissions('performance:update')
  syncMachineCounts(@CurrentUserInfo() user: CurrentUser) {
    this.requireSuperAdmin(user);
    return this.service.syncAllStoreMachineCounts(user);
  }
  @Post('external-store-candidates/:id/match')
  @RequirePermissions('performance:update')
  matchExternalStoreCandidate(
    @Param('id') id: string,
    @Body() dto: MatchV2ExternalStoreCandidateDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.matchExternalStoreCandidate(id, dto, user);
  }
  @Post('data-sources/:id/check-session')
  @RequirePermissions('performance:update')
  checkDataSource(@Param('id') id: string) {
    return this.service.checkSession(id);
  }
  @Post('stores/:storeId/reports/preview')
  @RequirePermissions('permission:view')
  previewDelivery(
    @Param('storeId') storeId: string,
    @Body() dto: PreviewManagementDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.reportService.previewDelivery(storeId, dto.type, dto.period, user);
  }

  @Post('stores/:storeId/reports/send')
  @RequirePermissions('permission:update')
  confirmDelivery(
    @Param('storeId') storeId: string,
    @Body() dto: ConfirmManagementDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.confirmManagement(storeId, user.id, dto.token);
  }

  @Get('wecom-webhooks') @RequirePermissions('permission:view') wecomWebhooks(
    @Query('storeId') storeId: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.listWecomWebhooks(storeId);
  }

  @Post('wecom-webhooks')
  @RequirePermissions('permission:update')
  createWecomWebhook(
    @Body() dto: SaveV2WecomWebhookDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.saveWecomWebhook(dto, user);
  }
  @Patch('wecom-webhooks/:id')
  @RequirePermissions('permission:update')
  updateWecomWebhook(
    @Param('id') id: string,
    @Body() dto: SaveV2WecomWebhookDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.saveWecomWebhook(dto, user, id);
  }
  @Post('wecom-webhooks/:id/test')
  @RequirePermissions('permission:update')
  testWecomWebhook(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.testWecomWebhook(id);
  }
  @Post('wecom-webhooks/:id/push')
  @RequirePermissions('permission:update')
  pushWecomReport(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.pushWecomReport(id);
  }
  @Delete('wecom-webhooks/:id')
  @RequirePermissions('permission:update')
  deleteWecomWebhook(
    @Param('id') id: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.service.deleteWecomWebhook(id, user);
  }
  @Get('stores/:storeId/performance')
  @RequirePermissions('performance:view')
  performance(
    @Param('storeId') storeId: string,
    @Query('month') month?: string
  ) {
    return this.service.storePerformance(storeId, month);
  }
  @Get('store-center-ranking')
  storeCenterRanking(
    @CurrentUserInfo() user: CurrentUser,
    @Query('month') month?: string
  ) {
    return this.service.storeCenterRanking(user, month);
  }

  @Get('store-performance-ranking')
  @RequirePermissions('performance:view')
  storePerformanceRanking(
    @CurrentUserInfo() user: CurrentUser,
    @Query('month') month?: string
  ) {
    return this.service.storePerformanceRanking(user, month);
  }
  @Get('stores/:storeId/operating-dashboard')
  @RequirePermissions('performance:view')
  operatingDashboard(
    @Param('storeId') storeId: string,
    @Query('month') month?: string
  ) {
    return this.service.operatingDashboard(storeId, month);
  }
  @Get('stores/:storeId/usage-analytics')
  @RequirePermissions('performance:view')
  usageAnalytics(
    @Param('storeId') storeId: string,
    @Query('start') start: string | undefined,
    @Query('end') end: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.read(storeId, start, end, user);
  }
  @Get('stores/:storeId/usage-window')
  @RequirePermissions('performance:view')
  usageWindow(
    @Param('storeId') storeId: string,
    @Query('start') start: string | undefined,
    @Query('end') end: string | undefined,
    @Query('begin') begin: string,
    @Query('finish') finish: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.usageWindow(
      storeId,
      start,
      end,
      begin,
      finish,
      user
    );
  }
  @Get('stores/:storeId/dining-insights')
  @RequirePermissions('performance:view')
  diningInsights(
    @Param('storeId') storeId: string,
    @Query('start') start: string | undefined,
    @Query('end') end: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.dining(storeId, start, end, user);
  }
  @Get('stores/:storeId/seat-insights')
  @RequirePermissions('performance:view')
  seatInsights(
    @Param('storeId') storeId: string,
    @Query('start') start: string | undefined,
    @Query('end') end: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.seats(storeId, start, end, user);
  }
  @Get('stores/:storeId/guest-replay')
  @RequirePermissions('performance:view')
  guestReplay(
    @Param('storeId') storeId: string,
    @Query('at') at: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.guestReplay(storeId, at, user);
  }
  @Get('usage-analytics-stores')
  @RequirePermissions('performance:view')
  usageAnalyticsStores(@CurrentUserInfo() user: CurrentUser) {
    return this.usageAnalyticsService.storeOptions(user);
  }

  @Get('usage-analytics-ranking')
  @RequirePermissions('performance:view')
  usageAnalyticsRanking(
    @Query('start') start: string | undefined,
    @Query('end') end: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.usageAnalyticsService.ranking(start, end, user);
  }
  @Get('stores/:storeId/daily-report')
  @RequirePermissions('performance:view')
  dailyReport(
    @Param('storeId') storeId: string,
    @Query('date') date: string | undefined,
    @Query('basis') basis: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.reportService.daily(storeId, date, user, basis);
  }

  @Get('stores/:storeId/monthly-report')
  @RequirePermissions('performance:view')
  monthlyReport(
    @Param('storeId') storeId: string,
    @Query('month') month: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.reportService.monthly(storeId, month, user);
  }
  @Get('stores/:storeId/weekly-report')
  @RequirePermissions('performance:view')
  weeklyReport(
    @Param('storeId') storeId: string,
    @Query('start') start: string | undefined,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.reportService.weekly(storeId, start, user);
  }
  @Post('stores/:storeId/reports/generate')
  @RequirePermissions('performance:update')
  generateReport(
    @Param('storeId') storeId: string,
    @Body() body: { periodType?: string; period?: string; resync?: boolean },
    @CurrentUserInfo() user: CurrentUser
  ) {
    this.requireSuperAdmin(user);
    return this.reportService.generate(
      storeId,
      body.periodType ?? 'MONTH',
      body.period,
      body.resync === true,
      user
    );
  }
  @Get('report-comparison')
  @RequirePermissions('performance:view')
  reportComparison(
    @CurrentUserInfo() user: CurrentUser,
    @Query('periodType') periodType?: string,
    @Query('period') period?: string
  ) {
    return this.dashboardService.comparison(user, periodType, period);
  }
  @Get('stores/:storeId/performance-split')
  @RequirePermissions('performance:view')
  performanceSplit(
    @Param('storeId') storeId: string,
    @Query('month') month?: string,
    @Query('date') date?: string
  ) {
    return this.service.performanceSplit(storeId, month, date);
  }
  @Get('stores/:storeId/ota-center')
  @RequirePermissions('performance:view')
  otaCenter(
    @Param('storeId') storeId: string,
    @Query('month') month?: string,
    @Query('productPage') productPage?: string,
    @Query('productPageSize') productPageSize?: string,
    @Query('redemptionPage') redemptionPage?: string,
    @Query('redemptionPageSize') redemptionPageSize?: string,
    @Query('redemptionStatus') redemptionStatus?: string,
    @Query('redemptionKeyword') redemptionKeyword?: string,
    @Query('productStatus') productStatus?: string
  ) {
    return this.service.otaCenter(
      storeId,
      month,
      Number(productPage),
      Number(productPageSize),
      Number(redemptionPage),
      Number(redemptionPageSize),
      redemptionStatus,
      redemptionKeyword,
      productStatus
    );
  }
  @Post('stores/:storeId/ota-products/sync')
  @RequirePermissions('performance:update')
  syncOtaProducts(@Param('storeId') storeId: string) {
    return this.service.syncStoreOtaProducts(storeId);
  }
  @Get('stores/:storeId/product-exclusions')
  @RequirePermissions('performance:view')
  productExclusions(
    @Param('storeId') storeId: string,
    @Query('month') month?: string
  ) {
    return this.service.productExclusionCenter(storeId, month);
  }
  @Post('stores/:storeId/product-categories/sync')
  @RequirePermissions('performance:update')
  syncProductCategories(
    @Param('storeId') storeId: string,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.syncStoreProductCategories(storeId, user);
  }
  @Patch('product-categories/:id/excluded')
  @RequirePermissions('performance:update')
  updateProductCategory(
    @Param('id') id: string,
    @Body() body: { excluded?: boolean; month?: string },
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.updateProductCategoryExclusion(
      id,
      body.excluded === true,
      body.month,
      user
    );
  }
  @Post('stores/:storeId/product-categories/exclusions')
  @RequirePermissions('performance:update')
  updateProductCategories(
    @Param('storeId') storeId: string,
    @Body() body: { excludedIds?: string[]; month?: string },
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.updateProductCategoryExclusions(
      storeId,
      body.excludedIds ?? [],
      body.month,
      user
    );
  }
  @Post('stores/:storeId/product-exclusions/sync')
  @RequirePermissions('performance:update')
  syncProductExclusions(
    @Param('storeId') storeId: string,
    @Body() body: { month?: string }
  ) {
    return this.service.syncStoreProductExclusionMonth(storeId, body.month);
  }
  @Patch('ota-products/:id/brush')
  @RequirePermissions('performance:update')
  updateOtaProductBrush(
    @Param('id') id: string,
    @Body() body: { isBrush?: boolean }
  ) {
    return this.service.updateOtaProductBrush(id, body.isBrush === true);
  }
  @Patch('ota-products/:id/settlement')
  @RequirePermissions('performance:update')
  updateOtaProductSettlement(
    @Param('id') id: string,
    @Body() body: { settlementRate?: number; feeRate?: number }
  ) {
    return this.service.updateOtaProductSettlement(
      id,
      body.settlementRate,
      body.feeRate
    );
  }
  @Post('ota-redemptions/:id/brush-product')
  @RequirePermissions('performance:update')
  markRedemptionProductBrush(@Param('id') id: string) {
    return this.service.markRedemptionProductBrush(id);
  }
  @Post('stores/:storeId/performance-split/generate')
  @RequirePermissions('performance:update')
  generatePerformanceSplit(
    @Param('storeId') storeId: string,
    @Body() dto: GenerateV2TargetAllocationsDto,
    @CurrentUserInfo() user: CurrentUser
  ) {
    return this.service.generatePerformanceSplit(storeId, dto, user);
  }
}
