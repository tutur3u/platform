import { standalone } from './standalone';
import { methods } from './retrieval/types';
import type { Store } from './db/store';
import { GEMMA } from './embeddings/gemma-config';
import { EMBEDDING_PROVIDERS } from './embeddings/config';
import { LumenError } from './errors';
import { DEFAULT_RETENTION_DAYS } from './logs/logger';
import { redactStoredText } from './secrets/redact';

const optionalName = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= 200 && value === redactStoredText(value));

const boolean = (value: unknown): value is boolean => typeof value === 'boolean';

const definitions = {
  'retrieval.method': { initial: 'classic', valid: (value: unknown) => methods.some(method => method === value) },
  'default.generate.provider': { initial: null, valid: optionalName },
  'default.generate.model': { initial: null, valid: optionalName },
  'default.ask.provider': { initial: null, valid: optionalName },
  'default.ask.model': { initial: null, valid: optionalName },
  'embeddings.provider': { initial: standalone ? 'off' : 'builtin', valid: (value: unknown) => (!standalone || value !== 'builtin') && EMBEDDING_PROVIDERS.some((item) => item === value) },
  'embeddings.model': { initial: '', valid: (value: unknown) => typeof value === 'string' && optionalName(value) },
  'ui.density': { initial: 'comfortable', valid: (value: unknown) => value === 'comfortable' || value === 'compact' },
  'updates.channel': { initial: 'main', valid: (value: unknown) => value === 'main' },
  'updates.autoCheck': { initial: false, valid: boolean },
  'logs.retentionDays': {
    initial: DEFAULT_RETENTION_DAYS,
    valid: (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 365,
  },
  'logs.verbose': { initial: false, valid: boolean },
  'privacy.telemetry': { initial: false, valid: (value: unknown) => value === false },
} as const;

type SettingKey = keyof typeof definitions;

export function settingValues(store: Store) {
  const values = Object.fromEntries(Object.keys(definitions).map((key) => {
    const definition = definitions[key as SettingKey];
    const raw = store.getSetting(key);
    let value: unknown = raw;
    if (raw !== null && typeof definition.initial === 'boolean') value = raw === 'true' ? true : raw === 'false' ? false : raw;
    if (raw !== null && typeof definition.initial === 'number') value = Number(raw);
    return [key, raw !== null && definition.valid(value) ? value : definition.initial];
  }));
  if (values['embeddings.provider'] === 'builtin') values['embeddings.model'] = GEMMA.model;
  return values;
}

export function setSettings(store: Store, values: unknown) {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new LumenError('invalid_setting');
  }
  const changes = Object.entries(values);
  for (const [key, value] of changes) {
    if (key === 'privacy.telemetry' && value === true) {
      throw new LumenError('telemetry_disabled', 400, 'Lumen does not collect telemetry.');
    }
    if (!Object.hasOwn(definitions, key) || !definitions[key as SettingKey].valid(value)) {
      throw new LumenError('invalid_setting');
    }
  }
  store.db.transaction(() => {
    for (const [key, value] of changes) store.setSetting(key, value === null ? null : String(value));
  })();
}
