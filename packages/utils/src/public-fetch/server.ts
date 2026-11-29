import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import type { Dispatcher } from 'undici';
import {
  isBlockedLocalHostname,
  isIpLiteral,
  isPlatformHostname,
  isPrivateOrReservedIp,
  normalizeHostname,
  normalizeIpLiteral,
  type PrivateIpPolicyOptions,
} from '../public-url-policy';
import { readBoundedResponseBytes } from '../read-bounded-response';
import { resolveWorkerHost, type WorkerHostResolver } from './worker-dns';

export type PublicHostResolver = (hostname: string) => Promise<LookupAddress[]>;
type PublicResponse = Pick<Response, 'body' | 'headers' | 'ok' | 'status'>;

export type PinnedPublicFetch<H extends HeadersInit> = (
  url: URL,
  init: {
    cache?: 'no-store';
    dispatcher: Dispatcher;
    headers: H | Headers;
    method?: string;
    redirect: 'manual';
    signal: AbortSignal;
  }
) => Promise<PublicResponse>;

export interface PublicFetchDependencies<H extends HeadersInit> {
  createDispatcher?: (record: LookupAddress) => Dispatcher;
  fetchImpl?: PinnedPublicFetch<H>;
  resolveHost?: PublicHostResolver;
  resolveWorkerHost?: WorkerHostResolver;
}

export interface PublicUrlValidation {
  httpsOnly?: boolean;
  blockPlatformHosts?: boolean;
  normalizeHostname?: boolean;
  literalIpOptions?: PrivateIpPolicyOptions;
  resolvedIpOptions?: PrivateIpPolicyOptions;
  errors: {
    scheme: string;
    credentials: string;
    port: string;
    host: string;
    emptyDns?: string;
    dns: string;
  };
}

interface PublicFetchOptions<H extends HeadersInit> {
  validation: PublicUrlValidation;
  cache?: 'no-store';
  headers: H;
  method?: string;
  maxRedirects: number;
  timeoutMs: number;
  maxBytes: number;
  redirectError?: string;
  statusError?: (status: number) => string;
  tooLargeMessage?: string;
  // Status-reporting callers consume a bounded prefix even on HTTP errors.
  reportStatus?: boolean;
  truncate?: boolean;
  maxTextChars?: number;
  stripFragment?: boolean;
  readBody?: (headers: Headers) => boolean;
  dependencies?: PublicFetchDependencies<H>;
  disposeDispatcher?: (dispatcher: Dispatcher) => Promise<void>;
}

function validatePublicUrl(url: URL, validation: PublicUrlValidation) {
  const { errors, httpsOnly, literalIpOptions } = validation;
  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) {
    throw new Error(errors.scheme);
  }
  if (url.username || url.password) throw new Error(errors.credentials);
  if (url.port === '0') throw new Error(errors.port);
  if (
    isBlockedLocalHostname(url.hostname) ||
    (validation.blockPlatformHosts && isPlatformHostname(url.hostname)) ||
    isPrivateOrReservedIp(url.hostname, literalIpOptions)
  ) {
    throw new Error(errors.host);
  }
}

async function resolvePublicHost(hostname: string) {
  const address = normalizeIpLiteral(hostname);
  const family = isIP(address);
  if (family) return [{ address, family }];
  return lookup(hostname, { all: true, verbatim: true });
}

export async function resolvePublicUrlRecords(
  url: URL,
  validation: PublicUrlValidation,
  resolveHost: PublicHostResolver = resolvePublicHost
) {
  validatePublicUrl(url, validation);
  const { errors, normalizeHostname, resolvedIpOptions } = validation;
  const records = await resolveHost(
    normalizeHostname ? normalizeIpLiteral(url.hostname) : url.hostname
  );
  return validateResolvedRecords(records, errors, resolvedIpOptions);
}

function validateResolvedRecords(
  records: LookupAddress[],
  errors: PublicUrlValidation['errors'],
  resolvedIpOptions?: PrivateIpPolicyOptions
) {
  if (records.length === 0) throw new Error(errors.emptyDns ?? errors.dns);
  if (
    records.some(({ address, family }) => {
      return (
        isIP(address) !== family ||
        isPrivateOrReservedIp(address, {
          ...resolvedIpOptions,
          failClosedOnNonIp: true,
        })
      );
    })
  ) {
    throw new Error(errors.dns);
  }
  return records as [LookupAddress, ...LookupAddress[]];
}

async function resolveWithDeadline(
  resolve: () => Promise<LookupAddress[]>,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([resolve(), aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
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
  maxTextChars?: number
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
      const { done, value } = await reader.read();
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
  // Workers expose this runtime-owned user agent even with nodejs_compat.
  // The app's global_fetch_strictly_public flag keeps native fetch on public routing.
  const worker = globalThis.navigator?.userAgent === 'Cloudflare-Workers';
  let url = new URL(input);
  let headers: H | Headers = options.headers;

  for (let hop = 0; ; hop += 1) {
    if (options.stripFragment) url.hash = '';
    const init = {
      ...(options.cache ? { cache: options.cache } : {}),
      headers,
      method: options.method,
      redirect: 'manual' as const,
      signal: AbortSignal.timeout(options.timeoutMs),
    };
    let dispatcher: Dispatcher | undefined;
    let response: PublicResponse | undefined;
    try {
      if (worker) {
        validatePublicUrl(url, options.validation);
        const { errors } = options.validation;
        if (isIpLiteral(url.hostname)) throw new Error(errors.host);
        const resolver =
          options.dependencies?.resolveWorkerHost ?? resolveWorkerHost;
        const hostname = normalizeHostname(url.hostname);
        const records = await resolveWithDeadline(
          () => resolver(hostname, init.signal),
          init.signal
        ).catch((error: unknown) => {
          init.signal.throwIfAborted();
          throw new Error(errors.dns, { cause: error });
        });
        validateResolvedRecords(records, errors);
        init.signal.throwIfAborted();
        // Native fetch resolves again. The pre-check complements the hosted
        // global_fetch_strictly_public routing boundary without pinning DNS.
        response = await globalThis.fetch(url, init);
      } else {
        const records = await resolveWithDeadline(
          () =>
            resolvePublicUrlRecords(
              url,
              options.validation,
              options.dependencies?.resolveHost
            ),
          init.signal
        );
        init.signal.throwIfAborted();
        const { Agent, fetch } = await import('undici');
        dispatcher =
          options.dependencies?.createDispatcher?.(records[0]) ??
          new Agent({ connect: { lookup: createPinnedPublicLookup(records) } });
        const fetchImpl =
          options.dependencies?.fetchImpl ??
          (fetch as unknown as PinnedPublicFetch<H>);
        response = await fetchImpl(url, { ...init, dispatcher });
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
      if (options.readBody?.(response.headers) !== false) {
        bytes = options.truncate
          ? await readBodyPrefix(
              response.body,
              options.maxBytes,
              options.maxTextChars
            )
          : await readBoundedResponseBytes({
              response,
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
      };
    } finally {
      await response?.body?.cancel().catch(() => null);
      if (dispatcher) {
        await (options.disposeDispatcher ?? closePublicDispatcher)(dispatcher);
      }
    }
  }
}
