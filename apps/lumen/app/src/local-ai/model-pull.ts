import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { GEMMA } from '../embeddings/gemma-config';
import { LumenError } from '../errors';
import { localFetch } from '../llm/local-fetch';
import { offlineClosings, refuseLmStudio } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';
import { isSafeLocalModelId, isSafePullModelName, type ModelPurpose } from './catalog';
import { PATIENT, verifyArtifact } from './download';
import type { JobContext, ProgressPhase } from './jobs';
import { kindFromName } from './model-facts';
import type { RuntimeId } from './runtime-artifacts';

const LM_GEMMA_FILE = 'embeddinggemma-2-Q8_0.gguf';
const LM_MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/;
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const ollamaProgress = z.object({
  status: z.string().optional(), digest: z.string().optional(), error: z.string().optional(),
  completed: count.optional(), total: count.optional(),
});

export type { ModelPurpose } from './catalog';

export interface OllamaProgressUpdate {
  status?: string;
  digest?: string;
  completed?: number;
  total?: number;
  phase?: ProgressPhase;
  done: boolean;
}

export function classifyOllamaPhase(status?: string): ProgressPhase | undefined {
  if (!status) return undefined;
  const lower = status.trim().toLowerCase();
  if (lower === 'pulling manifest') return 'preparing';
  if (lower.startsWith('pulling ')) return 'downloading';
  if (lower.startsWith('verifying') || lower.startsWith('writing')) return 'verifying';
  if (lower === 'success') return 'loading';
  return undefined;
}

/** Validates one NDJSON progress line from Ollama's `/api/pull` stream without echoing server text. */
/** How Ollama says that it could not reach the place it downloads from. */
const OFFLINE = /no such host|dial tcp|network is (?:unreachable|down)|connection (?:refused|reset)|i\/o timeout|TLS handshake timeout/i;

export function parseOllamaProgressLine(line: string): OllamaProgressUpdate {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new LumenError('local_model_request_failed', 502);
  }
  const result = ollamaProgress.safeParse(parsed);
  // Only the cause is told. The text itself is never shown, stored or logged.
  if (result.success && result.data.error && OFFLINE.test(result.data.error.slice(0, 4_000))) throw new LumenError('local_download_offline', 502);
  if (!result.success || result.data.error) throw new LumenError('local_model_request_failed', 502);
  const { status, digest, completed, total } = result.data;
  return {
    status,
    digest,
    completed,
    total,
    phase: classifyOllamaPhase(status),
    done: status === 'success',
  };
}

export function modelPurpose(value: unknown): ModelPurpose {
  if (value === 'generate' || value === 'ask' || value === 'embeddings') return value;
  throw new LumenError('invalid_request');
}

export function canPull(id: RuntimeId, model: unknown): model is string {
  return isSafePullModelName(id, model);
}

export function assertLoopback(baseURL: string) {
  const host = new URL(baseURL).hostname;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) throw new LumenError('local_loopback_required', 409);
}

export async function pullModel(
  id: RuntimeId, baseURL: string, model: string, purpose: ModelPurpose, job: JobContext, fetcher?: Fetch, use = true
) {
  const request = localRequest(baseURL, job.signal, fetcher);
  // Lumen's own embedding model is always checked against its known contents.
  const check = use || model === GEMMA[id];
  if (id === 'ollama') {
    await pullOllama(request, model, job);
    return check ? useOllama(request, model, purpose) : model;
  }
  await pullLmStudio(request, model, job);
  if (!check) return model;
  return useLmStudio(request, model, purpose);
}

export function useLocalModel(
  id: RuntimeId, baseURL: string, model: string, purpose: ModelPurpose, signal: AbortSignal, fetcher?: Fetch
) {
  if (!isSafeLocalModelId(model)) throw new LumenError('local_model_name');
  const request = localRequest(baseURL, signal, fetcher);
  return id === 'ollama' ? useOllama(request, model, purpose) : useLmStudio(request, model, purpose);
}

