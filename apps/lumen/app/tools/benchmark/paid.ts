import { type Fetch, pinnedFetch } from '../../src/net/pinned-fetch';
import { LLM_PROVIDERS, providerConnection } from '../../src/llm/providers';
import { containsSecret, registerSecret } from '../../src/secrets/redact';
import { type Answer, FINISHED, Interrupted, type Question, readAnswer } from './ask';
import type { Ledger } from './ledger';
import { highestCost, type PaidModel, type PaidProvider, priceOf, realCost } from './prices';
import { readPrivateFile, Refused } from './private-files';

type Json = Record<string, unknown>;

/**
 * Only these may be in a request. Anything else, such as a tool, a search, stored text or several answers,
 * could cost more than what was counted for it, so the request is refused.
 */
const FIELDS: Record<PaidProvider, readonly string[]> = {
  openai: ['model', 'input', 'max_output_tokens', 'stream', 'service_tier', 'reasoning', 'store', 'include'],
  anthropic: ['model', 'system', 'messages', 'max_tokens', 'stream', 'thinking', 'service_tier', 'inference_geo'],
  google: ['contents', 'systemInstruction', 'generationConfig', 'serviceTier', 'store'],
};

/** The plainest and least costly way each model can be asked, always said, never left to the service. */
const OPTIONS = {
  openai: { openai: { reasoningEffort: 'none', serviceTier: 'default', store: false } },
  anthropic: { anthropic: { thinking: { type: 'disabled' }, serviceTier: 'standard_only', inferenceGeo: 'global' } },
  google: { google: { thinkingConfig: { thinkingLevel: 'low' }, serviceTier: 'standard' } },
} as const;

/** What `OPTIONS` means for the results file. */
export const REASONING: Record<PaidProvider, string> = { openai: 'off', anthropic: 'off', google: 'low' };

const ADDRESS: Record<PaidProvider, (model: string) => string> = {
  openai: () => 'https://api.openai.com/v1/responses',
  anthropic: () => 'https://api.anthropic.com/v1/messages',
  google: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a request, as it would leave this computer, is exactly the kind its highest cost was worked out for. */
export function plainRequest({ provider, id }: Pick<PaidModel, 'provider' | 'id'>, body: Json, maxOutputTokens: number): boolean {
  if (Object.keys(body).some((key) => !FIELDS[provider].includes(key)) || JSON.stringify(body).includes('"cache_control"')) return false;
  if (provider === 'openai') {
    return body.model === id && body.max_output_tokens === maxOutputTokens && body.service_tier === 'default' && body.store === false
      && same(body.reasoning, { effort: 'none' });
  }
  if (provider === 'anthropic') {
    return body.model === id && body.max_tokens === maxOutputTokens && body.service_tier === 'standard_only' && body.inference_geo === 'global'
      && same(body.thinking, { type: 'disabled' });
  }
  const { maxOutputTokens: most, thinkingConfig, ...others } = (body.generationConfig ?? {}) as Json;
  return most === maxOutputTokens && same(thinkingConfig, { thinkingLevel: 'low' }) && !Object.keys(others).length && body.serviceTier === 'standard'
    && body.store === false;
}

/**
 * How the keys of each service begin. A key sent to another company cannot be taken back, so one that is not
 * surely from this service is refused: also OpenAI's old kind without a project, which others copy, and the
 * keys that manage a whole account.
 */
const KEYS: Record<PaidProvider, RegExp> = {
  openai: /^sk-(?:proj|svcacct)-[\w-]{16,}$/,
  anthropic: /^sk-ant-api\d*-[\w-]{16,}$/,
  google: /^(?:AIza[\w-]{35}|AQ\.[\w.-]{16,})$/,
};

function keyFits(key: string, { provider, maker }: Pick<PaidModel, 'provider' | 'maker'>) {
  if (!KEYS[provider].test(key)) throw new Refused('key', `This does not look like a key ${maker} gives out for its models, so it was not sent.`);
}

/** Reads a key from the file it is kept in. It stays in memory, and no message or file ever holds it or its path. */
export function readKey(path: string, model: Pick<PaidModel, 'provider' | 'maker'>): string {
  const key = readPrivateFile(path, 1_024, 'key file').trim();
  if (!/^[\x21-\x7e]{16,1000}$/.test(key)) throw new Refused('key', 'The key file must hold one key on one line and nothing else.');
  registerSecret(key);
  keyFits(key, model);
  return key;
}

export interface PaidClient {
  model: PaidModel;
  key: string;
  ledger: Ledger;
  run: string;
  /** Only tests change these. */
  send?: Fetch;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * Asks a paid model one question with one request. The highest possible cost is on disk before the request
 * leaves. It is replaced by the real cost only when the service finished the answer and counted all of it.
 */
export async function askPaid(client: PaidClient, question: Question): Promise<Answer> {
  const { model, key, ledger, run, now = Date.now } = client;
  const price = priceOf(model.id, now());
  const provider = LLM_PROVIDERS.find(({ id }) => id === model.provider);
  if (!provider || price.model !== model) throw new Refused('model', 'This model cannot be used.');
  keyFits(key, model);
  const address = ADDRESS[model.provider](model.id);
  let request: number | undefined, status: number | undefined, refused: unknown;
  const reach = pinnedFetch((host) => host === new URL(address).host, client.send);
  const once: Fetch = async (input, init) => {
    try {
      if (request !== undefined) throw new Refused('request', 'Only one request may be sent for a question.');
      const body = init?.body;
      if (typeof input !== 'string' || input !== address || init?.method !== 'POST' || typeof body !== 'string') throw new Refused('request', 'The request is not the expected one.');
      if (!plainRequest(model, JSON.parse(body) as Json, question.maxOutputTokens)) throw new Refused('request', 'The request holds something that could cost more.');
      request = ledger.reserve({ run, model: model.id, most: highestCost(price, Buffer.byteLength(body), question.maxOutputTokens) });
    } catch (error) {
      refused ??= error;
      throw error;
    }
    const response = await reach(input, init);
    status = response.status;
    return response;
  };
  const { finish, usage, counted, error: _, ...answer } = await readAnswer(provider.model(providerConnection(provider, key, once), model.id), question,
    { providerOptions: OPTIONS[model.provider], timeoutMs: client.timeoutMs ?? 120_000 });
  if (refused) throw refused;
  if (request === undefined) throw new Refused('request', 'The request could not be made.');
  // Everything below has been counted at its highest cost. Without a finished answer it stays that way.
  let cost: number | undefined;
  // Google names a total of its own. If its parts do not add up to it, something charged is not among them.
  const whole = model.provider !== 'google' || usage && counted?.totalTokenCount === (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  if (usage && whole && answer.failed !== 'timeout' && answer.failed !== 'cut') {
    const { cacheReadTokens, cacheWriteTokens } = usage.inputTokenDetails;
    cost = FINISHED.includes(finish ?? '') ? realCost(price, { input: usage.inputTokens ?? 0, cacheRead: cacheReadTokens ?? 0, cacheWrite: cacheWriteTokens ?? null, output: usage.outputTokens ?? 0 }) : undefined;
    if (cost !== undefined) ledger.settle(request, cost);
  }
  if (containsSecret(answer.text, key)) throw new Interrupted('key', 'The answer repeated the key. The test stopped and the answer was not kept.');
  if (status !== undefined && status !== 200) throw new Interrupted('service', `The service refused the request (${status}).`);
  if (answer.failed === 'cut' && status === undefined) throw new Interrupted('network', 'The service could not be reached.');
  return { ...answer, ...(cost === undefined ? {} : { cost }) };
}
