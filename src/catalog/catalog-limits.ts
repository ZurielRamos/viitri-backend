import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Business } from '../businesses/entities/business.entity.js';
import {
  effectivePlan,
  planDefinition,
  type PlanDefinition,
} from '../businesses/plans/plans.js';
import { Item } from './entities/item.entity.js';

/** El plan que rige hoy para el negocio (Avanzado y Pro vencidos rigen como Básico). */
export async function currentPlan(
  manager: EntityManager,
  businessId: string,
  lock = false,
): Promise<PlanDefinition> {
  const business = await manager.findOne(Business, {
    where: { id: businessId },
    ...(lock && { lock: { mode: 'pessimistic_write' as const } }),
  });
  if (!business) throw new ForbiddenException('Negocio no encontrado.');
  return planDefinition(effectivePlan(business));
}

/** Productos del negocio que cuentan para el límite: todos los no borrados. */
export function countItems(manager: EntityManager, businessId: string) {
  return manager.count(Item, { where: { businessId } });
}

const productos = (n: number) => `${n} ${n === 1 ? 'producto' : 'productos'}`;

/**
 * Cabe `adding` productos más en el plan. Con `lock`, bloquea el negocio
 * hasta el fin de la transacción: dos altas a la vez no pasan el límite.
 */
export async function assertProductRoom(
  manager: EntityManager,
  businessId: string,
  adding = 1,
  lock = true,
): Promise<void> {
  const plan = await currentPlan(manager, businessId, lock);
  if (plan.maxProducts === null) return;
  const used = await countItems(manager, businessId);
  if (used + adding <= plan.maxProducts) return;
  const left = Math.max(0, plan.maxProducts - used);
  throw new ForbiddenException(
    adding === 1
      ? `Tu plan ${plan.name} permite hasta ${productos(plan.maxProducts)} y ya los tienes. Mejora tu plan o borra alguno para agregar otro.`
      : `Vas a agregar ${productos(adding)}, pero tu plan ${plan.name} permite hasta ${productos(plan.maxProducts)} y solo te ${left === 1 ? 'queda espacio para 1' : `queda espacio para ${left}`}. Quita algunos o mejora tu plan.`,
  );
}

/**
 * Las fotos caben en el plan. Si el producto ya tenía más (porque el plan
 * bajó), se puede editar y quitar fotos, pero no agregar.
 */
export function assertImageRoom(
  plan: PlanDefinition,
  next: number,
  previous = 0,
): void {
  if (next <= plan.maxImagesPerItem || next <= previous) return;
  throw new ForbiddenException(
    `Tu plan ${plan.name} permite hasta ${plan.maxImagesPerItem} ${plan.maxImagesPerItem === 1 ? 'foto' : 'fotos'} por producto.`,
  );
}
