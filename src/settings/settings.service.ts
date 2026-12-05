import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmtpTransport } from '@nestjs/mail';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { validateEnv } from '../config/env.validation.js';
import {
  activeWompiMode,
  lastEventKey,
  WOMPI_API,
  WOMPI_MODE_LABEL,
  WOMPI_MODES,
  WOMPI_PARTS,
  WOMPI_PREFIX,
  wompiCredentials,
  wompiKey,
  wompiValue,
  type LastWompiEvent,
  type WompiMode,
} from '../billing/wompi-credentials.js';
import { TTL_STORE, type TtlStore } from '../common/ttl-store/ttl-store.js';
import { vapidKeysMatch } from '../push/push.service.js';
import { User } from '../users/entities/user.entity.js';
import { PlatformSetting } from './platform-setting.entity.js';
import { ENV_DEFAULTS } from './settings-bootstrap.js';
import { encryptSetting, settingsKey } from './settings-crypto.js';
import {
  SETTING_GROUPS,
  settingGroup,
  type SettingField,
  type SettingGroup,
} from './settings.registry.js';

const MAX_LENGTH = 4096;
const TEST_TIMEOUT_MS = 10_000;

export type SettingSource = 'panel' | 'env' | null;

export interface TestResult {
  ok: boolean;
  message: string;
}

/** `••••a1b2`: deja reconocer la credencial sin mostrarla. */
function mask(value: string): string {
  return value.length >= 12 ? `••••${value.slice(-4)}` : '••••';
}

