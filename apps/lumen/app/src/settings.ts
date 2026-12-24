import { standalone } from './standalone';
import { DEFAULT_METHOD, methods } from './retrieval/types';
import { PAGE_SETTING } from './chat-page/types';
import type { Database } from 'bun:sqlite';
import type { Store } from './db/store';
import { endCloudChoice } from './embeddings/cloud-choice';
import { cloudProvider } from './embeddings/cloud-models';
import { GEMMA } from './embeddings/gemma-config';
import { EMBEDDING_PROVIDERS } from './embeddings/config';
import { OPENING_SETTING } from './generate/opening';
import { LumenError } from './errors';
import { NO_MODEL } from './local-ai/catalog';
import { DEFAULT_RETENTION_DAYS } from './logs/logger';
import { redactStoredText } from './secrets/redact';
import { DAILY } from './web/types';

const optionalName = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= 200 && value === redactStoredText(value));

const boolean = (value: unknown): value is boolean => typeof value === 'boolean';

const definitions = {
  'retrieval.method': { initial: DEFAULT_METHOD, valid: (value: unknown) => methods.some(method => method === value) },
  'default.generate.provider': { initial: null, valid: optionalName },
  'default.generate.model': { initial: null, valid: optionalName },
  'default.ask.provider': { initial: null, valid: optionalName },
  'default.ask.model': { initial: null, valid: optionalName },
  // Without a value these use the model for questions.
  'default.suggest.provider': { initial: null, valid: optionalName },
  'default.suggest.model': { initial: null, valid: optionalName },
  'default.connect.provider': { initial: null, valid: optionalName },
  'default.connect.model': { initial: null, valid: optionalName },
  'embeddings.provider': { initial: standalone ? 'off' : 'builtin', valid: (value: unknown) => (!standalone || value !== 'builtin') && EMBEDDING_PROVIDERS.some((item) => item === value) },
  'embeddings.model': { initial: '', valid: (value: unknown) => typeof value === 'string' && optionalName(value) },
  [PAGE_SETTING]: { initial: true, valid: boolean },
  [OPENING_SETTING]: { initial: true, valid: boolean },
  'ui.density': { initial: 'comfortable', valid: (value: unknown) => value === 'comfortable' || value === 'compact' },
  'updates.channel': { initial: 'main', valid: (value: unknown) => value === 'main' },
  'updates.autoCheck': { initial: false, valid: boolean },
  'logs.retentionDays': {
    initial: DEFAULT_RETENTION_DAYS,
    valid: (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 365,
  },
  'logs.verbose': { initial: false, valid: boolean },
  // Nothing goes to the web until a person turns it on.
  'web.enabled': { initial: false, valid: boolean },
  'web.dailyCredits': { initial: DAILY.initial as number, valid: (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= DAILY.least && value <= DAILY.most },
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

/** How often each setting was saved while Lumen runs. Choosing the same value again is a choice too, and the value cannot show it. */
const saves = new WeakMap<Database, Map<string, number>>();

export const timesSaved = (store: Store, key: string) => saves.get(store.holderOf(key))?.get(key) ?? 0;

const ASKED = 'default.ask.provider';
const NONE = 'none for questions';
/** How often None was chosen for questions while Lumen runs. It stops what waits, also when a model is chosen again after it. */
export const timesNone = (store: Store) => saves.get(store.holderOf(ASKED))?.get(NONE) ?? 0;

const KEPT_APART = { 'default.suggest.provider': null, 'default.suggest.model': null, 'default.connect.provider': null, 'default.connect.model': null };

export function setSettings(store: Store, values: unknown) {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new LumenError('invalid_setting');
  }
  // None for questions also takes back the models kept for work that otherwise uses that one.
  const none = (values as Record<string, unknown>)['default.ask.provider'] === NO_MODEL;
  const changes = Object.entries({ ...(none && KEPT_APART), ...values });
  for (const [key, value] of changes) {
    if (key === 'privacy.telemetry' && value === true) {
      throw new LumenError('telemetry_disabled', 400, 'Lumen does not collect telemetry.');
    }
    // A model on the internet is chosen with a confirmation, on its own route.
    if (key === 'embeddings.provider' && cloudProvider(value)) throw new LumenError('embeddings_consent_required', 409);
    if (!Object.hasOwn(definitions, key) || !definitions[key as SettingKey].valid(value)) {
      throw new LumenError('invalid_setting');
    }
  }
  store.settingsTogether(() => {
    for (const [key, value] of changes) store.setSetting(key, value === null ? null : String(value));
    if (changes.some(([key]) => key === 'embeddings.provider' || key === 'embeddings.model')) endCloudChoice(store);
  });
  for (const key of [...changes.map(([key]) => key), ...(none ? [NONE] : [])]) {
    const holder = store.holderOf(key === NONE ? ASKED : key);
    const counts = saves.get(holder) ?? new Map<string, number>();
    saves.set(holder, counts.set(key, (counts.get(key) ?? 0) + 1));
  }
}
