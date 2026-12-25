import { LumenError } from '../errors';
import type { LocalReply } from './local-fetch';

/** What a local server's own error text means. The text itself is never shown, stored or logged. */
const CAUSES: readonly [RegExp, string][] = [
  [/exceed_context_size|exceeds? the (?:available |maximum )?context|context (?:length|size|window) (?:of|exceeded)|context overflow|n_keep.{0,40}n_ctx|greater than the context/i, 'local_context_exceeded'],
  [/insufficient (?:system )?(?:resources|memory)|out of memory|not enough (?:system )?memory|requires more (?:system )?memory|failed to allocate|resource guardrails/i, 'local_memory'],
  [/no lm runtime found|no (?:compatible )?(?:runtime|engine) (?:found|installed)/i, 'local_engine_missing'],
  [/no models? (?:is |are )?(?:currently )?loaded|please load a model/i, 'local_no_model'],
  [/model (?:was |has been |is |got )?(?:unloaded|crashed|has crashed|not loaded)|model has unloaded|runner process has terminated|llama runner/i, 'local_model_stopped'],
  [/model_not_found|model .{0,220}not found|no model found|invalid model identifier/i, 'provider_model_not_found'],
  [/failed to load model|model_load_failed|error loading model|unable to load model/i, 'local_load_failed'],
];

export function localErrorCode(text: unknown): string | undefined {
  if (typeof text !== 'string' || !text) return;
  const start = text.slice(0, 4_000);
  return CAUSES.find(([pattern]) => pattern.test(start))?.[1];
}

const MAX_ERROR_BYTES = 8 * 1024;
const MAX_ERROR_WAIT = 3_000;

/** Reads the start of a failed response, only to tell its cause. A server that never ends it is not waited for. */
export async function failedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  const late = setTimeout(() => void reader.cancel().catch(() => {}), MAX_ERROR_WAIT);
  let text = '';
  try {
    for (let bytes = 0; bytes < MAX_ERROR_BYTES;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } catch { /* The status alone is still useful. */ } finally {
    clearTimeout(late);
    void reader.cancel().catch(() => {});
  }
  return text;
}

export const failedResponseCode = async (response: Response) => localErrorCode(await failedText(response));

/** The model declined. Its words about that are neither an answer nor an error of the server, so nothing usable came. */
export const declined = () => new LumenError('generation_empty', 502);

/**
 * A reply that is not whole ends as one from a cloud model does. Cut short, it can still be read by a person, but not by
 * a `program` that needs all of it.
 */
export function checkEnding(reply: LocalReply, text: string, program: boolean) {
  if (reply.declined) throw declined();
  if (reply.ending === 'content_filter') throw new LumenError('provider_filtered', 502);
  if (reply.ending !== 'length') return;
  // The code by which a program knows to ask for less.
  if (program) throw new LumenError('model_output_limit', 502);
  // All of the allowance went into reasoning, so there is no answer to show.
  if (!text.trim()) throw new LumenError('local_output_limit', 502);
}

/** `answered`: whether the server had already begun its reply when it failed. */
export function toLocalError(error: unknown, cause?: string, answered = false): LumenError {
  if (error instanceof LumenError) return error;
  const details = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  const known = cause ?? localErrorCode(details?.message);
  if (known) return new LumenError(known, 502);
  const status = typeof details?.status === 'number' ? details.status : Number(details?.code);
  if (status === 404) return new LumenError('provider_model_not_found', 502);
  if (Number.isInteger(status) && status >= 400) return new LumenError('provider_error', 502, `HTTP ${status}`);
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError' || name === 'APIUserAbortError') {
    return new LumenError('provider_timeout', 504);
  }
  return new LumenError(answered ? 'local_stopped' : 'local_unreachable', 502);
}
