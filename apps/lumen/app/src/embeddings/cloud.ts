import { isStoppedHere, LumenError } from '../errors';
import { type Budget, budgetAmount } from '../insights/budget';
import { type Fetch, pinnedFetch } from '../net/pinned-fetch';
import type { KeyUse } from '../secrets/key-reads';
import { redactStoredText } from '../secrets/redact';
import { keyChanged } from '../secrets/store-errors';
import { cloudCost, type CloudEmbeddingModel, type CloudEmbeddingProvider, cloudModel, cloudProvider, roughTokens } from './cloud-models';
import { type EmbeddingPurpose, gemmaInput } from './gemma-config';
import { LaterError } from './keeper';
import { limited, responseJson } from './provider';
import { MAX_DIMENSIONS, parseVector } from './vectors';

export interface CloudConfig {
  provider: CloudEmbeddingProvider['id'];
  model: string;
  /** Also says the size, so vectors of two sizes never count as the same index. */
  endpoint: string;
}

/** What Lumen gives the index so it can ask a model on the internet. */
export interface CloudAccess {
  /** The saved key. In the background only one that needs no question is given, so the system never asks a person who is not waiting. */
  key(name: string, use: KeyUse): Promise<string | null>;
  /** Whether `value` is still the key in use, asked right before it is sent. Throws when the person ended `use` meanwhile. */
  current(name: string, value: string, use: KeyUse): boolean;
  has(name: string): Promise<boolean>;
  budget(): Promise<Pick<Budget, 'monthly' | 'currency' | 'quote' | 'spent' | 'uncounted'>>;
  fetch?: Fetch;
}

interface Wire {
  path(model: string): string;
  headers(key: string): Record<string, string>;
  body(model: CloudEmbeddingModel, input: string[], purpose: EmbeddingPurpose): unknown;
  /** The vectors in the order of the input, and the tokens that were counted. */
  read(body: unknown): { vectors?: unknown; tokens?: unknown };
  /** Whether a refused request (400) was about the key. */
  badKey(text: string): boolean;
}