/** Credenciales de los servicios, guardadas cifradas y aplicadas sin reiniciar cuando se puede. */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private readonly key: Buffer;
  /** Valor con el que arrancó la API, para saber qué falta reiniciar. */
  private readonly bootValues = new Map<string, string>();

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(PlatformSetting)
    private readonly settings: Repository<PlatformSetting>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @Inject(TTL_STORE) private readonly ttl: TtlStore,
  ) {
    this.key = settingsKey({
      SETTINGS_ENCRYPTION_KEY: config.get<string>('SETTINGS_ENCRYPTION_KEY'),
      JWT_SECRET: config.get<string>('JWT_SECRET'),
      NODE_ENV: config.get<string>('NODE_ENV'),
    });
    for (const group of SETTING_GROUPS) {
      for (const field of group.fields) {
        if (field.restart)
          this.bootValues.set(field.key, this.value(field.key));
      }
    }
  }

  private value(key: string): string {
    return this.config.get<string>(key) ?? '';
  }

  private readonly get = (key: string) => this.value(key) || undefined;

  /** Lo que rige para el campo: en Pagos incluye las llaves antiguas sin ambiente. */
  private effective(field: SettingField): string {
    if (field.key === 'WOMPI_MODE') return activeWompiMode(this.get);
    if (field.environment) {
      const part = WOMPI_PARTS.find(
        (p) => wompiKey(field.environment!, p) === field.key,
      )!;
      return wompiValue(this.get, field.environment, part);
    }
    return this.value(field.key);
  }

  /** Estado de Pagos: el del ambiente en uso, y la URL de eventos con el último aviso de cada ambiente. */
  private async paymentsStatus() {
    const mode = activeWompiMode(this.get);
    const environments = Object.fromEntries(
      WOMPI_MODES.map((m) => {
        const set = WOMPI_PARTS.filter((p) =>
          wompiValue(this.get, m, p),
        ).length;
        return [
          m,
          set === WOMPI_PARTS.length
            ? ('ready' as const)
            : set > 0
              ? ('partial' as const)
              : ('off' as const),
        ];
      }),
    ) as Record<WompiMode, 'ready' | 'partial' | 'off'>;
    const apiUrl = (
      this.value('API_PUBLIC_URL') || 'http://localhost:3000'
    ).replace(/\/+$/, '');
    const host = new URL(apiUrl).hostname;
    const lastEvents = Object.fromEntries(
      await Promise.all(
        WOMPI_MODES.map(async (m) => [
          m,
          await this.ttl
            .mutate<LastWompiEvent, LastWompiEvent | null>(
              lastEventKey(m),
              (c) => ({ result: c }),
            )
            .catch(() => null),
        ]),
      ),
    ) as Record<WompiMode, LastWompiEvent | null>;
    return {
      mode,
      environments,
      status: environments[mode],
      webhook: {
        url: `${apiUrl}/webhooks/wompi`,
        /** Wompi no llega a localhost ni a una IP privada. */
        public:
          !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
            host,
          ) && !host.endsWith('.localhost'),
        lastEvents,
      },
    };
  }

  async list() {
    const rows = await this.settings.find();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const editors = await this.users.findBy({
      id: In([
        ...new Set(rows.map((r) => r.updatedBy).filter(Boolean)),
      ] as string[]),
    });
    const editorName = new Map(editors.map((u) => [u.id, u.name]));

    const groups = await Promise.all(
      SETTING_GROUPS.map(async (group) => {
        const fields = group.fields.map((field) => {
          const row = byKey.get(field.key);
          const value = this.effective(field);
          const source: SettingSource = row ? 'panel' : value ? 'env' : null;
          return {
            ...field,
            isSet: value !== '',
            value: field.secret ? null : value,
            preview: field.secret && value ? mask(value) : null,
            source,
            updatedAt: row?.updatedAt ?? null,
            updatedBy: row?.updatedBy
              ? (editorName.get(row.updatedBy) ?? null)
              : null,
          };
        });
        const setRequired = group.required.filter((k) => this.value(k)).length;
        const payments =
          group.id === 'payments' ? await this.paymentsStatus() : null;
        return {
          id: group.id,
          name: group.name,
          description: group.description,
          docsUrl: group.docsUrl ?? null,
          testable: Boolean(group.testable),
          payments,
          status: payments
            ? payments.status
            : setRequired === group.required.length
              ? ('ready' as const)
              : setRequired > 0
                ? ('partial' as const)
                : ('off' as const),
          fields,
        };
      }),
    );
    return { groups, restartPending: this.restartPending() };
  }

  /** Claves que se leen al arrancar y cambiaron desde entonces. */
  private restartPending(): string[] {
    return [...this.bootValues]
      .filter(([k, v]) => this.value(k) !== v)
      .map(([k]) => k);
  }

  /**
   * `values`: texto para guardar; `null` para borrar lo del panel y volver al
   * `.env`. Las claves que no vienen no cambian.
   */
  async update(
    groupId: string,
    values: Record<string, unknown>,
    actorId: string,
  ) {
    const group = this.groupOrFail(groupId);
    const changes = this.parse(group, values);
    if (!changes.size)
      throw new BadRequestException('No hay cambios para guardar.');

    // Lo que regiría después del cambio: debe pasar la validación del arranque.
    const next = new Map(
      group.fields.map((f) => [f.key, this.value(f.key)] as const),
    );
    for (const [k, v] of changes) next.set(k, v ?? ENV_DEFAULTS.get(k) ?? '');
    this.checkGroup(group, next);
    if (group.id === 'ai') await this.checkModels(changes);
    try {
      validateEnv({ ...process.env, ...Object.fromEntries(next) });
    } catch (error) {
      throw new BadRequestException((error as Error).message.split('\n'));
    }

    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(PlatformSetting);
      const removed = [...changes]
        .filter(([, v]) => v === null)
        .map(([k]) => k);
      if (removed.length) await repo.delete({ key: In(removed) });
      const saved = [...changes].filter(([, v]) => v !== null);
      if (saved.length) {
        await repo.save(
          saved.map(([k, v]) =>
            repo.create({
              key: k,
              value: encryptSetting(v!, this.key),
              updatedBy: actorId,
            }),
          ),
        );
      }
    });

    for (const [k] of changes) this.config.set(k, next.get(k) ?? '');
    this.logger.log(
      `${group.name}: ${[...changes].map(([k, v]) => (v === null ? `${k} (vuelve al .env)` : k)).join(', ')} · por ${actorId}`,
    );
    return this.list();
  }

  /** Valida cada valor según su campo. */
  private parse(
    group: SettingGroup,
    values: Record<string, unknown>,
  ): Map<string, string | null> {
    const fields = new Map(group.fields.map((f) => [f.key, f]));
    const changes = new Map<string, string | null>();
    const errors: string[] = [];
    for (const [key, raw] of Object.entries(values)) {
      const field = fields.get(key);
      if (!field) {
        errors.push(`${key} no pertenece a ${group.name}.`);
        continue;
      }
      if (raw === null) {
        changes.set(key, null);
        continue;
      }
      if (typeof raw !== 'string') {
        errors.push(`${field.label}: debe ser texto.`);
        continue;
      }
      const value = raw.trim();
      const error = this.fieldError(field, value);
      if (error) errors.push(`${field.label}: ${error}`);
      else changes.set(key, value);
    }
    if (errors.length) throw new BadRequestException(errors);
    return changes;
  }

  private fieldError(field: SettingField, value: string): string | null {
    if (value.length > MAX_LENGTH) return 'es demasiado largo.';
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f]/.test(value)) return 'tiene caracteres no permitidos.';
    if (value === '') return null;
    switch (field.type) {
      case 'number': {
        const n = Number(value);
        return Number.isInteger(n) && n >= 1 && n <= 65535
          ? null
          : 'debe ser un puerto entre 1 y 65535.';
      }
      case 'url':
        return /^https?:\/\//.test(value) && URL.canParse(value)
          ? null
          : 'debe ser una URL http(s) válida.';
      case 'select':
        return field.options?.some((o) => o.value === value)
          ? null
          : 'no es una opción válida.';
      default:
        return null;
    }
  }

  /** Reglas entre campos del mismo servicio. */
  private checkGroup(group: SettingGroup, next: Map<string, string>) {
    const get = (k: string) => next.get(k) ?? '';
    if (group.id === 'push') {
      const pub = get('VAPID_PUBLIC_KEY');
      const priv = get('VAPID_PRIVATE_KEY');
      if (Boolean(pub) !== Boolean(priv)) {
        throw new BadRequestException(
          'Las claves VAPID van juntas: pon la pública y la privada del mismo par.',
        );
      }
      if (pub && priv && !vapidKeysMatch(pub, priv)) {
        throw new BadRequestException(
          'La clave privada no corresponde a la pública. Usa las dos del mismo par.',
        );
      }
    }
    if (group.id === 'payments') {
      // Lo que regiría: lo nuevo, y si no, lo vigente (con las llaves antiguas).
      const after = (key: string) =>
        next.has(key) ? next.get(key) || undefined : this.get(key);
      const errors: string[] = [];
      for (const mode of WOMPI_MODES) {
        for (const part of WOMPI_PARTS) {
          const value = wompiValue(after, mode, part);
          const prefix = WOMPI_PREFIX[mode][part];
          if (value && !value.startsWith(prefix)) {
            const field = group.fields.find(
              (f) => f.key === wompiKey(mode, part),
            )!;
            errors.push(
              `${WOMPI_MODE_LABEL[mode]} · ${field.label}: debe empezar por ${prefix}.`,
            );
          }
        }
      }
      // Solo se exige el juego completo al elegir un ambiente, o si el cambio
      // dañaría el que está en uso. Así las llaves se pueden ir guardando de a una.
      const mode = activeWompiMode(after);
      const switching = mode !== activeWompiMode(this.get);
      const wasReady = Boolean(wompiCredentials(this.get, mode));
      if ((switching || wasReady) && !wompiCredentials(after, mode)) {
        errors.push(
          switching
            ? `Para usar ${WOMPI_MODE_LABEL[mode]} faltan llaves: completa las cuatro de ese ambiente.`
            : `${WOMPI_MODE_LABEL[mode]} está en uso: no puedes dejarlo sin una de sus cuatro credenciales.`,
        );
      }
      if (errors.length) throw new BadRequestException(errors);
    }
  }

  /**
   * IDs de modelo de OpenRouter, o `null` si no se pudo consultar (no bloquea
   * guardar). Los que generan imágenes (logos) solo salen con
   * `output_modalities=image`, por eso se piden las dos listas.
   */
  private async openRouterModels(): Promise<Set<string> | null> {
    try {
      const lists = await Promise.all(
        ['', '?output_modalities=image'].map(async (query) => {
          const res = await fetch(
            `https://openrouter.ai/api/v1/models${query}`,
            {
              signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
            },
          );
          if (!res.ok) throw new Error(String(res.status));
          const { data } = (await res.json()) as { data?: { id: string }[] };
          if (!data) throw new Error('sin datos');
          return data.map((m) => m.id);
        }),
      );
      return new Set(lists.flat());
    } catch {
      return null;
    }
  }

  /** Un modelo que OpenRouter no conoce rompe la lectura de cartas y los logos: no se guarda. */
  private async checkModels(changes: Map<string, string | null>) {
    const models = ['OPENROUTER_MODEL', 'LOGO_MODEL']
      .map((k) => [k, changes.get(k)] as const)
      .filter((e): e is readonly [string, string] => Boolean(e[1]));
    if (!models.length) return;
    const known = await this.openRouterModels();
    if (!known) return;
    const unknown = models.filter(([, id]) => !known.has(id));
    if (unknown.length) {
      throw new BadRequestException(
        unknown.map(
          ([, id]) =>
            `OpenRouter no tiene el modelo "${id}". Revisa el nombre en openrouter.ai/models.`,
        ),
      );
    }
  }

  private groupOrFail(id: string): SettingGroup {
    const group = settingGroup(id);
    if (!group) throw new NotFoundException('Servicio no encontrado.');
    return group;
  }

  /** Prueba la conexión con los valores vigentes. */
  async test(groupId: string, environment?: string): Promise<TestResult> {
    this.groupOrFail(groupId);
    try {
      switch (groupId) {
        case 'mail':
          return await this.testMail();
        case 'ai':
          return await this.testOpenRouter();
        case 'payments':
          return await this.testWompi(
            environment === 'sandbox' || environment === 'production'
              ? environment
              : activeWompiMode(this.get),
          );
        default:
          throw new BadRequestException('Este servicio no tiene prueba.');
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      return { ok: false, message: (error as Error).message };
    }
  }

  private async testMail(): Promise<TestResult> {
    const host = this.value('SMTP_HOST');
    if (!host) return { ok: false, message: 'Falta el servidor SMTP.' };
    const port = Number(this.value('SMTP_PORT') || 587);
    const user = this.value('SMTP_USER');
    const pass = this.value('SMTP_PASS');
    const transport = new SmtpTransport({
      host,
      port,
      secure: port === 465,
      ...(user && pass && { auth: { user, pass } }),
    });
    try {
      await transport.verify();
      return {
        ok: true,
        message: `Conectó con ${host}:${port}${user ? ' y aceptó el usuario.' : '.'}`,
      };
    } finally {
      await transport.close().catch(() => undefined);
    }
  }

  private async testOpenRouter(): Promise<TestResult> {
    const apiKey = this.value('OPENROUTER_API_KEY');
    if (!apiKey) return { ok: false, message: 'Falta la API key.' };
    const res = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: 'OpenRouter rechazó la API key.' };
    }
    if (!res.ok)
      return { ok: false, message: `OpenRouter respondió ${res.status}.` };
    const { data } = (await res.json()) as {
      data?: { label?: string; limit_remaining?: number | null };
    };
    const remaining =
      typeof data?.limit_remaining === 'number'
        ? ` Saldo del límite: ${data.limit_remaining.toFixed(2)} USD.`
        : '';
    const known = await this.openRouterModels();
    const unknown = known
      ? ['OPENROUTER_MODEL', 'LOGO_MODEL']
          .map((k) => this.value(k))
          .filter((id) => id && !known.has(id))
      : [];
    if (unknown.length) {
      return {
        ok: false,
        message: `La API key funciona, pero OpenRouter no tiene el modelo ${unknown.map((m) => `"${m}"`).join(' ni ')}. Corrígelo aquí y reinicia la API.`,
      };
    }
    return {
      ok: true,
      message: `La API key funciona (${data?.label ?? 'sin nombre'}).${remaining}`,
    };
  }

  /** La llave pública identifica el comercio; la privada se comprueba con una consulta autenticada. */
  private async testWompi(mode: WompiMode): Promise<TestResult> {
    const label = WOMPI_MODE_LABEL[mode];
    const publicKey = wompiValue(this.get, mode, 'PUBLIC_KEY');
    const privateKey = wompiValue(this.get, mode, 'PRIVATE_KEY');
    if (!publicKey)
      return { ok: false, message: `${label}: falta la llave pública.` };
    const base = WOMPI_API[mode];
    const merchant = await fetch(
      `${base}/merchants/${encodeURIComponent(publicKey)}`,
      {
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      },
    );
    if ([401, 404, 422].includes(merchant.status)) {
      return {
        ok: false,
        message: `${label}: Wompi no reconoce la llave pública.`,
      };
    }
    if (!merchant.ok)
      return {
        ok: false,
        message: `${label}: Wompi respondió ${merchant.status}.`,
      };
    const { data } = (await merchant.json()) as { data?: { name?: string } };
    const name = `${label}: comercio ${data?.name ?? 'encontrado'}.`;
    if (!privateKey)
      return { ok: false, message: `${name} Falta la llave privada.` };
    // Una transacción que no existe: con la llave correcta responde 404; con otra, 401.
    const probe = await fetch(`${base}/transactions/viitri-prueba-de-llave`, {
      headers: { Authorization: `Bearer ${privateKey}` },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (probe.status === 401 || probe.status === 403) {
      return { ok: false, message: `${name} Wompi rechazó la llave privada.` };
    }
    if (probe.status >= 500)
      return {
        ok: false,
        message: `${name} Wompi respondió ${probe.status} con la llave privada.`,
      };
    const missing = (['EVENTS_SECRET', 'INTEGRITY_SECRET'] as const).filter(
      (p) => !wompiValue(this.get, mode, p),
    );
    return {
      ok: missing.length === 0,
      message:
        `${name} La llave privada funciona.` +
        (missing.length
          ? ' Faltan los secretos de eventos o de integridad.'
          : ' Los secretos se comprueban con el primer pago y el primer evento.'),
    };
  }
}
