import { ForbiddenException } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityManager } from 'typeorm';
import {
  applyPlanOverrides,
  planDefinition,
} from '../businesses/plans/plans.js';
import { assertImageRoom, assertProductRoom } from './catalog-limits.js';

function manager(plan: 'basic' | 'advanced', items: number) {
  return {
    findOne: () =>
      Promise.resolve({
        plan,
        trialEndsAt: new Date(Date.now() + 86_400_000),
        paidUntil: null,
      }),
    count: () => Promise.resolve(items),
  } as unknown as EntityManager;
}

describe('límites del catálogo', () => {
  afterEach(() => applyPlanOverrides([]));

  it('sin límite de productos, siempre cabe', async () => {
    await expect(
      assertProductRoom(manager('basic', 5000), 'b1'),
    ).resolves.toBeUndefined();
  });

  it('con límite, no deja pasar de él', async () => {
    applyPlanOverrides([
      { plan: 'basic', monthlyPrice: 0, maxProducts: 10, maxImagesPerItem: 3 },
    ]);
    await expect(
      assertProductRoom(manager('basic', 9), 'b1'),
    ).resolves.toBeUndefined();
    await expect(
      assertProductRoom(manager('basic', 10), 'b1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      assertProductRoom(manager('basic', 5), 'b1', 6),
    ).rejects.toThrow(/queda espacio para 5/);
  });

  it('el límite es el del plan vigente', async () => {
    applyPlanOverrides([
      { plan: 'basic', monthlyPrice: 0, maxProducts: 10, maxImagesPerItem: 3 },
      {
        plan: 'advanced',
        monthlyPrice: 25_000,
        maxProducts: 100,
        maxImagesPerItem: 8,
      },
    ]);
    await expect(
      assertProductRoom(manager('advanced', 50), 'b1'),
    ).resolves.toBeUndefined();
  });

  it('fotos: no deja agregar sobre el límite, pero sí quitar si ya tenía más', () => {
    applyPlanOverrides([
      {
        plan: 'basic',
        monthlyPrice: 0,
        maxProducts: null,
        maxImagesPerItem: 3,
      },
    ]);
    const plan = planDefinition('basic');
    expect(() => assertImageRoom(plan, 3)).not.toThrow();
    expect(() => assertImageRoom(plan, 4)).toThrow(/hasta 3 fotos/);
    expect(() => assertImageRoom(plan, 5, 6)).not.toThrow();
    expect(() => assertImageRoom(plan, 7, 6)).toThrow();
  });
});

describe('applyPlanOverrides', () => {
  afterEach(() => applyPlanOverrides([]));

  it('cambia precio y límites; Básico siempre es gratis; vacío vuelve a los del código', () => {
    const before = planDefinition('pro').monthlyPrice;
    applyPlanOverrides([
      {
        plan: 'pro',
        monthlyPrice: 39_900,
        maxProducts: 500,
        maxImagesPerItem: 12,
      },
      {
        plan: 'basic',
        monthlyPrice: 9_999,
        maxProducts: 20,
        maxImagesPerItem: 2,
      },
    ]);
    expect(planDefinition('pro')).toMatchObject({
      monthlyPrice: 39_900,
      maxProducts: 500,
      maxImagesPerItem: 12,
    });
    expect(planDefinition('basic').monthlyPrice).toBe(0);
    expect(planDefinition('basic').highlights.at(-1)).toBe(
      'Hasta 20 productos con 2 fotos cada uno',
    );
    applyPlanOverrides([]);
    expect(planDefinition('pro').monthlyPrice).toBe(before);
    expect(planDefinition('pro').maxProducts).toBeNull();
    expect(planDefinition('basic').highlights.at(-1)).not.toMatch(
      /productos con/,
    );
  });
});
