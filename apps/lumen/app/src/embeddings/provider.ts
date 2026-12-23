import { LumenError } from '../errors';
import { localFetch } from '../llm/local-fetch';
import type { Fetch } from '../net/pinned-fetch';
import { MAX_DIMENSIONS, parseVector } from './vectors';

export interface EmbeddingConfig {
  provider: 'ollama' | 'lmstudio';
  model: string;
  baseURL: string;
  endpoint: string;
}

/** A question goes on without the model after this long. */
export const QUESTION_MS = 10_000;
/** Longer for records: the model may have to load while another one is answering. */
export const RECORDS_MS = 30_000;
/** Enough for one record. Ollama's own default can take gigabytes, and one length for every request keeps the model loaded. */
const CONTEXT = 8_192;

/** Cap even a malformed or unexpectedly large model response before JSON parsing. */
export async function responseJson(response: Response, limit: number, signal: AbortSignal): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new LumenError('embeddings_invalid_response', 502);
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > limit) throw new LumenError('embeddings_invalid_response', 502);
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    cancel();
    throw new LumenError('embeddings_invalid_response', 502);
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export const embed = (config: EmbeddingConfig, input: string[], fetcher?: Fetch, signal?: AbortSignal, reportTokens?: (tokens: number) => void, limitMs = RECORDS_MS) =>
  limited(signal, limitMs, 'embeddings_unavailable', (stop) => requestVectors(config, input, fetcher, stop, reportTokens));

/** Ends in time even when the request does not listen, and turns an unknown failure into `code`. */
export async function limited<T>(signal: AbortSignal | undefined, limitMs: number, code: string, run: (stop: AbortSignal) => Promise<T>) {
  const stop = AbortSignal.timeout(limitMs);
  const combined = signal ? AbortSignal.any([stop, signal]) : stop;
  const timeout = new LumenError('embeddings_timeout', 504);
  let abort: (() => void) | undefined;
  try {
    if (combined.aborted) throw timeout;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(timeout);
      combined.addEventListener('abort', abort, { once: true });
    });
    return await Promise.race([cancelled, run(combined)]);
  } catch (error) {
    if (combined.aborted) throw timeout;
    if (error instanceof LumenError) throw error;
    throw new LumenError(code, 502);
  } finally {
    if (abort) combined.removeEventListener('abort', abort);
  }
}

async function requestVectors(config: EmbeddingConfig, input: string[], fetcher: Fetch | undefined, signal: AbortSignal, reportTokens?: (tokens: number) => void) {
  const response = await localFetch(config.baseURL, fetcher)(config.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: config.model, input, ...(config.provider === 'ollama' ? { options: { num_ctx: CONTEXT } } : {}) }),
    signal,
  });
  if (!response.ok) throw new LumenError('embeddings_unavailable', 502);
  const body = await responseJson(response, input.length * MAX_DIMENSIONS * 32 + 16_384, signal) as {
    embeddings?: unknown;
    data?: unknown;
    prompt_eval_count?: number;
    usage?: { prompt_tokens?: number };
  } | null;
  const data = config.provider === 'ollama' ? body?.embeddings : body?.data;
  if (!Array.isArray(data) || data.length !== input.length) throw new LumenError('embeddings_invalid_response', 502);
  // OpenAI-compatible providers may return data out of input order. Index is optional.
  const values: unknown[] = config.provider === 'ollama' ? data : [];
  if (config.provider === 'lmstudio') {
    const seen = new Set<number>();
    for (const [position, item] of data.entries()) {
      const index = item?.index ?? position;
      if (!Number.isInteger(index) || index < 0 || index >= input.length || seen.has(index)) {
        throw new LumenError('embeddings_invalid_response', 502);
      }
      seen.add(index);
      values[index] = item?.embedding;
    }
  }
  const vectors = values.map(parseVector);
  const dimensions = vectors[0]?.length;
  if (!dimensions || !vectors.every((vector) => vector?.length === dimensions)) {
    throw new LumenError('embeddings_invalid_response', 502);
  }
  signal.throwIfAborted();
  const inputTokens = body?.prompt_eval_count ?? body?.usage?.prompt_tokens;
  if (typeof inputTokens === 'number' && Number.isSafeInteger(inputTokens) && inputTokens >= 0) reportTokens?.(inputTokens);
  return vectors as Float32Array[];
}
