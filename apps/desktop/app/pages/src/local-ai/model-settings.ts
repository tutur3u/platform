import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { INSTRUCTIONS_LENGTH, LOAD_SETTINGS, type LoadSettings, type ModelSettings, RANGES, REASONING } from './model-options';

const key = (provider: string, model: string) => `local.${provider}.model.${model}`;

function valid(name: string, value: unknown): value is number | string {
  if (name === 'reasoning') return REASONING.some((level) => level === value);
  if (name === 'instructions') return typeof value === 'string' && value.length <= INSTRUCTIONS_LENGTH && value === redactStoredText(value);
  if (!Object.hasOwn(RANGES, name) || typeof value !== 'number' || !Number.isFinite(value)) return false;
  const [least, most, whole] = RANGES[name as keyof typeof RANGES];
  return value >= least && value <= most && (!whole || Number.isInteger(value));
}

/** Applies changes to saved settings. Null or empty text goes back to the default. */
export function mergeModelSettings(saved: ModelSettings, changes: unknown): ModelSettings {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) throw new LumenError('invalid_setting');
  const next: Record<string, unknown> = { ...saved };
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === '') delete next[name];
    else if (valid(name, value)) next[name] = value;
    else throw new LumenError('invalid_setting');
  }
  return next as ModelSettings;
}

export function modelSettings(store: Store, provider: string, model: string): ModelSettings {
  const raw = store.getSetting(key(provider, model));
  if (!raw) return {};
  try {
    const saved = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(saved).filter(([name, value]) => valid(name, value)));
  } catch {
    return {};
  }
}

export function saveModelSettings(store: Store, provider: string, model: string, settings: ModelSettings) {
  store.setSetting(key(provider, model), Object.keys(settings).length ? JSON.stringify(settings) : null);
}

export const loadPart = (settings: ModelSettings): LoadSettings =>
  Object.fromEntries(LOAD_SETTINGS.flatMap((name) => settings[name] === undefined ? [] : [[name, settings[name]]]));

/** The request fields of a local server's chat endpoint. Ollama's has no top-k or repeat penalty. */
export function requestOptions(settings: ModelSettings, provider: string, answer: boolean): Record<string, number | string> {
  const { temperature, topP, topK, maxTokens, repeatPenalty, seed, reasoning } = settings;
  const lmstudio = provider === 'lmstudio';
  return Object.fromEntries(Object.entries({
    temperature, top_p: topP, seed,
    top_k: lmstudio ? topK : undefined,
    repeat_penalty: lmstudio ? repeatPenalty : undefined,
    // A person's limit is for answers. Cutting off a background reply would only break it.
    max_tokens: answer ? maxTokens : undefined,
    reasoning_effort: reasoning === 'off' ? 'none' : reasoning === 'on' ? 'medium' : reasoning,
  }).filter((entry): entry is [string, number | string] => entry[1] !== undefined));
}
