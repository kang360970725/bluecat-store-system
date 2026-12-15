import { Module } from '@nestjs/common';
import {
  LearningBankAdminGuard,
  LearningBankController
} from './learning-bank.controller';

@Module({
  controllers: [LearningBankController],
  providers: [LearningBankAdminGuard]
})
export class LearningBankModule {}
