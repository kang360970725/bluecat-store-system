import { EmployeeLearningController } from './employee-learning.controller';
import { ConfigModule } from '@nestjs/config';
import { TaskEvidenceObjectStorage } from '../v2-operational-tasks/task-evidence-storage';
import { LearningMediaService } from './learning-media.service';
import { Module } from '@nestjs/common';
import {
  LearningBankAdminGuard,
  LearningBankController
} from './learning-bank.controller';

@Module({
  imports: [ConfigModule],
  controllers: [LearningBankController, EmployeeLearningController],
  providers: [
    LearningBankAdminGuard,
    LearningMediaService,
    TaskEvidenceObjectStorage
  ]
})
export class LearningBankModule {}
