import { z } from 'zod';
import { LumenError, offlineOn } from '../errors';
import { failedResponseCode } from '../llm/local-errors';
import { localFetch } from '../llm/local-fetch';
import { isOffline } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional();
const running = z.object({ models: z.array(z.object({
  name: z.string().max(200), context_length: z.number().int().positive().max(100_000_000).optional(), size: bytes, expires_at: z.string().max(60).optional().catch(undefined),
})).max(2_000) });
/** Set for a model that Ollama passes on to another computer, its cloud included, whatever name the model was given. */
export const ollamaRemote = { remote_host: z.unknown().optional(), remote_model: z.unknown().optional() };
const shown = z.object({ ...ollamaRemote, details: z.object({ format: z.string().optional().catch(undefined) }).optional().catch(undefined) });
export const runsElsewhere = (model: { remote_host?: unknown; remote_model?: unknown }) => Boolean(model.remote_host || model.remote_model);
const LIST_MS = 1_500;
const SHOW_MS = 10_000;
/** How long a model Lumen loaded stays in memory after its last answer. Ollama's own five minutes would load it again between two questions. */
export const KEEP_LOADED = '30m';

/** Ollama adds `latest` to a name without a tag. */
export const sameOllama = (name: string, model: string) => name === model || name === `${model}:latest`;

/** Undefined for a server that is not Ollama and answers something else. */
function readShown(text: string) {
  try {
    return shown.safeParse(JSON.parse(text)).data;
  } catch {
    return;
  }
}

/**
 * Refuses a model that Ollama would pass on to another computer. Asked before every run, because a saved name can be
 * given to another model at any time. Without an answer nothing is sent; one that does not know the model says so itself.
 * `root` is where the run itself goes, so both reach the same server. False when the answer says nothing about the model:
 * neither what it is nor, with 404, that there is no such model or question here.
 * Offline only Ollama's own words about a file on this computer will do: another program at its address could pass the words on.
 */
export async function checkRunsHere(baseURL: string, model: string, signal: AbortSignal, fetcher?: Fetch, root = new URL(baseURL).origin) {
  const response = await localFetch(baseURL, fetcher)(`${root}/api/show`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal: AbortSignal.any([signal, AbortSignal.timeout(SHOW_MS)]),
  });
  if (response.status >= 500) throw new LumenError('provider_error', 502, `HTTP ${response.status}`);
  const found = response.ok ? readShown(await response.text()) : undefined;
  if (found && runsElsewhere(found)) throw new LumenError('local_model_elsewhere', 409);
  if (isOffline() && !found?.details?.format) throw offlineOn('offline_unproven');
  return Boolean(found) || response.status === 404;
}

/** The models in Ollama's memory and what each takes. Undefined when it does not say. */
export async function ollamaLoaded(baseURL: string, fetcher?: Fetch, signal?: AbortSignal) {
  try {
    const response = await localFetch(baseURL, fetcher)(`${new URL(baseURL).origin}/api/ps`, { signal: AbortSignal.any([AbortSignal.timeout(LIST_MS), ...(signal ? [signal] : [])]) });
    const parsed = response.ok ? running.safeParse(await response.json()) : undefined;
    return parsed?.success ? parsed.data.models : undefined;
  } catch {
    signal?.throwIfAborted();
    return;
  }
}

export async function unloadOllama(baseURL: string, model: string, signal: AbortSignal, fetcher?: Fetch) {
  // A request without a prompt that keeps the model for no time clears it at once.
  const response = await localFetch(baseURL, fetcher)(`${new URL(baseURL).origin}/api/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, keep_alive: 0, stream: false }), signal,
  }).catch(() => { signal.throwIfAborted(); throw new LumenError('local_runtime_unavailable', 502); });
  if (!response.ok) throw new LumenError('local_model_request_failed', 502);
}

/** Deletes a model for good. Ollama itself removes its files, and keeps those that another model shares. */
export async function deleteOllama(baseURL: string, model: string, signal: AbortSignal, fetcher?: Fetch) {
  const response = await localFetch(baseURL, fetcher)(`${new URL(baseURL).origin}/api/delete`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal,
  }).catch(() => { signal.throwIfAborted(); throw new LumenError('local_runtime_unavailable', 502); });
  if (response.status === 404) throw new LumenError('local_model_not_found', 409);
  if (!response.ok) throw new LumenError('local_model_request_failed', 502);
}

/** Loads a model with this context length and asks it nothing. Ollama waits for running answers before it loads one again. */
export async function loadOllama(baseURL: string, model: string, context: number, signal: AbortSignal, fetcher?: Fetch) {
  const response = await localFetch(baseURL, fetcher)(`${new URL(baseURL).origin}/api/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: false, keep_alive: KEEP_LOADED, options: { num_ctx: context } }), signal,
  }).catch(() => { signal.throwIfAborted(); throw new LumenError('local_runtime_unavailable', 502); });
  if (!response.ok) throw new LumenError(await failedResponseCode(response) ?? 'local_load_failed', 502);
  await response.body?.cancel();
}
