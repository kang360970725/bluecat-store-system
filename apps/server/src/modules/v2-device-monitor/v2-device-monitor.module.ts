import { DeviceAdImagesController } from './device-ad-images.controller';
import { DeviceAnnouncementsService } from './device-announcements.service';
import { TaskEvidenceObjectStorage } from '../v2-operational-tasks/task-evidence-storage';
import { DeviceWallpaperController } from './device-wallpaper.controller';
import { DeviceWallpaperService } from './device-wallpaper.service';
import { Module } from '@nestjs/common';
import { DeviceTelemetryStore } from './device-telemetry-store';
import { V2DeviceMonitorController } from './v2-device-monitor.controller';
import { V2DeviceMonitorService } from './v2-device-monitor.service';

@Module({
  controllers: [
    V2DeviceMonitorController,
    DeviceWallpaperController,
    DeviceAdImagesController
  ],
  providers: [
    V2DeviceMonitorService,
    DeviceTelemetryStore,
    DeviceWallpaperService,
    DeviceAnnouncementsService,
    TaskEvidenceObjectStorage
  ]
})
export class V2DeviceMonitorModule {}
