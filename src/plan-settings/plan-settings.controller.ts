import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { PlatformRoles } from '../auth/decorators/platform-roles.decorator.js';
import type { User } from '../users/entities/user.entity.js';
import { PlatformRole } from '../users/platform-role.enum.js';
import { UpdatePlanSettingsDto } from './dto/update-plan-settings.dto.js';
import { PlanSettingsService } from './plan-settings.service.js';

/** Precio y límites de los planes. Solo el equipo de viitri. */
@PlatformRoles(PlatformRole.SuperAdmin)
@Controller('admin/plans')
export class PlanSettingsController {
  constructor(private readonly plans: PlanSettingsService) {}

  @Get()
  list() {
    return this.plans.list();
  }

  @Put(':plan')
  update(
    @CurrentUser() actor: User,
    @Param('plan') plan: string,
    @Body() dto: UpdatePlanSettingsDto,
  ) {
    return this.plans.update(plan, dto, actor.id);
  }

  @Delete(':plan')
  reset(@CurrentUser() actor: User, @Param('plan') plan: string) {
    return this.plans.reset(plan, actor.id);
  }
}
