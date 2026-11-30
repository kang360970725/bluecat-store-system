import { Module } from '@nestjs/common';
import { V2DeviceMonitorController } from './v2-device-monitor.controller';
import { V2DeviceMonitorService } from './v2-device-monitor.service';

@Module({
  controllers: [V2DeviceMonitorController],
  providers: [V2DeviceMonitorService]
})
export class V2DeviceMonitorModule {}
