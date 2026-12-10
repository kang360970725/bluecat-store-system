import { Module } from '@nestjs/common';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { HardwareLibraryController } from './hardware-library.controller';
import { HardwareLibraryService } from './hardware-library.service';
import { V2MasterDataController } from './v2-master-data.controller';
import { V2MasterDataService } from './v2-master-data.service';

@Module({
  controllers: [V2MasterDataController, HardwareLibraryController],
  providers: [V2MasterDataService, HardwareLibraryService, PermissionGuard]
})
export class V2MasterDataModule {}
