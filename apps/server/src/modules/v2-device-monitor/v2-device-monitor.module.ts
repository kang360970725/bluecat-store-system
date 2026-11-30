import { Module } from '@nestjs/common';
import { DeviceTelemetryStore } from './device-telemetry-store';
import { V2DeviceMonitorController } from './v2-device-monitor.controller';
import { V2DeviceMonitorService } from './v2-device-monitor.service';

@Module({
  controllers: [V2DeviceMonitorController],
  providers: [V2DeviceMonitorService, DeviceTelemetryStore]
})
export class V2DeviceMonitorModule {}
