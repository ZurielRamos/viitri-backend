import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity.js';
import { PlanSetting } from './plan-setting.entity.js';
import { PlanSettingsController } from './plan-settings.controller.js';
import { PlanSettingsService } from './plan-settings.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([PlanSetting, User])],
  controllers: [PlanSettingsController],
  providers: [PlanSettingsService],
})
export class PlanSettingsModule {}
