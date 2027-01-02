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

/** More than the error of a provider needs. */
const ERROR_BYTES = 16 * 1_024;

/** Whether Google says with its own fixed word that the key is the reason. Nothing else of the answer is kept. */
async function saysInvalidKey(response: Response) {
  try {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body ?? []) {
      size += part.byteLength;
      if (size > ERROR_BYTES) return false;
      parts.push(part);
    }
    const details = JSON.parse(Buffer.concat(parts).toString('utf8'))?.error?.details;
    return Array.isArray(details) && details.some((detail) => detail?.reason === 'API_KEY_INVALID');
  } catch {
    return false;
  }
}

function answerOf(status: number, isInvalidKey: boolean): KeyAnswer {
  if (status >= 200 && status < 300) return 'accepted';
  if (status === 401 || isInvalidKey) return 'refused';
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
  let isInvalidKey = false;
  let refusal: LumenError | undefined;
  // Runs inside the pinned request, which drops the text of an error and every reason for a failure.
  const send = pinnedFetch((target) => target === host, async (input, init) => {
    try {
      const response = await (fetcher ?? fetch)(input, init);
      // Google answers 400 to a key that it does not know, and to other things as well.
      if (provider === 'google' && response.status === 400) isInvalidKey = await saysInvalidKey(response);
      return response;
    } catch (error) {
      // A rule of this project stopped it, so nothing was sent.
      if (error instanceof LumenError) refusal = error;
      throw error;
    }
  });
  const ends = AbortSignal.any([AbortSignal.timeout(LIMIT_MS), ...(signal ? [signal] : [])]);
  still();
  try {
    const response = await send(`${found.baseURL}/models${question.query}`, { headers: question.headers(key), signal: ends });
    // Only the status is used. The names of the models are not read.
    void response.body?.cancel().catch(() => {});
    return answerOf(response.status, isInvalidKey);
  } catch (error) {
    if (refusal) throw refusal;
    if (isStoppedHere(error) || isOfflineOn(error) || error instanceof LumenError) throw error;
    return error instanceof NotConnected ? 'no_connection' : 'no_answer';
  }
}
