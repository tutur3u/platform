import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  isBlockedLocalHostname,
  isIpLiteral,
  isPlatformHostname,
  isPrivateOrReservedIp,
  normalizeHostname,
  normalizeIpLiteral,
  type PrivateIpPolicyOptions,
} from '../public-url-policy';
import { withPublicFetchSignal } from './deadline';
import {
  resolveWorkerHost as defaultWorkerResolver,
  type WorkerHostResolver,
} from './worker-dns';

export type PublicHostResolver = (hostname: string) => Promise<LookupAddress[]>;

export interface PublicUrlValidation {
  httpsOnly?: boolean;
  rejectIpLiterals?: boolean;
  /** Node pins IPv4. Workers require vetted A records and use native routing. */
  ipv4Only?: (address: string) => boolean;
  blockPlatformHosts?: boolean;
  /** Exact normalized hostnames exempt from platform blocking on each hop. */
  allowedPlatformHostnames?: readonly string[];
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

export class PublicUrlPolicyError extends Error {}

function validatePublicUrl(
  url: URL,
  validation: PublicUrlValidation,
  worker = false
) {
  const { errors, httpsOnly, literalIpOptions } = validation;
  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) {
    throw new PublicUrlPolicyError(errors.scheme);
  }
  if (url.username || url.password)
    throw new PublicUrlPolicyError(errors.credentials);
  if (url.port === '0') throw new PublicUrlPolicyError(errors.port);
  if (
    isBlockedLocalHostname(url.hostname) ||
    ((worker || validation.rejectIpLiterals) && isIpLiteral(url.hostname)) ||
    (validation.blockPlatformHosts &&
      isPlatformHostname(url.hostname) &&
      !validation.allowedPlatformHostnames?.includes(
        normalizeHostname(url.hostname)
      )) ||
    isPrivateOrReservedIp(url.hostname, literalIpOptions)
  ) {
    throw new PublicUrlPolicyError(errors.host);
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
  resolveHost: PublicHostResolver = validation.ipv4Only
    ? (hostname) => lookup(hostname, { all: true, family: 4 })
    : resolvePublicHost
) {
  validatePublicUrl(url, validation);
  const {
    errors,
    normalizeHostname: normalizeLookupHostname,
    resolvedIpOptions,
  } = validation;
  const records = await resolveHost(
    normalizeLookupHostname ? normalizeIpLiteral(url.hostname) : url.hostname
  );
  const vetted = validateResolvedRecords(records, errors, resolvedIpOptions);
  if (validation.ipv4Only)
    validateIpv4Records(vetted, validation.ipv4Only, errors);
  return vetted;
}

function validateResolvedRecords(
  records: LookupAddress[],
  errors: PublicUrlValidation['errors'],
  resolvedIpOptions?: PrivateIpPolicyOptions
) {
  if (records.length === 0)
    throw new PublicUrlPolicyError(errors.emptyDns ?? errors.dns);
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
    throw new PublicUrlPolicyError(errors.dns);
  }
  return records as [LookupAddress, ...LookupAddress[]];
}

function validateIpv4Records(
  records: LookupAddress[],
  allowed: NonNullable<PublicUrlValidation['ipv4Only']>,
  errors: PublicUrlValidation['errors']
) {
  if (
    records.length === 0 ||
    records.some(({ address, family }) => family !== 4 || !allowed(address))
  ) {
    throw new PublicUrlPolicyError(errors.dns);
  }
}

export function usesNativeWorkerFetch() {
  // Workerd exposes this runtime-owned user agent with nodejs_compat enabled.
  return globalThis.navigator?.userAgent === 'Cloudflare-Workers';
}

export async function resolvePublicFetchDestination(
  url: URL,
  validation: PublicUrlValidation,
  {
    signal,
    resolveHost,
    resolveWorkerHost = defaultWorkerResolver,
  }: {
    signal: AbortSignal;
    resolveHost?: PublicHostResolver;
    resolveWorkerHost?: WorkerHostResolver;
  }
) {
  if (!usesNativeWorkerFetch()) {
    return withPublicFetchSignal(
      () => resolvePublicUrlRecords(url, validation, resolveHost),
      signal
    );
  }

  validatePublicUrl(url, validation, true);
  const { errors, ipv4Only, resolvedIpOptions } = validation;
  const records = await withPublicFetchSignal(
    () => resolveWorkerHost(normalizeHostname(url.hostname), signal),
    signal
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    throw new PublicUrlPolicyError(errors.dns, { cause: error });
  });
  // Native fetch resolves again. The pre-check complements the hosted
  // global_fetch_strictly_public routing boundary without pinning DNS.
  const vetted = validateResolvedRecords(records, errors, resolvedIpOptions);
  if (ipv4Only) {
    validateIpv4Records(
      vetted.filter(({ family }) => family === 4),
      ipv4Only,
      errors
    );
  }
  return vetted;
}
