import { isOfflineOn, isStoppedHere, LumenError } from '../errors';
import { type Fetch, NotConnected, pinnedFetch } from '../net/pinned-fetch';
import { LLM_PROVIDERS } from './providers';

/**
 * What the provider said to a key, as one fixed word. Nothing of its own answer goes further.
 * `not_allowed`: it knows the key, and does not let it ask for the list of models. Another request may still work.
 * `no_answer`: the request may have arrived, and no answer came back.
 */
export const KEY_ANSWERS = ['accepted', 'refused', 'not_allowed', 'no_credit', 'limited', 'no_connection', 'no_answer', 'service_down', 'unclear'] as const;
export type KeyAnswer = (typeof KEY_ANSWERS)[number];

const LIMIT_MS = 15_000;

/** The list of models, as short as each provider makes it. It uses no model, so it costs nothing. */
const QUESTIONS: Record<string, { query: string; headers: (key: string) => Record<string, string> }> = {
  openai: { query: '', headers: (key) => ({ authorization: `Bearer ${key}` }) },
  anthropic: { query: '?limit=1', headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }) },
  google: { query: '?pageSize=1', headers: (key) => ({ 'x-goog-api-key': key }) },
  'tuturuuu-ai': { query: '', headers: (key) => ({ authorization: `Bearer ${key}` }) },
};

function answerOf(provider: string, status: number): KeyAnswer {
  if (status >= 200 && status < 300) return 'accepted';
  // Google answers 400 to a key that it does not know. The rest of this request is fixed, so nothing else can be wrong with it.
  if (status === 401 || (status === 400 && provider === 'google')) return 'refused';
  if (status === 402) return 'no_credit';
  if (status === 403) return 'not_allowed';
  if (status === 429) return 'limited';
  return status >= 500 ? 'service_down' : 'unclear';
}

/** Whether a key of this provider can be checked. */
export const canCheck = (provider: string) => Object.hasOwn(QUESTIONS, provider);

/**
 * Asks `provider`, and nobody else, whether it takes this key. One request, sent once. `still` runs right before it
 * leaves and refuses it by throwing.
 */
export async function checkKey(provider: string, key: string, { still, signal, fetcher }: { still: () => void; signal?: AbortSignal; fetcher?: Fetch }): Promise<KeyAnswer> {
  const found = LLM_PROVIDERS.find(({ id }) => id === provider);
  if (!found || !canCheck(provider)) throw new LumenError('unknown_provider', 404);
  const question = QUESTIONS[provider]!;
  const { host } = new URL(found.baseURL);
  const send = pinnedFetch((target) => target === host, fetcher);
  const ends = AbortSignal.any([AbortSignal.timeout(LIMIT_MS), ...(signal ? [signal] : [])]);
  still();
  try {
    const response = await send(`${found.baseURL}/models${question.query}`, { headers: question.headers(key), signal: ends });
    // Only the status is used. The names of the models are not read.
    void response.body?.cancel().catch(() => {});
    return answerOf(provider, response.status);
  } catch (error) {
    if (isStoppedHere(error) || isOfflineOn(error) || error instanceof LumenError) throw error;
    return error instanceof NotConnected ? 'no_connection' : 'no_answer';
  }
}
