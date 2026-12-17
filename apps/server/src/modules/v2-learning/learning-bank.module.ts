import { EmployeeLearningController } from './employee-learning.controller';
import { Module } from '@nestjs/common';
import {
  LearningBankAdminGuard,
  LearningBankController
} from './learning-bank.controller';

@Module({
  controllers: [LearningBankController, EmployeeLearningController],
  providers: [LearningBankAdminGuard]
})
export class LearningBankModule {}
