import {
  Controller,
  Get,
  Header,
  Module,
  Param,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CurrentUser } from '@bluecat/shared';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HandoverContextService } from './handover-context.service';

@ApiTags('v2-handover')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('v2/handover')
export class HandoverController {
  constructor(private readonly context: HandoverContextService) {}

  @Get('stores/:storeId/context')
  @Header('Cache-Control', 'no-store')
  contextForEmployee(
    @CurrentUserInfo() user: CurrentUser,
    @Param('storeId') storeId: string
  ) {
    return this.context.forEmployee(user, storeId);
  }
}

@Module({
  controllers: [HandoverController],
  providers: [HandoverContextService]
})
export class V2HandoverModule {}
