import { z } from 'zod';
import { localFetch } from '../llm/local-fetch';
import type { Fetch } from '../net/pinned-fetch';

export type ModelKind = 'chat' | 'embedding';

/** What a server says about one model beyond its name and size. */
export interface ModelFacts {
  kind?: ModelKind;
  vision?: boolean;
  maxContext?: number;
  /** How the weights are stored, such as Q4_K_M or 6bit, when the server says. */
  build?: string;
  /** Memory one token of context takes, from the model's own layer and head counts. */
  contextBytes?: number;
}

const EMBEDDING_NAME = /embed|(^|[/:_-])(bge|e5|gte|all-minilm)([:._-]|$)/i;

/** For servers that do not say what a model is for. Only a name that is clear gives an answer. */
export const kindFromName = (model: string): ModelKind | undefined => EMBEDDING_NAME.test(model) ? 'embedding' : undefined;

const positive = z.number().positive().max(1e9);
const shown = z.object({
  capabilities: z.array(z.string().max(60)).max(40).optional(),
  model_info: z.record(z.string(), z.unknown()).optional(),
});

export function parseOllamaFacts(payload: unknown): ModelFacts {
  const parsed = shown.safeParse(payload);
  if (!parsed.success) return {};
  const { capabilities, model_info: info = {} } = parsed.data;
  const number = (name: string) => positive.safeParse(info[`${String(info['general.architecture'])}.${name}`]).data;
  const maxContext = number('context_length');
  const heads = number('attention.head_count');
  const embedding = number('embedding_length');
  const layers = number('block_count');
  const keyLength = number('attention.key_length') ?? (heads && embedding ? embedding / heads : undefined);
  const kept = number('attention.head_count_kv') ?? heads;
  const kind = capabilities?.includes('completion') ? 'chat' : capabilities?.includes('embedding') ? 'embedding' : undefined;
  return {
    ...(kind ? { kind } : {}),
    ...(capabilities?.includes('vision') ? { vision: true } : {}),
    ...(maxContext ? { maxContext } : {}),
    // Keys and values for each layer and kept head, at two bytes a number.
    ...(layers && kept && keyLength ? { contextBytes: Math.round(layers * kept * keyLength * 2 * 2) } : {}),
  };
}

const LIMIT_MS = 1_500;
const AT_ONCE = 8;
const REMEMBERED = 500;
const known = new Map<string, ModelFacts>();

/** Reads Ollama's facts for each model once, and again only when the model itself changes. */
export async function ollamaFacts(baseURL: string, models: readonly { id: string; digest?: string }[], fetcher?: Fetch) {
  const origin = new URL(baseURL).origin;
  const send = localFetch(baseURL, fetcher);
  const signal = AbortSignal.timeout(LIMIT_MS);
  const result = new Map<string, ModelFacts>();
  const waiting = [...models];
  const read = async () => {
    for (let model = waiting.shift(); model; model = waiting.shift()) {
      const key = model.digest ? JSON.stringify([origin, model.id, model.digest]) : undefined;
      let facts = key ? known.get(key) : undefined;
      if (!facts) {
        try {
          const response = await send(`${origin}/api/show`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: model.id }), signal,
          });
          if (!response.ok) continue;
          facts = parseOllamaFacts(await response.json());
          if (key) {
            if (known.size >= REMEMBERED) known.clear();
            known.set(key, facts);
          }
        } catch {
          continue;
        }
      }
      result.set(model.id, facts);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, models.length) }, read));
  return result;
}
