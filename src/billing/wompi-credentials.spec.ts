import { describe, expect, it } from 'vitest';
import { activeWompiMode, wompiCredentials } from './wompi-credentials.js';

const getter = (env: Record<string, string>) => (k: string) => env[k];

describe('wompi-credentials', () => {
  const both = {
    WOMPI_SANDBOX_PUBLIC_KEY: 'pub_test_1',
    WOMPI_SANDBOX_PRIVATE_KEY: 'prv_test_1',
    WOMPI_SANDBOX_INTEGRITY_SECRET: 'test_integrity_1',
    WOMPI_SANDBOX_EVENTS_SECRET: 'test_events_1',
    WOMPI_PRODUCTION_PUBLIC_KEY: 'pub_prod_2',
    WOMPI_PRODUCTION_PRIVATE_KEY: 'prv_prod_2',
    WOMPI_PRODUCTION_INTEGRITY_SECRET: 'prod_integrity_2',
    WOMPI_PRODUCTION_EVENTS_SECRET: 'prod_events_2',
  };

  it('WOMPI_MODE elige el juego de llaves', () => {
    const get = getter({ ...both, WOMPI_MODE: 'production' });
    expect(activeWompiMode(get)).toBe('production');
    expect(wompiCredentials(get, 'production')).toMatchObject({
      publicKey: 'pub_prod_2',
      environment: 'prod',
    });
    expect(wompiCredentials(get, 'sandbox')).toMatchObject({
      publicKey: 'pub_test_1',
      environment: 'test',
    });
  });

  it('sin WOMPI_MODE usa Sandbox', () => {
    expect(activeWompiMode(getter(both))).toBe('sandbox');
  });

  it('las llaves antiguas del .env siguen funcionando en su ambiente', () => {
    const get = getter({
      WOMPI_PUBLIC_KEY: 'pub_prod_x',
      WOMPI_PRIVATE_KEY: 'prv_prod_x',
      WOMPI_INTEGRITY_SECRET: 'prod_integrity_x',
      WOMPI_EVENTS_SECRET: 'prod_events_x',
    });
    expect(activeWompiMode(get)).toBe('production');
    expect(wompiCredentials(get, 'production')?.publicKey).toBe('pub_prod_x');
    expect(wompiCredentials(get, 'sandbox')).toBeNull();
  });

  it('con una llave faltante no hay credenciales', () => {
    const { WOMPI_SANDBOX_EVENTS_SECRET: _, ...partial } = both;
    expect(wompiCredentials(getter(partial), 'sandbox')).toBeNull();
  });
});
