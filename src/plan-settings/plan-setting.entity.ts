import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { Plan } from '../businesses/plans/plans.js';

/** Precio y límites de un plan, cambiados desde el panel del equipo. */
@Entity({ name: 'plan_settings' })
export class PlanSetting {
  @PrimaryColumn({
    type: 'varchar',
    length: 10,
    primaryKeyConstraintName: 'pk_plan_settings',
  })
  plan: Plan;

  /** Pesos colombianos enteros al mes. */
  @Column({ name: 'monthly_price', type: 'int' })
  monthlyPrice: number;

  /** `null`: sin límite. */
  @Column({ name: 'max_products', type: 'int', nullable: true })
  maxProducts: number | null;

  @Column({ name: 'max_images_per_item', type: 'int' })
  maxImagesPerItem: number;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
