import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  applyPlanOverrides,
  basePlanDefinition,
  PLAN_DEFINITIONS,
  PLANS,
  planDefinition,
  type Plan,
} from '../businesses/plans/plans.js';
import { User } from '../users/entities/user.entity.js';
import {
  MIN_PLAN_PRICE,
  type UpdatePlanSettingsDto,
} from './dto/update-plan-settings.dto.js';
import { PlanSetting } from './plan-setting.entity.js';

/** Cada cuánto se releen los ajustes, por si hay varias instancias de la API. */
const REFRESH_MS = 60_000;

/**
 * Precio, límite de productos y fotos por producto de cada plan. Los
 * guardados en `plan_settings` reemplazan los del código (plans.ts) en
 * memoria: planDefinition() devuelve siempre los vigentes.
 */
@Injectable()
export class PlanSettingsService implements OnModuleInit {
  private readonly logger = new Logger(PlanSettingsService.name);

  constructor(
    @InjectRepository(PlanSetting)
    private readonly settings: Repository<PlanSetting>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async onModuleInit() {
    await this.refresh();
  }

  @Interval(REFRESH_MS)
  async refresh(): Promise<void> {
    try {
      const rows = await this.settings.find();
      applyPlanOverrides(rows);
    } catch (error) {
      // Sin la tabla (primer arranque) o sin base: siguen los valores vigentes.
      this.logger.warn(
        `No se pudieron leer los ajustes de los planes: ${(error as Error).message}`,
      );
    }
  }

  async list() {
    const rows = await this.settings.find();
    const editors = await this.users.findBy({
      id: In(rows.map((r) => r.updatedBy).filter((id): id is string => !!id)),
    });
    const editorName = new Map(editors.map((u) => [u.id, u.name]));
    return PLAN_DEFINITIONS.map((p) => {
      const row = rows.find((r) => r.plan === p.id);
      const base = basePlanDefinition(p.id);
      return {
        id: p.id,
        name: p.name,
        monthlyPrice: p.monthlyPrice,
        maxProducts: p.maxProducts,
        maxImagesPerItem: p.maxImagesPerItem,
        trialDays: p.trialDays,
        highlights: p.highlights,
        /** Valores del código, para "volver a los de siempre". */
        defaults: {
          monthlyPrice: base.monthlyPrice,
          maxProducts: base.maxProducts,
          maxImagesPerItem: base.maxImagesPerItem,
        },
        customized: Boolean(row),
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row?.updatedBy
          ? (editorName.get(row.updatedBy) ?? null)
          : null,
      };
    });
  }

  async update(plan: string, dto: UpdatePlanSettingsDto, actorId: string) {
    const id = this.planOrFail(plan);
    const monthlyPrice = id === 'basic' ? 0 : dto.monthlyPrice;
    if (id !== 'basic' && monthlyPrice < MIN_PLAN_PRICE) {
      throw new BadRequestException(
        `Un plan de pago cuesta al menos $${MIN_PLAN_PRICE.toLocaleString('es-CO')}. Para regalarlo, usa el plan Básico.`,
      );
    }
    const before = planDefinition(id);
    await this.settings.save(
      this.settings.create({
        plan: id,
        monthlyPrice,
        maxProducts: dto.maxProducts,
        maxImagesPerItem: dto.maxImagesPerItem,
        updatedBy: actorId,
      }),
    );
    await this.refresh();
    const after = planDefinition(id);
    this.logger.log(
      `Plan ${after.name} por ${actorId}: precio ${before.monthlyPrice} → ${after.monthlyPrice}, productos ${before.maxProducts ?? '∞'} → ${after.maxProducts ?? '∞'}, fotos ${before.maxImagesPerItem} → ${after.maxImagesPerItem}.`,
    );
    return this.list();
  }

  /** Vuelve a los valores del código. */
  async reset(plan: string, actorId: string) {
    const id = this.planOrFail(plan);
    await this.settings.delete({ plan: id });
    await this.refresh();
    this.logger.log(
      `Plan ${id}: vuelve a los valores de siempre, por ${actorId}.`,
    );
    return this.list();
  }

  private planOrFail(plan: string): Plan {
    if (!(PLANS as readonly string[]).includes(plan)) {
      throw new NotFoundException('Plan no encontrado.');
    }
    return plan as Plan;
  }
}
