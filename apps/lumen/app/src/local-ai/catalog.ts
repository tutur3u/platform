import { GEMMA } from '../embeddings/gemma-config';
import type { RuntimeId } from './runtime-artifacts';

/** Saved as the provider of a job that has no model on purpose. Nothing saved means the one used last. */
export const NO_MODEL = 'off';

export type ModelPurpose = 'generate' | 'ask' | 'embeddings';
export type LocalModelTier = 'light' | 'balanced' | 'embeddings';

export interface DiscoverableLocalModel {
  id: string;
  runtime: RuntimeId;
  name: string;
  family: string;
  parameterSize: string;
  sizeBytes: number;
  purposes: readonly ModelPurpose[];
  tier: LocalModelTier;
  recommended?: boolean;
}

const OLLAMA_NAME = /^[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9][a-z0-9._-]{0,79})?$/i;
const LM_NAME = /^[a-z0-9][a-z0-9._-]{0,79}(\/[a-z0-9][a-z0-9._-]{0,79})?$/i;
const LOCAL_MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/;
const CLOUD_MODEL = /([:-])cloud$/i;

/**
 * Curated offline-safe local models users can discover and pull with one click.
 * Every entry matches the runtime's strict model-name validation and never calls out
 * to any external catalog service.
 */
export const CURATED_LOCAL_MODELS: readonly DiscoverableLocalModel[] = [
  {
    id: 'qwen3:0.6b',
    runtime: 'ollama',
    name: 'Qwen 3 0.6B',
    family: 'Qwen 3',
    parameterSize: '0.6B',
    sizeBytes: 523_000_000,
    purposes: ['generate', 'ask'],
    tier: 'light',
    recommended: true,
  },
  {
    id: 'llama3.2:3b',
    runtime: 'ollama',
    name: 'Llama 3.2 3B',
    family: 'Llama 3.2',
    parameterSize: '3B',
    sizeBytes: 2_019_000_000,
    purposes: ['generate', 'ask'],
    tier: 'light',
    recommended: true,
  },
  {
    id: 'qwen3:4b',
    runtime: 'ollama',
    name: 'Qwen 3 4B',
    family: 'Qwen 3',
    parameterSize: '4B',
    sizeBytes: 2_600_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
    recommended: true,
  },
  {
    id: 'gemma3:4b',
    runtime: 'ollama',
    name: 'Gemma 3 4B',
    family: 'Gemma 3',
    parameterSize: '4B',
    sizeBytes: 3_338_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
  },
  {
    id: 'mistral:7b',
    runtime: 'ollama',
    name: 'Mistral 7B',
    family: 'Mistral',
    parameterSize: '7B',
    sizeBytes: 4_113_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
  },
  {
    id: 'qwen3:8b',
    runtime: 'ollama',
    name: 'Qwen 3 8B',
    family: 'Qwen 3',
    parameterSize: '8B',
    sizeBytes: 5_225_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
  },
  {
    id: GEMMA.ollama,
    runtime: 'ollama',
    name: GEMMA.name,
    family: 'Gemma',
    parameterSize: '270M',
    sizeBytes: GEMMA.ollamaBytes,
    purposes: ['embeddings'],
    tier: 'embeddings',
    recommended: true,
  },
  {
    id: 'nomic-embed-text',
    runtime: 'ollama',
    name: 'Nomic Embed Text',
    family: 'Nomic',
    parameterSize: '137M',
    sizeBytes: 274_000_000,
    purposes: ['embeddings'],
    tier: 'embeddings',
  },
  {
    id: 'ibm/granite-4-micro',
    runtime: 'lmstudio',
    name: 'Granite 4 Micro',
    family: 'Granite 4',
    parameterSize: '3B',
    sizeBytes: 2_100_000_000,
    purposes: ['generate', 'ask'],
    tier: 'light',
    recommended: true,
  },
  {
    id: 'qwen/qwen3-4b',
    runtime: 'lmstudio',
    name: 'Qwen 3 4B',
    family: 'Qwen 3',
    parameterSize: '4B',
    sizeBytes: 2_500_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
    recommended: true,
  },
  {
    id: 'lmstudio-community/Llama-3.2-3B-Instruct-GGUF',
    runtime: 'lmstudio',
    name: 'Llama 3.2 3B Instruct',
    family: 'Llama 3.2',
    parameterSize: '3B',
    sizeBytes: 2_020_000_000,
    purposes: ['generate', 'ask'],
    tier: 'light',
  },
  {
    id: 'google/gemma-3-4b',
    runtime: 'lmstudio',
    name: 'Gemma 3 4B',
    family: 'Gemma 3',
    parameterSize: '4B',
    sizeBytes: 3_200_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
  },
  {
    id: 'qwen/qwen3-8b',
    runtime: 'lmstudio',
    name: 'Qwen 3 8B',
    family: 'Qwen 3',
    parameterSize: '8B',
    sizeBytes: 5_000_000_000,
    purposes: ['generate', 'ask'],
    tier: 'balanced',
  },
  {
    id: GEMMA.lmstudio,
    runtime: 'lmstudio',
    name: GEMMA.name,
    family: 'Gemma',
    parameterSize: '270M',
    sizeBytes: GEMMA.artifact.bytes,
    purposes: ['embeddings'],
    tier: 'embeddings',
    recommended: true,
  },
  {
    id: 'nomic-ai/nomic-embed-text-v1.5-GGUF',
    runtime: 'lmstudio',
    name: 'Nomic Embed Text v1.5',
    family: 'Nomic',
    parameterSize: '137M',
    sizeBytes: 146_000_000,
    purposes: ['embeddings'],
    tier: 'embeddings',
  },
];

