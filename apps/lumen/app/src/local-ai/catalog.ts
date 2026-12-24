import { GEMMA } from '../embeddings/gemma-config';
import { RECOMMENDED_MODELS } from './recommended-models';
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

type Build = readonly [id: string, sizeBytes: number];

/**
 * Chat models that Lumen has not tested. They can be found and downloaded, and are never one of its picks.
 * Checked on 24 December 2026: names, licences and sizes, each with its vision file. For LM Studio that is the
 * GGUF file; a Mac may get the MLX build of the same model, which is about as large. Where Google trained a
 * model for its small size (QAT), that build is the one listed.
 */
const UNTESTED: readonly { name: string; family: string; parameterSize: string; lmstudio: Build; ollama?: Build; /** The least memory it needs by LM Studio's own page, where our estimate is lower. */ leastBytes?: number }[] = [
  { name: 'Gemma 4 E2B', family: 'Gemma 4', parameterSize: '2B', lmstudio: ['google/gemma-4-e2b-qat', 4_336_348_704], ollama: ['gemma4:e2b-it-qat', 4_336_358_185] },
  { name: 'Bonsai 27B', family: 'Bonsai', parameterSize: '27B', lmstudio: ['prism-ml/bonsai-27b', 4_734_598_464] },
  { name: 'Gemma 4 12B', family: 'Gemma 4', parameterSize: '12B', lmstudio: ['google/gemma-4-12b-qat', 7_150_994_336], ollama: ['gemma4:12b-it-qat', 7_151_003_754] },
  { name: 'Gemma 4 26B', family: 'Gemma 4', parameterSize: '26B', lmstudio: ['google/gemma-4-26b-a4b-qat', 15_634_191_104], ollama: ['gemma4:26b-a4b-it-qat', 15_634_199_946] },
  { name: 'Qwen 3.6 27B', family: 'Qwen 3.6', parameterSize: '27B', lmstudio: ['qwen/qwen3.6-27b', 17_478_544_640], ollama: ['qwen3.6:27b', 17_769_076_933] },
  { name: 'Qwen 3.8 27B', family: 'Qwen 3.8', parameterSize: '27B', lmstudio: ['qwen/qwen3.8-27b', 17_741_860_192], ollama: ['qwen3.8:27b', 17_741_872_154] },
  { name: 'Inkling 2 Mini', family: 'Inkling 2', parameterSize: '26B', lmstudio: ['thinkingmachines/inkling-2-mini', 18_119_899_936], ollama: ['inkling-2-mini:26b-a5b', 19_019_130_321] },
  { name: 'Muse Glimmer 30B', family: 'Muse Glimmer', parameterSize: '30B', lmstudio: ['meta/muse-glimmer', 18_157_012_832], ollama: ['muse-glimmer:30b', 18_157_010_252], leastBytes: 25_800_000_000 },
  { name: 'Gemma 4 31B', family: 'Gemma 4', parameterSize: '31B', lmstudio: ['google/gemma-4-31b-qat', 18_851_727_360], ollama: ['gemma4:31b-it-qat', 18_851_736_234] },
  { name: 'Qwen 3.6 35B', family: 'Qwen 3.6', parameterSize: '35B', lmstudio: ['qwen/qwen3.6-35b-a3b', 22_069_579_744], ollama: ['qwen3.6:35b-a3b', 22_621_314_381] },
  { name: 'Flint 40B', family: 'Flint', parameterSize: '40B', lmstudio: ['recursivesi/flint', 24_166_841_184], ollama: ['flint:40b-a2b', 22_863_095_793] },
  { name: 'Nemotron 3 Nano Omni', family: 'Nemotron 3', parameterSize: '30B', lmstudio: ['nvidia/nemotron-3-nano-omni', 26_104_635_712] },
  // Ollama has it too, from 0.40.25 on. Lumen installs an older one.
  { name: 'Mistral 5 Nano Preview', family: 'Mistral 5', parameterSize: '95B', lmstudio: ['mistralai/mistral-5-nano-preview', 58_558_017_760] },
  { name: 'Laguna S 2.1', family: 'Laguna', parameterSize: '118B', lmstudio: ['poolside/laguna-s-2.1', 71_163_055_872] },
  { name: 'Nemotron 3.5 Super VL', family: 'Nemotron 3.5', parameterSize: '120B', lmstudio: ['nvidia/nemotron-3.5-super-vl', 71_836_988_192] },
  { name: 'DeepSeek V4 Flash', family: 'DeepSeek V4', parameterSize: '284B', lmstudio: ['deepseek/deepseek-v4-flash', 156_378_345_408] },
];

const RUNTIMES = ['ollama', 'lmstudio'] as const satisfies readonly RuntimeId[];
/** Up to this size a model is light. */
const LIGHT_BYTES = 5_000_000_000;

const tested = RECOMMENDED_MODELS.filter((item) => !item.problem && !item.jobs.includes('embeddings'))
  .map((item) => ({ ...item, family: item.name.replace(/ [^ ]+$/, ''), parameterSize: item.name.split(' ').at(-1)!, recommended: true }));

/**
 * Local chat models to discover and pull with one click: those Lumen tested first, then the others from small to
 * large. Every entry matches the runtime's strict model-name validation and never calls out to a catalog service.
 */
export const CURATED_LOCAL_MODELS: readonly DiscoverableLocalModel[] = [
  ...RUNTIMES.flatMap((runtime) => [...tested, ...UNTESTED].flatMap((item): DiscoverableLocalModel[] => {
    const found = item[runtime];
    return found ? [{
      id: found[0], runtime, name: item.name, family: item.family, parameterSize: item.parameterSize, sizeBytes: found[1],
      purposes: ['generate', 'ask'], tier: found[1] <= LIGHT_BYTES ? 'light' : 'balanced', ...('recommended' in item ? { recommended: true } : {}),
    }] : [];
  })),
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

/** The least memory a model needs by its maker's or LM Studio's word, where our estimate is lower. */
export const leastFor = (id: string) => UNTESTED.find((item) => [item.lmstudio, item.ollama].some((build) => build?.[0] === id.toLowerCase()))?.leastBytes;

/**
 * Never listed, downloaded or offered, also when its files are already in Ollama or LM Studio. It is not used or
 * loaded either, also when it was chosen earlier: Lumen asks for another model.
 */
const LEFT_OUT = /loyal[a-z0-9]{0,8}puli/;

export const isLeftOut = (...names: (string | null | undefined)[]) =>
  names.some((name) => LEFT_OUT.test((name ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '')));

/** Strict model-name validation for pulling from Ollama or LM Studio (rejects traversal and cloud proxies). */
export function isSafePullModelName(id: RuntimeId, model: unknown): model is string {
  if (typeof model !== 'string') return false;
  if (model.includes('..') || CLOUD_MODEL.test(model) || isLeftOut(model)) return false;
  return (id === 'ollama' ? OLLAMA_NAME : LM_NAME).test(model);
}

/** Strict model-identifier validation for installed/local models returned by or sent to a local server. */
export function isSafeLocalModelId(model: unknown): model is string {
  return typeof model === 'string' && LOCAL_MODEL_ID.test(model) && !model.includes('..') && !CLOUD_MODEL.test(model);
}

/** Whether Ollama runs a model of this name on its own servers. It does not say so when it is asked. */
export const isCloudName = (model: string) => CLOUD_MODEL.test(model);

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
