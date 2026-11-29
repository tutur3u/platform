import type { LookupAddress } from 'node:dns';
import {
  isBlockedLocalHostname,
  isPlatformHostname,
} from '../public-url-policy';
import { readBoundedResponseBytes } from '../read-bounded-response';

export type WorkerHostResolver = (
  hostname: string,
  signal: AbortSignal
) => Promise<LookupAddress[]>;

const DNS_JSON_MAX_BYTES = 64 * 1024;

async function queryAddresses(
  hostname: string,
  type: 'A' | 'AAAA',
  signal: AbortSignal,
  blockPlatformHosts: boolean
): Promise<LookupAddress[]> {
  const endpoint = new URL('https://cloudflare-dns.com/dns-query');
  endpoint.search = new URLSearchParams({ name: hostname, type }).toString();
  const response = await globalThis.fetch(endpoint, {
    headers: { Accept: 'application/dns-json' },
    redirect: 'manual',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('DNS query failed');
  }

  const bytes = await readBoundedResponseBytes({
    response,
    signal,
    maxBytes: DNS_JSON_MAX_BYTES,
  });
  const result = JSON.parse(new TextDecoder().decode(bytes));
  if (
    result?.Status !== 0 ||
    result.TC !== false ||
    ('Answer' in result && !Array.isArray(result.Answer))
  ) {
    throw new Error('Invalid DNS answer');
  }

  const records: LookupAddress[] = [];
  for (const answer of result.Answer ?? []) {
    if (typeof answer?.data !== 'string') throw new Error('Invalid DNS record');
    // A recursive resolver includes CNAMEs alongside the terminal addresses.
    switch (answer.type) {
      case 1:
        records.push({ address: answer.data, family: 4 });
        break;
      case 28:
        records.push({ address: answer.data, family: 6 });
        break;
      case 5:
        if (
          isBlockedLocalHostname(answer.data) ||
          (blockPlatformHosts && isPlatformHostname(answer.data))
        ) {
          throw new Error('Blocked DNS alias');
        }
        break;
      default:
        throw new Error('Invalid DNS record');
    }
  }
  return records;
}

export async function resolveWorkerHost(
  hostname: string,
  signal: AbortSignal,
  blockPlatformHosts = false
): Promise<LookupAddress[]> {
  return (
    await Promise.all([
      queryAddresses(hostname, 'A', signal, blockPlatformHosts),
      queryAddresses(hostname, 'AAAA', signal, blockPlatformHosts),
    ])
  ).flat();
}
