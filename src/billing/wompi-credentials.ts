import type { WompiConfig } from './wompi.js';

/**
 * Wompi tiene dos ambientes con llaves distintas. Se guardan las dos y
 * WOMPI_MODE dice cuál se usa: así se pasa de pruebas a producción (o se
 * vuelve) sin perder ninguna.
 *
 * Compatibilidad: si no hay llaves por ambiente, se usan WOMPI_PUBLIC_KEY,
 * WOMPI_INTEGRITY_SECRET y WOMPI_EVENTS_SECRET del `.env`, en el ambiente
 * que indica el prefijo de la llave pública.
 */
export const WOMPI_MODES = ['sandbox', 'production'] as const;
export type WompiMode = (typeof WOMPI_MODES)[number];

/** Las cuatro credenciales de cada ambiente, en el orden del Dashboard de Wompi. */
export const WOMPI_PARTS = [
  'PUBLIC_KEY',
  'PRIVATE_KEY',
  'EVENTS_SECRET',
  'INTEGRITY_SECRET',
] as const;
export type WompiPart = (typeof WOMPI_PARTS)[number];

/** Prefijo de cada llave según el ambiente, como las entrega Wompi. */
export const WOMPI_PREFIX: Record<WompiMode, Record<WompiPart, string>> = {
  sandbox: {
    PUBLIC_KEY: 'pub_test_',
    PRIVATE_KEY: 'prv_test_',
    INTEGRITY_SECRET: 'test_integrity_',
    EVENTS_SECRET: 'test_events_',
  },
  production: {
    PUBLIC_KEY: 'pub_prod_',
    PRIVATE_KEY: 'prv_prod_',
    INTEGRITY_SECRET: 'prod_integrity_',
    EVENTS_SECRET: 'prod_events_',
  },
};

export const WOMPI_MODE_LABEL: Record<WompiMode, string> = {
  sandbox: 'Sandbox',
  production: 'Producción',
};

type Get = (key: string) => string | undefined;

/** WOMPI_SANDBOX_PUBLIC_KEY, WOMPI_PRODUCTION_EVENTS_SECRET… */
export const wompiKey = (mode: WompiMode, part: WompiPart) =>
  `WOMPI_${mode.toUpperCase()}_${part}`;

/** Ambiente de las llaves antiguas (sin ambiente en el nombre), si las hay. */
function legacyMode(get: Get): WompiMode | null {
  const key = get('WOMPI_PUBLIC_KEY');
  if (!key) return null;
  return key.startsWith(WOMPI_PREFIX.sandbox.PUBLIC_KEY)
    ? 'sandbox'
    : 'production';
}

/** El valor de una llave en un ambiente, con la compatibilidad de las antiguas. */
export function wompiValue(get: Get, mode: WompiMode, part: WompiPart): string {
  return (
    get(wompiKey(mode, part)) ||
    (legacyMode(get) === mode ? get(`WOMPI_${part}`) : undefined) ||
    ''
  );
}

/** Ambiente en uso. Sin WOMPI_MODE: el de las llaves antiguas, o Sandbox. */
export function activeWompiMode(get: Get): WompiMode {
  const mode = get('WOMPI_MODE');
  if (mode === 'sandbox' || mode === 'production') return mode;
  return legacyMode(get) ?? 'sandbox';
}

/** Las cuatro credenciales del ambiente, o `null` si falta alguna. */
export function wompiCredentials(
  get: Get,
  mode: WompiMode,
): WompiConfig | null {
  const [publicKey, privateKey, eventsSecret, integritySecret] =
    WOMPI_PARTS.map((part) => wompiValue(get, mode, part));
  if (!publicKey || !privateKey || !integritySecret || !eventsSecret)
    return null;
  return {
    publicKey,
    privateKey,
    integritySecret,
    eventsSecret,
    environment: mode === 'sandbox' ? 'test' : 'prod',
  };
}

/** URL base del API de Wompi en cada ambiente. */
export const WOMPI_API: Record<WompiMode, string> = {
  sandbox: 'https://sandbox.wompi.co/v1',
  production: 'https://production.wompi.co/v1',
};

/** Último evento recibido de cada ambiente (para ver en el panel que la URL de eventos funciona). */
export const lastEventKey = (mode: WompiMode) => `wompi:last-event:${mode}`;
export interface LastWompiEvent {
  at: string;
  event: string;
  reference: string | null;
  status: string | null;
  /** Se ignoró porque llegó de un ambiente que no está en uso. */
  ignored: boolean;
}

/** Ambiente de un evento de Wompi (`test` o `prod`). */
export function eventMode(environment: string): WompiMode | null {
  if (environment === 'test') return 'sandbox';
  if (environment === 'prod') return 'production';
  return null;
}
