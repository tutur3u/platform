import type { LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
import type { Dispatcher } from 'undici';
import { readBoundedResponseBytes } from '../read-bounded-response';
import { withPublicFetchSignal } from './deadline';
import {
  type PublicHostResolver,
  type PublicUrlValidation,
  resolvePublicFetchDestination,
  usesNativeWorkerFetch,
} from './destination';
import type { WorkerHostResolver } from './worker-dns';

export {
  type PublicHostResolver,
  PublicUrlPolicyError,
  type PublicUrlValidation,
  resolvePublicFetchDestination,
  resolvePublicUrlRecords,
} from './destination';

type PublicResponse = Pick<Response, 'body' | 'headers' | 'ok' | 'status'> &
  Partial<Pick<Response, 'statusText'>>;
const FETCH_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type PinnedPublicFetch<H extends HeadersInit> = (
  url: URL,
  init: {
    cache?: 'no-store';
    dispatcher: Dispatcher;
    headers: H | Headers;
    method?: string;
    redirect: 'manual' | 'error';
    body?: BodyInit | null;
    signal: AbortSignal;
  }
) => Promise<PublicResponse>;

export interface PublicFetchDependencies<H extends HeadersInit> {
  createDispatcher?: (record: LookupAddress) => Dispatcher;
  fetchImpl?: PinnedPublicFetch<H>;
  resolveHost?: PublicHostResolver;
  resolveWorkerHost?: WorkerHostResolver;
}

interface PublicFetchOptions<H extends HeadersInit> {
  validation: PublicUrlValidation;
  cache?: 'no-store';
  headers: H;
  method?: string;
  maxRedirects: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxBytes: number;
  redirectMode?: 'error';
  redirectError?: string;
  body?: BodyInit | null;
  statusError?: (status: number) => string;
  tooLargeMessage?: string;
  // Status-reporting callers consume a bounded prefix even on HTTP errors.
  reportStatus?: boolean;
  truncate?: boolean;
  maxTextChars?: number;
  stripFragment?: boolean;
  readBody?: (
    headers: Headers,
    response: Pick<Response, 'ok' | 'status'>
  ) => boolean;
  dependencies?: PublicFetchDependencies<H>;
  disposeDispatcher?: (dispatcher: Dispatcher) => Promise<void>;
}

export function createPinnedPublicLookup(
  records: readonly LookupAddress[]
): LookupFunction {
  return (_hostname, options, callback) => {
    const { family, all } =
      typeof options === 'number'
        ? { family: options, all: false }
        : (options ?? {});
    const requestedFamily =
      family === 'IPv4' ? 4 : family === 'IPv6' ? 6 : family;
    const candidates = requestedFamily
      ? records.filter((record) => record.family === requestedFamily)
      : records;
    const first = candidates[0];
    if (!first) {
      callback(new Error('No vetted address for the requested IP family'), '');
    } else if (all) {
      callback(null, candidates.slice());
    } else {
      callback(null, first.address, first.family);
    }
  };
}

async function readBodyPrefix(
  body: PublicResponse['body'],
  maxBytes: number,
  maxTextChars: number | undefined,
  signal: AbortSignal
) {
  const reader = body?.getReader();
  if (!reader) return new Uint8Array(0);

  const decoder = maxTextChars === undefined ? undefined : new TextDecoder();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let chars = 0;
  try {
    while (
      bytes < maxBytes &&
      (maxTextChars === undefined || chars < maxTextChars)
    ) {
      const { done, value } = await withPublicFetchSignal(
        () => reader.read(),
        signal
      );
      if (done) break;
      const chunk = value.subarray(0, maxBytes - bytes);
      chunks.push(chunk);
      bytes += chunk.byteLength;
      chars += decoder?.decode(chunk, { stream: true }).length ?? 0;
    }
  } finally {
    await reader.cancel().catch(() => null);
    reader.releaseLock();
  }

  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function dispatchWithSignal(
  dispatch: () => Promise<PublicResponse>,
  signal: AbortSignal
) {
  return withPublicFetchSignal(async () => {
    const response = await dispatch();
    if (signal.aborted) {
      await response.body?.cancel().catch(() => undefined);
      signal.throwIfAborted();
    }
    return response;
  }, signal);
}

export async function closePublicDispatcher(dispatcher: Dispatcher) {
  await dispatcher.close().catch(() => null);
}

export async function fetchPublicUrl<H extends HeadersInit>(
  input: string | URL,
  options: PublicFetchOptions<H>
) {
  if (!Number.isSafeInteger(options.maxRedirects) || options.maxRedirects < 0) {
    throw new RangeError('maxRedirects must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative safe integer');
  }
  const worker = usesNativeWorkerFetch();
  let url = new URL(input);
  let headers: H | Headers = options.headers;

  for (let hop = 0; ; hop += 1) {
    if (options.stripFragment) url.hash = '';
    const timeout =
      options.timeoutMs === undefined
        ? undefined
        : AbortSignal.timeout(options.timeoutMs);
    const signal =
      timeout && options.signal
        ? AbortSignal.any([timeout, options.signal])
        : (timeout ?? options.signal ?? new AbortController().signal);
    const init = {
      ...(options.cache ? { cache: options.cache } : {}),
      headers,
      method: options.method,
      redirect: 'manual' as const,
      signal,
      ...(options.body === undefined ? {} : { body: options.body }),
    };
    let dispatcher: Dispatcher | undefined;
    let response: PublicResponse | undefined;
    try {
      const records = await resolvePublicFetchDestination(
        url,
        options.validation,
        { signal, ...options.dependencies }
      );
      if (worker) {
        response = await dispatchWithSignal(
          () => globalThis.fetch(url, init),
          signal
        );
      } else {
        const { Agent, fetch } = await import('undici');
        signal.throwIfAborted();
        const recordsToPin = options.validation.ipv4Only
          ? [records[0]]
          : records;
        const pinned =
          options.dependencies?.createDispatcher?.(records[0]) ??
          new Agent({
            connect: { lookup: createPinnedPublicLookup(recordsToPin) },
          });
        dispatcher = pinned;
        const fetchImpl =
          options.dependencies?.fetchImpl ??
          (fetch as unknown as PinnedPublicFetch<H>);
        response = await dispatchWithSignal(
          () =>
            fetchImpl(url, {
              ...init,
              dispatcher: pinned,
              redirect: options.redirectMode ?? 'manual',
            }),
          signal
        );
      }

      if (
        options.redirectMode === 'error' &&
        FETCH_REDIRECT_STATUSES.has(response.status)
      ) {
        throw new TypeError('fetch failed', {
          cause: new Error('unexpected redirect'),
        });
      }

      if (
        !options.reportStatus &&
        response.status >= 300 &&
        response.status < 400
      ) {
        const location = response.headers.get('location');
        if (!location || hop === options.maxRedirects) {
          throw new Error(
            options.redirectError ?? 'public_fetch_redirect_limit'
          );
        }
        const nextUrl = new URL(location, url);
        if (nextUrl.origin !== url.origin) {
          const sanitized = new Headers(headers);
          sanitized.delete('authorization');
          sanitized.delete('cookie');
          sanitized.delete('proxy-authorization');
          headers = sanitized;
        }
        url = nextUrl;
        continue;
      }
      if (!options.reportStatus && !response.ok) {
        throw new Error(
          options.statusError?.(response.status) ??
            `public_fetch_failed_${response.status}`
        );
      }

      let bytes: Uint8Array = new Uint8Array(0);
      if (options.readBody?.(response.headers, response) !== false) {
        bytes = options.truncate
          ? await readBodyPrefix(
              response.body,
              options.maxBytes,
              options.maxTextChars,
              signal
            )
          : await readBoundedResponseBytes({
              response,
              signal,
              maxBytes: options.maxBytes,
              tooLargeMessage: options.tooLargeMessage,
            });
      }
      return {
        bytes,
        finalUrl: url,
        headers: response.headers,
        ok: response.ok,
        status: response.status,
        statusText: response.statusText ?? '',
      };
    } finally {
      await response?.body?.cancel().catch(() => null);
      if (dispatcher) {
        await (options.disposeDispatcher ?? closePublicDispatcher)(dispatcher);
      }
    }
  }
}
