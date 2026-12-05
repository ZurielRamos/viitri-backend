import { IsInt, Max, Min, ValidateIf } from 'class-validator';
import { MAX_IMAGES_PER_ITEM } from '../../businesses/plans/plans.js';

/** Tope de precio: evita un cero de más por error. */
export const MAX_PLAN_PRICE = 5_000_000;
/** Precio mínimo de un plan de pago (Wompi no cobra montos muy bajos). */
export const MIN_PLAN_PRICE = 1_000;
export const MAX_PRODUCTS_LIMIT = 100_000;

export class UpdatePlanSettingsDto {
  /** En pesos enteros. En Básico se ignora: siempre es gratis. */
  @IsInt({ message: 'El precio debe ser un número entero, sin centavos.' })
  @Min(0)
  @Max(MAX_PLAN_PRICE, { message: 'El precio es demasiado alto.' })
  monthlyPrice: number;

  /** `null`: sin límite. */
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: 'El límite de productos debe ser un número entero.' })
  @Min(1, { message: 'El límite de productos debe ser al menos 1.' })
  @Max(MAX_PRODUCTS_LIMIT)
  maxProducts: number | null;

  @IsInt({ message: 'Las fotos por producto deben ser un número entero.' })
  @Min(1, { message: 'Cada producto debe poder tener al menos 1 foto.' })
  @Max(MAX_IMAGES_PER_ITEM, {
    message: `Cada producto puede tener hasta ${MAX_IMAGES_PER_ITEM} fotos.`,
  })
  maxImagesPerItem: number;
}