function localRequest(baseURL: string, lifetime: AbortSignal, fetcher?: Fetch) {
  assertLoopback(baseURL);
  const origin = new URL(baseURL).origin;
  const send = localFetch(baseURL, fetcher);
  return async (path: string, body?: object, stream = false) => {
    const signal = stream ? lifetime : AbortSignal.any([lifetime, AbortSignal.timeout(120_000)]);
    try {
      const response = await send(origin + path, {
        signal, ...(stream ? PATIENT : {}),
        ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) throw new LumenError('local_model_request_failed', 502);
      return response;
    } catch (error) {
      lifetime.throwIfAborted();
      if (error instanceof LumenError) throw error;
      throw new LumenError('local_runtime_unavailable', 502);
    }
  };
}

type Request = ReturnType<typeof localRequest>;

async function pullOllama(request: Request, model: string, job: JobContext) {
  job.report({ completed: 0, phase: 'preparing', model });
  const response = await request('/api/pull', { model, stream: true }, true);
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new LumenError('local_model_request_failed', 502);
  const layers = new Map<string, { completed: number; total: number }>();
  let totals: { completed: number; total?: number } = { completed: 0 };
  let buffer = '';
  function accept(line: string) {
    const update = parseOllamaProgressLine(line);
    if (update.digest && update.total && layers.size < 128) {
      layers.set(update.digest, {
        completed: Math.min(update.completed ?? 0, update.total),
        total: update.total,
      });
      totals = [...layers.values()].reduce((sum, item) => ({
        completed: sum.completed + item.completed, total: (sum.total ?? 0) + item.total,
      }), { completed: 0, total: 0 });
      job.report({ ...totals, phase: update.phase ?? 'downloading', model });
    } else if (update.phase) {
      job.report({ ...totals, phase: update.phase, model });
    }
    return update.done;
  }
  try {
    for (;;) {
      const { value, done } = await reader.read();
      job.signal.throwIfAborted();
      if (done) break;
      buffer += value;
      if (buffer.length > 65_536) throw new LumenError('local_model_request_failed', 502);
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        if (line && accept(line)) return;
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
      }
    }
    if (buffer.trim() && accept(buffer.trim())) return;
    throw new LumenError('local_model_request_failed', 502);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function useOllama(request: Request, model: string, purpose: ModelPurpose) {
  if (model === GEMMA.ollama) {
    const tags = z.object({ models: z.array(z.object({ name: z.string(), digest: z.string() })).max(2_000) });
    const installed = tags.parse(await (await request('/api/tags')).json()).models.find((item) => item.name === model);
    if (installed?.digest.replace(/^sha256:/, '') !== GEMMA.ollamaDigest) throw new LumenError('download_integrity', 502);
  }
  const show = z.object({ capabilities: z.array(z.string()).optional() })
    .parse(await (await request('/api/show', { model })).json());
  const capability = purpose === 'embeddings' ? 'embedding' : 'completion';
  if (show.capabilities ? !show.capabilities.includes(capability) : purpose !== 'embeddings' && kindFromName(model) === 'embedding') throw new LumenError('local_model_purpose', 409);
  return model;
}

async function pullLmStudio(request: Request, model: string, job: JobContext) {
  refuseLmStudio();
  // LM Studio loads it by itself and has no way to be told to stop, so the person has to know. It may have the order already when the answer to it is cut off.
  const closings = offlineClosings();
  const checkOffline = () => { if (offlineClosings() !== closings) throw new LumenError('offline_lmstudio_loads', 409); };
  const cutOff = (error: unknown): never => { checkOffline(); throw error; };
  job.report({ completed: 0, phase: 'preparing', model });
  const result = z.object({ job_id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).optional(), status: z.string() })
    .parse(await (await request('/api/v1/models/download', {
      model: model === GEMMA.lmstudio ? `https://huggingface.co/${model}` : model,
      ...(model === GEMMA.lmstudio ? { quantization: 'Q8_0' } : {}),
    }).catch(cutOff)).json().catch(cutOff));
  if (['completed', 'already_downloaded'].includes(result.status)) {
    job.report({ completed: 0, phase: 'loading', model });
    return;
  }
  if (!result.job_id) throw new LumenError('local_model_request_failed', 502);
  const parse = z.object({ status: z.string(), downloaded_bytes: count.optional(), total_size_bytes: count.optional() });
  let last: { completed: number; total?: number } = { completed: 0 };
  for (;;) {
    job.signal.throwIfAborted();
    checkOffline();
    const progress = parse.parse(await (await request(`/api/v1/models/download/status/${result.job_id}`).catch(cutOff)).json().catch(cutOff));
    if (progress.status === 'completed') {
      job.report({ ...last, phase: 'loading', model });
      return;
    }
    if (progress.status === 'failed' || progress.status === 'paused') throw new LumenError('local_model_request_failed', 502);
    // Without a count there is nothing to measure, so no total is given either.
    last = progress.downloaded_bytes === undefined ? { completed: 0 } : { completed: progress.downloaded_bytes, total: progress.total_size_bytes };
    job.report({ ...last, phase: 'downloading', model });
    await Bun.sleep(1_000);
  }
}

async function useLmStudio(request: Request, model: string, purpose: ModelPurpose) {
  refuseLmStudio();
  const modelSchema = z.object({
    key: z.string().regex(LM_MODEL_ID), type: z.string(),
    quantization: z.object({ name: z.string().nullable() }).nullish(),
    selected_variant: z.string().regex(LM_MODEL_ID).optional(),
    loaded_instances: z.array(z.object({ id: z.string().regex(LM_MODEL_ID) })).optional(),
  });
  const { models } = z.object({ models: z.array(modelSchema).max(2_000) })
    .parse(await (await request('/api/v1/models')).json());
  const normalized = model.toLowerCase();
  const exact = models.find((item) => item.key.toLowerCase() === normalized || item.loaded_instances?.some((instance) => instance.id === model));
  const matches = models.filter((item) => item.key.toLowerCase().startsWith(`${normalized}/`) || item.key.toLowerCase().endsWith(`/${normalized}`));
  const found = exact ?? (matches.length === 1 ? matches[0] : undefined);
  if (!found) throw new LumenError('local_model_not_found', 409);
  if ((found.type === 'embedding') !== (purpose === 'embeddings')) throw new LumenError('local_model_purpose', 409);
  if (model === GEMMA.lmstudio || /embeddinggemma-2-gguf/i.test(found.key)) {
    const path = join(homedir(), '.lmstudio', 'models', ...GEMMA.lmstudio.split('/'), LM_GEMMA_FILE);
    const quantization = found.selected_variant?.split('@').at(-1) ?? found.quantization?.name;
    if ((quantization && quantization.toUpperCase() !== 'Q8_0') || !(await verifyArtifact(path, GEMMA.artifact))) {
      throw new LumenError('download_integrity', 502);
    }
  }
  if (found.loaded_instances?.[0]) return found.loaded_instances[0].id;
  const loaded = z.object({ instance_id: z.string().regex(LM_MODEL_ID) })
    .parse(await (await request('/api/v1/models/load', { model: found.key })).json());
  return loaded.instance_id;
}
