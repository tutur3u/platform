import type { LookupAddress } from 'node:dns';
import {
  createPinnedPublicLookup,
  type PublicHostResolver,
  type PublicUrlValidation,
  resolvePublicUrlRecords,
} from '@tuturuuu/utils/public-fetch/server';
import { isPrivateOrReservedIp } from '@tuturuuu/utils/public-url-policy';

export type ManagedAssetResolver = PublicHostResolver;

const PRIVATE_ADDRESS =
  'Asset source resolves to a private or reserved address';

export const ASSET_URL_VALIDATION: PublicUrlValidation = {
  blockPlatformHosts: true,
  normalizeHostname: true,
  errors: {
    scheme: 'Only HTTP(S) asset sources are allowed',
    credentials: 'Asset source credentials are not allowed',
    port: 'Asset source port is invalid',
    host: PRIVATE_ADDRESS,
    dns: PRIVATE_ADDRESS,
  },
};

export function isPrivateNetworkAddress(address: string) {
  return isPrivateOrReservedIp(address, { failClosedOnNonIp: true });
}

export async function resolveSafeManagedAssetAddress(
  url: URL,
  resolveHost?: ManagedAssetResolver
) {
  const records = await resolvePublicUrlRecords(
    url,
    ASSET_URL_VALIDATION,
    resolveHost
  );
  return records[0];
}

export function createManagedAssetPinnedLookup(record: LookupAddress) {
  return createPinnedPublicLookup([record]);
}