/** Strict model-name validation for pulling from Ollama or LM Studio (rejects traversal and cloud proxies). */
export function isSafePullModelName(id: RuntimeId, model: unknown): model is string {
  if (typeof model !== 'string') return false;
  if (model.includes('..') || CLOUD_MODEL.test(model)) return false;
  return (id === 'ollama' ? OLLAMA_NAME : LM_NAME).test(model);
}

/** Strict model-identifier validation for installed/local models returned by or sent to a local server. */
export function isSafeLocalModelId(model: unknown): model is string {
  return typeof model === 'string' && LOCAL_MODEL_ID.test(model) && !model.includes('..') && !CLOUD_MODEL.test(model);
}

/** Whether a configured base URL points to a loopback interface on this computer. */
export function isLoopbackBaseURL(baseURL: string): boolean {
  try {
    const url = new URL(baseURL);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

/** Matches a catalog or typed model ID against models already installed on a local runtime. */
export function findInstalledModel<T extends { id: string }>(
  runtime: RuntimeId,
  installed: readonly T[],
  candidate: string
): T | undefined {
  const trimmed = candidate.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const exact = installed.find((item) => item.id.toLowerCase() === lower);
  if (exact) return exact;
  if (runtime === 'ollama' && !lower.includes(':')) {
    return installed.find((item) => item.id.toLowerCase() === `${lower}:latest`);
  }
  if (runtime === 'lmstudio') {
    const partial = installed.filter((item) => {
      const key = item.id.toLowerCase();
      return key.startsWith(`${lower}/`) || key.endsWith(`/${lower}`);
    });
    if (partial.length === 1) return partial[0];
  }
  return undefined;
}

function tokenize(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Filters curated local models for a runtime by task purpose and multi-word search query. */
export function filterDiscoverableModels(
  runtime: RuntimeId,
  options: { query?: string; purpose?: ModelPurpose | 'all' } = {}
): DiscoverableLocalModel[] {
  const { query = '', purpose = 'all' } = options;
  const tokens = tokenize(query);
  return CURATED_LOCAL_MODELS.filter((item) => {
    if (item.runtime !== runtime) return false;
    if (purpose !== 'all' && !item.purposes.includes(purpose)) return false;
    if (!tokens.length) return true;
    const haystack = [item.id, item.name, item.family, item.parameterSize, item.tier, ...item.purposes]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Filters discovered installed local models by a multi-word search query. */
export function filterInstalledModels<T extends { id: string; detail?: string; kind?: string }>(
  models: readonly T[],
  query: string
): T[] {
  const tokens = tokenize(query);
  if (!tokens.length) return [...models];
  return models.filter((model) => {
    const haystack = [model.id, model.detail, model.kind].filter(Boolean).join(' ').toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
