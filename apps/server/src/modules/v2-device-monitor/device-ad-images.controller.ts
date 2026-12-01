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
import { DeviceAnnouncementsService } from './device-announcements.service';
import {
  DeviceWallpaperService,
  MAX_WALLPAPER_UPLOAD
} from './device-wallpaper.service';

@Controller('v2/device-monitor/announcements/images')
export class DeviceAdImagesController {
  constructor(
    private readonly assets: DeviceWallpaperService,
    private readonly announcements: DeviceAnnouncementsService
  ) {}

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
    return this.assets.upload(user, name, image?.buffer, 'device-announcement');
  }

  @Get(':id/preview')
  @UseGuards(JwtAuthGuard)
  async preview(
    @CurrentUserInfo() user: CurrentUser,
    @Param('id') id: string,
    @Res() response: Response
  ) {
    this.send(
      response,
      await this.assets.preview(user, id, 'device-announcement')
    );
  }

  @Get(':id/device')
  async download(
    @Headers('authorization') auth: string | undefined,
    @Headers('x-bluecat-device') device: string | undefined,
    @Param('id') id: string,
    @Res() response: Response
  ) {
    this.send(response, await this.announcements.deviceImage(auth, device, id));
  }

  private send(response: Response, image: { bytes: Buffer; sha256: string }) {
    response.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-BlueCat-SHA256': image.sha256
    });
    response.type('image/jpeg').send(image.bytes);
  }
}
