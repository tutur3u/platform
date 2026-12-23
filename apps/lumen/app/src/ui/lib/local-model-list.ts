import { GEMMA } from '../../embeddings/gemma-config';
import { CURATED_LOCAL_MODELS, isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import type { SettingValues } from '../settings-api';
import type { LocalModelInfo, LocalProviderStatus } from '../types';

export type LocalProvider = LocalProviderStatus & { id: RuntimeId };

export interface InstalledModel extends LocalModelInfo {
  provider: LocalProvider;
  /** Readable, and different from every other name in the list. */
  title: string;
  /** What it is used for now. */
  roles: ModelPurpose[];
  /** Its server is on this computer, so this computer's memory counts. */
  here: boolean;
}

const QUANTIZATION = /[-_:](i?q\d+(_[a-z0-9]+)*|fp16|bf16|f16|f32|\d+bit)(?=$|[-_:])/gi;
const DROPPED = new Set(['gguf', 'mlx', 'latest', 'it', 'qat']);
const SPELLED = new Map([['gpt', 'GPT'], ['oss', 'OSS'], ['vl', 'VL'], ['qwq', 'QwQ'], ['deepseek', 'DeepSeek'], ['smollm', 'SmolLM'], ['bge', 'BGE'], ['minilm', 'MiniLM'], ['embeddinggemma', 'EmbeddingGemma']]);

function word(part: string): string {
  if (/^e?\d+(\.\d+)?[bm]$/i.test(part)) return part.toUpperCase();
  const [, letters, number] = /^([a-z]{3,})(\d+(?:\.\d+)*)$/i.exec(part) ?? [];
  if (letters && number) return `${word(letters)} ${number}`;
  return SPELLED.get(part.toLowerCase()) ?? part.charAt(0).toUpperCase() + part.slice(1);
}

/** A name to read, made from an id such as `qwen3:4b-q4_K_M`. The id itself is shown in the details. */
export function readableModel(id: string) {
  const base = id.split('/').at(-1)!.replace(/^text-embedding-(?=.)/i, '').replace(QUANTIZATION, '');
  const words = base.split(/[-_:\s]+/).filter((part) => part && !DROPPED.has(part.toLowerCase()));
  return words.map(word).join(' ') || id;
}

/** Whether a saved choice is this model. LM Studio numbers its copies, and Ollama adds `:latest`. */
export const sameModel = (saved: string | null | undefined, id: string) => {
  const [a, b] = [saved?.toLowerCase(), id.toLowerCase()];
  return Boolean(a) && (a === b || `${a}:latest` === b || a!.replace(/:\d+$/, '') === b);
};

export function modelTitle(id: string, model?: { name?: string }, runtime?: RuntimeId) {
  const known = CURATED_LOCAL_MODELS.find((item) => (!runtime || item.runtime === runtime) && sameModel(id, item.id));
  // Some servers give an id as the name.
  const given = model?.name && (/\s/.test(model.name) ? model.name : readableModel(model.name));
  return known?.name ?? given ?? (id === GEMMA.model ? GEMMA.name : readableModel(id));
}

function rolesOf(provider: string, id: string, values?: SettingValues) {
  const used = (at?: string | null, model?: string | null) => at === provider && sameModel(model, id);
  return [
    ...(used(values?.['default.generate.provider'], values?.['default.generate.model']) ? ['generate' as const] : []),
    ...(used(values?.['default.ask.provider'], values?.['default.ask.model']) ? ['ask' as const] : []),
    ...(used(values?.['embeddings.provider'], values?.['embeddings.model']) ? ['embeddings' as const] : []),
  ];
}

/** Every installed model from every server, those in use first, then by name. */
export function installedModels(providers: readonly LocalProvider[], values?: SettingValues): InstalledModel[] {
  const list = providers.flatMap((provider) => provider.models.map((model): InstalledModel => ({
    ...model, provider, title: modelTitle(model.id, model, provider.id), roles: rolesOf(provider.id, model.id, values),
    here: isLoopbackBaseURL(provider.baseURL),
  })));
  const names = new Map<string, number>();
  const key = (model: InstalledModel) => `${model.provider.id} ${model.title}`;
  for (const model of list) names.set(key(model), (names.get(key(model)) ?? 0) + 1);
  return list
    .map((model) => names.get(key(model))! > 1 ? { ...model, title: `${model.title} (${model.detail?.split(' · ').at(-1) ?? model.id})` } : model)
    .sort((a, b) => Number(b.roles.length > 0) - Number(a.roles.length > 0) || a.title.localeCompare(b.title, undefined, { numeric: true }));
}