const WIRES: Record<CloudEmbeddingProvider['id'], Wire> = {
  // https://ai.google.dev/gemini-api/docs/embeddings
  google: {
    path: (model) => `/v1beta/models/${model}:batchEmbedContents`,
    headers: (key) => ({ 'x-goog-api-key': key }),
    body: (model, input, purpose) => ({
      requests: input.map((text) => ({
        model: `models/${model.id}`,
        // The older model takes the task as a field, and the newer one in the text, in the same words as EmbeddingGemma 2.
        content: { parts: [{ text: model.id === 'gemini-embedding-001' ? text : gemmaInput(text, purpose) }] },
        ...(model.id === 'gemini-embedding-001' ? { taskType: purpose === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' } : {}),
        outputDimensionality: model.dimensions,
      })),
    }),
    read: (body) => {
      const reply = body as { embeddings?: { values?: unknown }[]; usageMetadata?: { promptTokenCount?: unknown } } | null;
      return {
        vectors: Array.isArray(reply?.embeddings) ? reply.embeddings.map((item) => item?.values) : undefined,
        tokens: reply?.usageMetadata?.promptTokenCount,
      };
    },
    badKey: (text) => text.includes('API_KEY_INVALID'),
  },
};

/** Undefined for a model Lumen does not know, so nothing is ever sent to a name typed by hand. */
export function cloudConfig(provider: unknown, model: unknown): CloudConfig | undefined {
  const at = cloudProvider(provider);
  const found = cloudModel(provider, model);
  return at && found && { provider: at.id, model: found.id, endpoint: `https://${at.host}${WIRES[at.id].path(found.id)}#${found.dimensions}` };
}

export const isCloud = (config: { provider: string }): config is CloudConfig => cloudProvider(config.provider) !== undefined;

/** The text as it leaves the computer: without keys and passwords Lumen can recognise, and cut to what the model reads. */
const outgoing = (text: string, model: CloudEmbeddingModel) => redactStoredText(text).slice(0, model.chars);
export const outgoingTokens = (text: string, model: CloudEmbeddingModel) => roughTokens(Math.min(text.length, model.chars) + 30);

async function afford(access: CloudAccess, cost: number) {
  const budget = await access.budget();
  if (budget.monthly === null) return;
  const amount = budgetAmount(budget.spent + budget.uncounted + cost, budget);
  // Without an exchange rate nobody can tell how much is left.
  if (amount === null) throw new LumenError('embeddings_budget_unknown', 409);
  if (amount > budget.monthly) throw new LumenError('embeddings_budget', 409);
}

const failure = (status: number) => status === 401 || status === 403 ? 'provider_auth'
  : status === 429 ? 'provider_rate_limited'
    : status === 404 ? 'provider_model_not_found'
      : status === 400 || status === 413 ? 'provider_rejected' : 'provider_error';

/**
 * Asks a model on the internet for one vector per text. `still` is called again right before anything leaves, and
 * throws when the person chose something else or deleted a record for good meanwhile. `report` gets the tokens to count,
 * and nothing when nothing was sent.
 */
export function embedCloud(config: CloudConfig, input: string[], purpose: EmbeddingPurpose, access: CloudAccess | undefined, still: () => void,
  signal: AbortSignal | undefined, report: (tokens: number) => void, limitMs: number, use: KeyUse) {
  const { host, secret } = cloudProvider(config.provider)!;
  const model = cloudModel(config.provider, config.model)!;
  const wire = WIRES[config.provider];
  return limited(signal, limitMs, 'provider_error', async (stop) => {
    still();
    if (!access) throw new LumenError('key_missing');
    const tokens = input.reduce((sum, text) => sum + outgoingTokens(text, model), 0);
    const cost = cloudCost(model, tokens);
    // First, so nobody is asked for a key that nothing would be sent with.
    await afford(access, cost);
    const key = await access.key(secret, use);
    if (!key) throw new LumenError('key_missing');
    // Again, because a person may have taken minutes to answer the system.
    await afford(access, cost);
    stop.throwIfAborted();
    still();
    let badKey = false;
    const send = pinnedFetch((target) => target === host, async (url, init) => {
      const response = await (access.fetch ?? fetch)(url, init);
      if (response.url && new URL(response.url).host !== host) throw new Error('Another address answered');
      if (response.status !== 400) return response;
      // Google refuses a wrong key like a wrong request. Only this one word of its answer is looked at.
      badKey = wire.badKey((await response.text().catch(() => '')).slice(0, 64_000));
      return new Response(null, { status: 400 });
    });
    if (!access.current(secret, key, use)) throw keyChanged();
    // From here on the provider may count it, even when the answer never arrives.
    report(tokens);
    let response: Response;
    try {
      response = await send(`https://${host}${wire.path(model.id)}`, {
        method: 'POST', signal: stop, headers: { 'content-type': 'application/json', ...wire.headers(key) },
        body: JSON.stringify(wire.body(model, input.map((text) => outgoing(text, model)), purpose)),
      });
    } catch (error) {
      if (!stop.aborted && !isStoppedHere(error)) report(0);
      throw error;
    }
    if (!response.ok) {
      report(0);
      const code = badKey ? 'provider_auth' : failure(response.status);
      throw new LaterError(code, Number(response.headers.get('retry-after') ?? 0) * 1_000);
    }
    const reply = wire.read(await responseJson(response, input.length * MAX_DIMENSIONS * 32 + 16_384, stop));
    if (typeof reply.tokens === 'number' && Number.isSafeInteger(reply.tokens) && reply.tokens > 0) report(reply.tokens);
    const vectors = Array.isArray(reply.vectors) ? reply.vectors.map(parseVector) : [];
    // Another size means another model or setting, and must never join this index.
    if (vectors.length !== input.length || !vectors.every((vector) => vector?.length === model.dimensions)) {
      throw new LumenError('embeddings_invalid_response', 502);
    }
    return vectors as Float32Array[];
  });
}
