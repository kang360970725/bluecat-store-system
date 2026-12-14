import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards
} from '@nestjs/common';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DeviceAnnouncementsService } from './device-announcements.service';
import { V2DeviceMonitorService } from './v2-device-monitor.service';

@Controller('v2/device-monitor')
export class V2DeviceMonitorController {
  constructor(
    private readonly monitor: V2DeviceMonitorService,
    private readonly announcements: DeviceAnnouncementsService
  ) {}

  @Get('stores/:storeId/announcements')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  announcementsForStore(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string
  ) {
    return this.announcements.get(user, storeId);
  }

  @Put('stores/:storeId/announcements')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  saveAnnouncements(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string,
    @Body() body: unknown
  ) {
    return this.announcements.save(user, storeId, body);
  }

  @Get('retention-status')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  retentionStatus(@CurrentUserInfo() user: CurrentUser) {
    return this.monitor.retentionStatus(user);
  }

  @Get('stores')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  stores(@CurrentUserInfo() user: CurrentUser) {
    return this.monitor.stores(user);
  }

  @Post('stores/:storeId/pair')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  pair(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string,
    @Body() body: unknown
  ) {
    return this.monitor.pair(user, storeId, body);
  }

  @Get('terminals/:id/points')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  points(
    @CurrentUserInfo() user: CurrentUser,
    @Param('id') id: string,
    @Query('capture') capture?: string,
    @Query('range') range?: string
  ) {
    return this.monitor.points(user, id, capture, range);
  }

  @Post('terminals/:id/diagnostic')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  diagnostic(@CurrentUserInfo() user: CurrentUser, @Param('id') id: string) {
    return this.monitor.diagnostic(user, id);
  }

  @Post('terminals/:id/stop')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  stop(@CurrentUserInfo() user: CurrentUser, @Param('id') id: string) {
    return this.monitor.stop(user, id, false);
  }

  @Post('terminals/:id/revoke')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  revoke(@CurrentUserInfo() user: CurrentUser, @Param('id') id: string) {
    return this.monitor.stop(user, id, true);
  }

  @Post('ingest')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  ingest(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown
  ) {
    return this.monitor.ingest(authorization, body);
  }
}
