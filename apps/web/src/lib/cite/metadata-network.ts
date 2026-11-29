import 'server-only';

import { isIPv4 } from 'node:net';
import {
  fetchPublicUrl,
  type PublicUrlValidation,
} from '@tuturuuu/utils/public-fetch/server';
import type { Dispatcher } from 'undici';

export const METADATA_MAX_BYTES = 256 * 1024;
export const METADATA_TIMEOUT_MS = 5000;
export const WEBPAGE_HOSTS = new Set([
  'en.wikipedia.org',
  'www.nature.com',
  'arxiv.org',
]);

export class CitationLookupError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_INPUT'
      | 'NOT_FOUND'
      | 'UPSTREAM_ERROR'
      | 'TIMEOUT'
      | 'RESPONSE_TOO_LARGE',
    public readonly status: number
  ) {
    super(code);
  }
}

type MetadataFetch = (
  url: URL,
  init: {
    dispatcher: Dispatcher;
    headers: Record<string, string>;
    redirect: 'manual';
    signal: AbortSignal;
  }
) => Promise<Pick<Response, 'ok' | 'status' | 'headers' | 'body'>>;

export interface MetadataNetwork {
  resolve: (hostname: string) => Promise<{ address: string; family: number }[]>;
  dispatcher: (address: string, hostname: string) => Dispatcher;
  fetch: MetadataFetch;
  timeoutMs?: number;
}

const METADATA_HOSTS = new Set([
  'api.crossref.org',
  'openlibrary.org',
  'api.openalex.org',
  ...WEBPAGE_HOSTS,
]);
const METADATA_VALIDATION: PublicUrlValidation = {
  httpsOnly: true,
  ipv4Only: isGlobalMetadataAddress,
  errors: {
    scheme: 'INVALID_INPUT',
    credentials: 'INVALID_INPUT',
    port: 'INVALID_INPUT',
    host: 'INVALID_INPUT',
    dns: 'UPSTREAM_ERROR',
  },
};

/** Only globally routable IPv4 is admitted; IPv6 is deliberately unsupported. */
export function isGlobalMetadataAddress(address: string) {
  if (!isIPv4(address)) return false;
  const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export async function readBoundedText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal?: AbortSignal
) {
  if (!body) return '';
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      if (signal?.aborted) throw new CitationLookupError('TIMEOUT', 504);
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes)
        throw new CitationLookupError('RESPONSE_TOO_LARGE', 413);
      text += decoder.decode(value, { stream: true });
    }
    if (signal?.aborted) throw new CitationLookupError('TIMEOUT', 504);
    return text + decoder.decode();
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** One request, no redirects or retries; DNS, headers and decoded body share a deadline. */
export async function fetchMetadataText(
  url: URL,
  kind: 'json' | 'html',
  network?: MetadataNetwork,
  limits: { deadline?: number; maxBytes?: number; signal?: AbortSignal } = {}
) {
  if (limits.signal?.aborted)
    throw new DOMException('Citation lookup aborted', 'AbortError');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !METADATA_HOSTS.has(url.hostname)
  )
    throw new CitationLookupError('INVALID_INPUT', 400);

  const timeoutMs = Math.min(
    network?.timeoutMs ?? METADATA_TIMEOUT_MS,
    limits.deadline === undefined
      ? METADATA_TIMEOUT_MS
      : limits.deadline - Date.now()
  );
  if (timeoutMs <= 0) throw new CitationLookupError('TIMEOUT', 504);
  const maxBytes = Math.min(
    limits.maxBytes ?? METADATA_MAX_BYTES,
    METADATA_MAX_BYTES
  );
  if (maxBytes <= 0) throw new CitationLookupError('RESPONSE_TOO_LARGE', 502);

  const timeout = AbortSignal.timeout(Math.floor(timeoutMs));
  const signal = limits.signal
    ? AbortSignal.any([limits.signal, timeout])
    : timeout;
  const mediaType = kind === 'json' ? 'application/json' : 'text/html';
  const requestHeaders = {
    Accept: mediaType,
    'User-Agent': 'Tuturuuu-Cite/1.0',
    Host: url.hostname,
  };
  try {
    const { bytes } = await fetchPublicUrl(url, {
      validation: METADATA_VALIDATION,
      headers: requestHeaders,
      maxRedirects: 0,
      maxBytes: Math.floor(maxBytes),
      signal,
      reportStatus: true,
      tooLargeMessage: 'RESPONSE_TOO_LARGE',
      dependencies: network && {
        resolveHost: network.resolve,
        createDispatcher: ({ address }) =>
          network.dispatcher(address, url.hostname),
        fetchImpl: (target, init) =>
          network.fetch(target, {
            ...init,
            redirect: 'manual',
            headers: requestHeaders,
          }),
      },
      disposeDispatcher: async (dispatcher) => {
        await dispatcher.destroy().catch(() => undefined);
      },
      readBody(headers, { ok, status }) {
        if (!ok) {
          throw new CitationLookupError(
            status === 404 ? 'NOT_FOUND' : 'UPSTREAM_ERROR',
            status === 404 ? 404 : 502
          );
        }
        const contentType = headers
          .get('content-type')
          ?.split(';')[0]
          ?.trim()
          .toLowerCase();
        if (contentType !== mediaType) {
          throw new CitationLookupError('UPSTREAM_ERROR', 502);
        }
        if (Number(headers.get('content-length')) > maxBytes) {
          throw new CitationLookupError('RESPONSE_TOO_LARGE', 502);
        }
        return true;
      },
    });
    return new TextDecoder().decode(bytes);
  } catch (error) {
    if (limits.signal?.aborted)
      throw new DOMException('Citation lookup aborted', 'AbortError');
    if (timeout.aborted) throw new CitationLookupError('TIMEOUT', 504);
    if (error instanceof CitationLookupError) throw error;
    if (error instanceof Error && error.message === 'RESPONSE_TOO_LARGE') {
      throw new CitationLookupError('RESPONSE_TOO_LARGE', 413);
    }
    throw new CitationLookupError('UPSTREAM_ERROR', 502);
  }
}
