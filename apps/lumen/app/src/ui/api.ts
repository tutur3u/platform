import { projectId, readPreference, writePreference } from './preferences';

const TOKEN_KEY = 'lumen.token';
let token = '';
const projectHeaders: Record<string, string> = projectId ? { 'x-lumen-project': projectId } : {};

/** Takes the session token from the link, then removes it from the address bar. */
export function adoptToken() {
  const match = /[#&]token=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (match?.[1]) {
    token = match[1];
    writePreference(TOKEN_KEY, token);
    history.replaceState(null, '', location.pathname);
  } else {
    token = readPreference(TOKEN_KEY) ?? '';
  }
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string
  ) {
    super(code);
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        ...projectHeaders, 'x-lumen-token': token,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw new ApiError('cancelled');
    connection.set(true);
    throw new ApiError('offline');
  }
  const payload = await response.json().catch(() => null);
  if (response.ok) connection.set(false);
  else if (response.status === 401) connection.set('unauthorized');
  if (!response.ok) {
    throw new ApiError(payload?.error ?? 'internal_error', payload?.detail);
  }
  return payload as T;
}

/**
 * Posts and reads a newline-delimited JSON response, one event per line, as it arrives. A failed
 * response before the stream starts throws like `api`; an `error` event ends it with that code.
 */
export async function apiStream<E extends { type: string }>(
  path: string,
  options: { body: unknown; signal?: AbortSignal; onEvent: (event: E) => void; fetch?: typeof fetch }
): Promise<void> {
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(path, {
      method: 'POST',
      headers: { ...projectHeaders, 'x-lumen-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(options.body),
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
    throw new ApiError(payload?.error ?? 'internal_error', payload?.detail);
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
    if (event.type === 'error') throw new ApiError(String((event as { code?: unknown }).code ?? 'internal_error'));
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
      else reject(new ApiError(request.response?.error ?? 'internal_error'));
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
    throw new ApiError(payload?.error ?? 'offline', payload?.detail);
  }
  return response;
}

export async function apiBlob(path: string) {
  return (await apiDownload(path)).blob();
}

let offline: boolean | 'unauthorized' = false;
const listeners = new Set<() => void>();
export const connection = {
  read: () => offline,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  set(value: boolean | 'unauthorized') {
    if (offline === value) return;
    offline = value;
    for (const listener of listeners) listener();
  },
};
