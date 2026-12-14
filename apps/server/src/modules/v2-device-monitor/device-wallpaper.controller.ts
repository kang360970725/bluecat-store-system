import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { CurrentUser } from '@bluecat/shared';
import type { Response } from 'express';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  DeviceWallpaperService,
  MAX_WALLPAPER_UPLOAD
} from './device-wallpaper.service';

@Controller('v2/device-monitor/wallpapers')
export class DeviceWallpaperController {
  constructor(private readonly wallpapers: DeviceWallpaperService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  assets(@CurrentUserInfo() user: CurrentUser) {
    return this.wallpapers.assets(user);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: MAX_WALLPAPER_UPLOAD, fields: 1 }
    })
  )
  upload(
    @CurrentUserInfo() user: CurrentUser,
    @Body('name') name: unknown,
    @UploadedFile() image?: { buffer: Buffer }
  ) {
    return this.wallpapers.upload(user, name, image?.buffer);
  }

  @Get(':id/preview')
  @UseGuards(JwtAuthGuard)
  async preview(
    @CurrentUserInfo() user: CurrentUser,
    @Param('id') id: string,
    @Res() response: Response
  ) {
    this.sendImage(response, await this.wallpapers.preview(user, id));
  }

  @Post('stores/:storeId/publish')
  @UseGuards(JwtAuthGuard)
  publish(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string,
    @Body() body: unknown
  ) {
    return this.wallpapers.publish(user, storeId, body, false);
  }

  @Post('stores/:storeId/restore')
  @UseGuards(JwtAuthGuard)
  restore(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string,
    @Body() body: unknown
  ) {
    return this.wallpapers.publish(user, storeId, body, true);
  }

  @Get('device/:revision')
  async device(
    @Headers('authorization') auth: string | undefined,
    @Headers('x-bluecat-device') device: string | undefined,
    @Param('revision') revision: string,
    @Res() response: Response
  ) {
    this.sendImage(
      response,
      await this.wallpapers.deviceImage(auth, device, revision)
    );
  }

  @Post('device/:revision/status')
  status(
    @Headers('authorization') auth: string | undefined,
    @Headers('x-bluecat-device') device: string | undefined,
    @Param('revision') revision: string,
    @Body() body: unknown
  ) {
    return this.wallpapers.acknowledge(auth, device, revision, body);
  }

  private sendImage(
    response: Response,
    image: { bytes: Buffer; sha256: string }
  ) {
    response.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-BlueCat-SHA256': image.sha256
    });
    response.type('image/jpeg').send(image.bytes);
  }
}
