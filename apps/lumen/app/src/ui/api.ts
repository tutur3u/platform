import type { Spent } from '../usage/no-answer';
import { requests } from './request-activity';
import { projectId, readPreference, writePreference } from './preferences';

const TOKEN_KEY = 'lumen.token';
let token = '';
/** The session this browser had, while Lumen has not said yet whether it accepts the one from the link. */
let had: string | null = null;
const CHECK_MS = 5_000;
const projectHeaders: Record<string, string> = projectId ? { 'x-lumen-project': projectId } : {};

/**
 * Takes the session token from the link, then removes it from the address bar. Any website can open
 * such a link, so the token this browser already has stays until Lumen has accepted the new one.
 * Without an answer the page goes on with the new one, and the next request decides.
 */
export async function adoptToken() {
  const given = /[#&]token=([A-Za-z0-9_-]+)/.exec(location.hash)?.[1];
  const saved = readPreference(TOKEN_KEY) ?? '';
  token = given ?? saved;
  had = null;
  if (!given) return;
  history.replaceState(null, '', location.pathname);
  if (given === saved) return;
  const status = await fetch('/api/meta', { headers: { 'x-lumen-token': given }, signal: AbortSignal.timeout(CHECK_MS) }).then((response) => response.status, () => 0);
  if (status === 200) writePreference(TOKEN_KEY, given);
  else if (status !== 401) had = saved;
  else if (saved) token = saved;
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
    /** What was paid for an answer that did not come. */
    readonly spent?: Spent
  ) {
    super(code);
  }
}

/** The error of a refused request. Every one of them can be the first to hear that this window's project was deleted. */
function refusal(payload: { error?: string; detail?: string; spent?: Spent } | null, otherwise = 'internal_error') {
  if (payload?.error === 'workspace_deleted') projectDeleted.set(true);
  return new ApiError(payload?.error ?? otherwise, payload?.detail, payload?.spent);
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean; /** Another project than the one of this window. */ project?: string } = {}
): Promise<T> {
  const used = token;
  let response: Response;
  const done = options.method === 'POST' ? requests.start() : undefined;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        ...projectHeaders, ...(options.project && { 'x-lumen-project': options.project }), 'x-lumen-token': used,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      keepalive: options.keepalive,
    });
  } catch (error) {
    if (options.signal?.aborted) throw new ApiError('cancelled');
    connection.set(true);
    throw new ApiError('offline');
  } finally {
    done?.();
  }
  if (had !== null && used === token && (response.ok || response.status === 401)) {
    if (response.ok) writePreference(TOKEN_KEY, token);
    else token = had;
    had = null;
  }
  // Nothing was done for a refused request, so it can be sent again with the session that stayed.
  if (response.status === 401 && used !== token) return api(path, options);
  const payload = await response.json().catch(() => null);
  if (response.ok) connection.set(false);
  else if (response.status === 401) connection.set('unauthorized');
  if (!response.ok) {
    throw refusal(payload);
  }
  return payload as T;
}

/**
 * Posts and reads a newline-delimited JSON response, one event per line, as it arrives. A failed
 * response before the stream starts throws like `api`; an `error` event ends it with that code.
 */
export async function apiStream<E extends { type: string }>(
  path: string,
  options: { /** Absent to only watch what runs already. */ body?: unknown; signal?: AbortSignal; onEvent: (event: E) => void; fetch?: typeof fetch }
): Promise<void> {
  const done = requests.start();
  try { await readStream(path, options); } finally { done(); }
}

async function readStream<E extends { type: string }>(
  path: string, options: { body?: unknown; signal?: AbortSignal; onEvent: (event: E) => void; fetch?: typeof fetch }
): Promise<void> {
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(path, {
      ...(options.body === undefined ? { method: 'GET' } : { method: 'POST', body: JSON.stringify(options.body) }),
      headers: { ...projectHeaders, 'x-lumen-token': token, 'content-type': 'application/json' },
      signal: options.signal,
    });
  } catch {
    if (options.signal?.aborted) throw new ApiError('cancelled');
    connection.set(true);
    throw new ApiError('offline');
  }
  if (response.ok) connection.set(false);
  else if (response.status === 401) connection.set('unauthorized');
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => null);
    throw refusal(payload);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const handle = (line: string) => {
    if (!line.trim()) return;
    let event: E;
    try {
      event = JSON.parse(line) as E;
    } catch {
      throw new ApiError('internal_error');
    }
    if (event.type === 'error') {
      const { code, detail, spent } = event as { code?: unknown; detail?: unknown; spent?: Spent };
      throw new ApiError(String(code ?? 'internal_error'), typeof detail === 'string' ? detail : undefined, spent);
    }
    options.onEvent(event);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end = buffer.indexOf('\n');
      while (end >= 0) {
        handle(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf('\n');
      }
    }
    handle(buffer);
  } catch (error) {
    if (options.signal?.aborted) throw new ApiError('cancelled');
    throw error instanceof ApiError ? error : new ApiError('offline');
  }
}

/** XHR exposes actual upload progress; it uses the same authenticated local API. */
export function apiUpload<T>(path: string, body: unknown, progress: (ratio: number) => void, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    const finish = () => signal?.removeEventListener('abort', cancel);
    request.open('POST', path);
    request.setRequestHeader('x-lumen-token', token);
    if (projectId) request.setRequestHeader('x-lumen-project', projectId);
    request.setRequestHeader('content-type', 'application/json');
    request.responseType = 'json';
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(event.loaded / event.total);
    };
    request.onload = () => {
      finish();
      if (request.status >= 200 && request.status < 300) resolve(request.response as T);
      else reject(refusal(request.response));
    };
    request.onerror = () => { finish(); reject(new ApiError('offline')); };
    request.onabort = () => { finish(); reject(new ApiError('cancelled')); };
    if (signal?.aborted) { reject(new ApiError('cancelled')); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    request.send(JSON.stringify(body));
  });
}

export async function apiDownload(path: string) {
  const response = await fetch(path, { headers: { ...projectHeaders, 'x-lumen-token': token } }).catch(() => {
    connection.set(true);
    throw new ApiError('offline');
  });
  if (response.ok) connection.set(false);
  else if (response.status === 401) connection.set('unauthorized');
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw refusal(payload, 'offline');
  }
  return response;
}

export async function apiBlob(path: string) {
  return (await apiDownload(path)).blob();
}

/** One value that the page can follow. */
function signal<Value>(value: Value) {
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: Value) {
      if (value === next) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Whether Lumen cannot be reached, or does not accept this session. */
export const connection = signal<boolean | 'unauthorized'>(false);
/** Whether the project of this window was deleted, here or in another window. */
export const projectDeleted = signal(false);
