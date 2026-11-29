import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import {
  isBlockedLocalHostname,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { Agent, type Dispatcher } from 'undici';

export type ManagedAssetResolver = (
  hostname: string
) => Promise<LookupAddress[]>;

export function isPrivateNetworkAddress(address: string) {
  return isPrivateOrReservedIp(address, { failClosedOnNonIp: true });
}

export async function resolveSafeManagedAssetAddress(
  url: URL,
  resolveHost: ManagedAssetResolver = resolveManagedAssetHost
) {
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP(S) asset sources are allowed');
  }
  if (url.username || url.password) {
    throw new Error('Asset source credentials are not allowed');
  }
  if (url.port === '0') {
    throw new Error('Asset source port is invalid');
  }

  const hostname = normalizeIpLiteral(url.hostname);
  if (isBlockedLocalHostname(hostname) || isPrivateOrReservedIp(hostname)) {
    throw new Error('Asset source resolves to a private or reserved address');
  }

  const addresses = await resolveHost(hostname);
  if (
    addresses.length === 0 ||
    addresses.some((result) => isPrivateNetworkAddress(result.address))
  ) {
    throw new Error('Asset source resolves to a private or reserved address');
  }
  return addresses[0] as LookupAddress;
}

export function createManagedAssetPinnedDispatcher(record: LookupAddress) {
  return new Agent({
    connect: {
      lookup: createManagedAssetPinnedLookup(record),
    },
  });
}

export function createManagedAssetPinnedLookup(
  record: LookupAddress
): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [record]);
      return;
    }
    callback(null, record.address, record.family);
  };
}

export async function closeManagedAssetDispatcher(dispatcher: Dispatcher) {
  await dispatcher.destroy().catch(() => null);
}

async function resolveManagedAssetHost(hostname: string) {
  const ipVersion = isIP(hostname);
  if (ipVersion) return [{ address: hostname, family: ipVersion }];
  return lookup(hostname, { all: true, verbatim: true });
}
