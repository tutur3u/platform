import 'server-only';

import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import {
  isBlockedLocalHostname,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { Agent, type Dispatcher, fetch as undiciFetch } from 'undici';
import type { ManagedCronHttpMethod } from './validation';

export type ManagedCronFetch = (
  input: URL,
  init: {
    cache: 'no-store';
    dispatcher: Dispatcher;
    headers: Headers;
    method: ManagedCronHttpMethod;
    redirect: 'manual';
    signal: AbortSignal;
  }
) => Promise<Response>;

export type ManagedCronResolver = (
  hostname: string
) => Promise<LookupAddress[]>;

export type ManagedCronDispatcherFactory = (
  record: LookupAddress
) => Dispatcher;

export interface ManagedCronNetworkDependencies {
  createDispatcher?: ManagedCronDispatcherFactory;
  fetchImpl?: ManagedCronFetch;
  resolveHost?: ManagedCronResolver;
}

export interface ResolvedManagedCronNetworkDependencies {
  createDispatcher: ManagedCronDispatcherFactory;
  fetchImpl: ManagedCronFetch;
  resolveHost: ManagedCronResolver;
}

export const defaultManagedCronNetwork: ResolvedManagedCronNetworkDependencies =
  {
    createDispatcher: createManagedCronPinnedDispatcher,
    fetchImpl: undiciFetch as unknown as ManagedCronFetch,
    resolveHost: resolveManagedCronHost,
  };

export function resolveManagedCronNetwork(
  dependencies: ManagedCronNetworkDependencies = {}
): ResolvedManagedCronNetworkDependencies {
  return {
    createDispatcher:
      dependencies.createDispatcher ??
      defaultManagedCronNetwork.createDispatcher,
    fetchImpl: dependencies.fetchImpl ?? defaultManagedCronNetwork.fetchImpl,
    resolveHost:
      dependencies.resolveHost ?? defaultManagedCronNetwork.resolveHost,
  };
}

export async function resolveSafeManagedCronAddress(
  url: URL,
  resolveHost: ManagedCronResolver = resolveManagedCronHost
) {
  if (url.protocol !== 'https:') {
    throw new Error('Managed cron endpoint must use HTTPS.');
  }

  if (url.username || url.password) {
    throw new Error('Managed cron endpoint cannot include credentials.');
  }

  if (url.port === '0') {
    throw new Error('Managed cron endpoint port is invalid.');
  }

  if (isBlockedManagedCronHostname(url.hostname)) {
    throw new Error('Managed cron endpoint must use a public hostname.');
  }

  const records = await resolveHost(url.hostname);
  if (records.length === 0) {
    throw new Error('Managed cron endpoint resolved to no usable address.');
  }

  if (
    records.some((record) =>
      isPrivateOrReservedIp(record.address, {
        allowMappedPublicIpv4: true,
        failClosedOnNonIp: true,
      })
    )
  ) {
    throw new Error(
      'Managed cron endpoint resolved to a private network address.'
    );
  }

  return records[0] as LookupAddress;
}

export async function closeManagedCronDispatcher(dispatcher: Dispatcher) {
  await dispatcher.close().catch(() => null);
}

export function isPrivateManagedCronIp(value: string) {
  return isPrivateOrReservedIp(value, { allowMappedPublicIpv4: true });
}

async function resolveManagedCronHost(hostname: string) {
  const ipLiteral = normalizeIpLiteral(hostname);
  const ipVersion = net.isIP(ipLiteral);

  if (ipVersion) {
    return [
      {
        address: ipLiteral,
        family: ipVersion,
      },
    ];
  }

  return lookup(hostname, { all: true, verbatim: true });
}

function createManagedCronPinnedDispatcher(record: LookupAddress) {
  return new Agent({
    connect: {
      lookup: ((
        _hostname: string,
        options: { all?: boolean } | number | undefined,
        callback: (
          error: NodeJS.ErrnoException | null,
          address: string | LookupAddress[],
          family?: number
        ) => void
      ) => {
        if (typeof options === 'object' && options?.all) {
          callback(null, [record]);
          return;
        }
        callback(null, record.address, record.family);
      }) as never,
    },
  });
}

function isBlockedManagedCronHostname(hostname: string) {
  return isBlockedLocalHostname(hostname) || isPrivateManagedCronIp(hostname);
}
