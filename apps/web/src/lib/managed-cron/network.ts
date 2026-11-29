import 'server-only';

import {
  closePublicDispatcher,
  fetchPublicUrl,
  type PinnedPublicFetch,
  type PublicFetchDependencies,
  type PublicHostResolver,
  type PublicUrlValidation,
  resolvePublicUrlRecords,
} from '@tuturuuu/utils/public-fetch/server';
import { isPrivateOrReservedIp } from '@tuturuuu/utils/public-url-policy';
import {
  MANAGED_CRON_MAX_RESPONSE_CHARS,
  type ManagedCronHttpMethod,
} from './validation';

export type ManagedCronFetch = PinnedPublicFetch<Headers>;
export type ManagedCronResolver = PublicHostResolver;
export type ManagedCronNetworkDependencies = PublicFetchDependencies<Headers>;

export { closePublicDispatcher as closeManagedCronDispatcher };

const CRON_VALIDATION: PublicUrlValidation = {
  httpsOnly: true,
  literalIpOptions: { allowMappedPublicIpv4: true },
  resolvedIpOptions: { allowMappedPublicIpv4: true },
  errors: {
    scheme: 'Managed cron endpoint must use HTTPS.',
    credentials: 'Managed cron endpoint cannot include credentials.',
    port: 'Managed cron endpoint port is invalid.',
    host: 'Managed cron endpoint must use a public hostname.',
    emptyDns: 'Managed cron endpoint resolved to no usable address.',
    dns: 'Managed cron endpoint resolved to a private network address.',
  },
};

export async function resolveSafeManagedCronAddress(
  url: URL,
  resolveHost?: ManagedCronResolver
) {
  const records = await resolvePublicUrlRecords(
    url,
    CRON_VALIDATION,
    resolveHost
  );
  return records[0];
}

export function isPrivateManagedCronIp(value: string) {
  return isPrivateOrReservedIp(value, { allowMappedPublicIpv4: true });
}

export async function fetchManagedCronEndpoint({
  url,
  headers,
  method,
  timeoutMs,
  dependencies,
}: {
  url: string;
  headers: Headers;
  method: ManagedCronHttpMethod;
  timeoutMs: number;
  dependencies: ManagedCronNetworkDependencies;
}) {
  const { bytes, ok, status } = await fetchPublicUrl(url, {
    validation: CRON_VALIDATION,
    cache: 'no-store',
    headers,
    method,
    maxRedirects: 0,
    maxBytes: MANAGED_CRON_MAX_RESPONSE_CHARS * 4,
    maxTextChars: MANAGED_CRON_MAX_RESPONSE_CHARS,
    timeoutMs,
    reportStatus: true,
    truncate: true,
    dependencies,
  });
  const text = new TextDecoder()
    .decode(bytes)
    .slice(0, MANAGED_CRON_MAX_RESPONSE_CHARS);
  return { ok, status, text };
}

export function isManagedCronTimeout(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      /aborted|abort/iu.test(error.message))
  );
}
