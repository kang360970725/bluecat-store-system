import { AccountAdminService } from './account-admin.service';
import { Module } from '@nestjs/common';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { V2OperationsModule } from '../v2-operations/v2-operations.module';
import { HardwareLibraryController } from './hardware-library.controller';
import { HardwareLibraryService } from './hardware-library.service';
import { StoreMachineLayoutController } from './store-machine-layout.controller';
import { StoreMachineLayoutService } from './store-machine-layout.service';
import { V2MasterDataController } from './v2-master-data.controller';
import { V2MasterDataService } from './v2-master-data.service';

@Module({
  imports: [V2OperationsModule],
  controllers: [V2MasterDataController, HardwareLibraryController, StoreMachineLayoutController],
  providers: [AccountAdminService, V2MasterDataService, HardwareLibraryService, StoreMachineLayoutService, PermissionGuard]
})
export class V2MasterDataModule {}
