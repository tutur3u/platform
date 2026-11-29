import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  isBlockedLocalHostname,
  isIpLiteral,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { Agent, fetch as undiciFetch } from 'undici';

const MAX_CONTROL_RESPONSE_BYTES = 1024 * 1024;

export class ExternalChatUrlPolicyError extends Error {}

type DispatcherLifecycle = {
  close?: () => Promise<void> | void;
  destroy?: () => Promise<void> | void;
};

export async function closeExternalChatDispatcher(
  dispatcher: DispatcherLifecycle
) {
  try {
    if (typeof dispatcher.close === 'function') {
      await dispatcher.close();
      return;
    }
    if (typeof dispatcher.destroy === 'function') await dispatcher.destroy();
  } catch {
    // Dispatcher cleanup must not replace the request result or primary error.
  }
}

export function isBlockedExternalChatAddress(address: string) {
  return isPrivateOrReservedIp(address, {
    allowMappedPublicIpv4: true,
    allowNat64PublicIpv4: true,
    allowProtocolAnycast: true,
    failClosedOnNonIp: true,
  });
}

export async function assertSafeExternalChatUrl(value: string) {
  const url = new URL(value);
  const hostname = normalizeIpLiteral(url.hostname);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port === '0' ||
    isBlockedLocalHostname(hostname) ||
    isIpLiteral(hostname) ||
    isIP(hostname)
  ) {
    throw new ExternalChatUrlPolicyError(
      'External chat URL must be a public HTTPS hostname'
    );
  }

  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (
    addresses.length === 0 ||
    addresses.some(({ address }) =>
      isPrivateOrReservedIp(address, {
        allowMappedPublicIpv4: true,
        allowNat64PublicIpv4: true,
        allowProtocolAnycast: true,
        failClosedOnNonIp: true,
      })
    )
  ) {
    throw new ExternalChatUrlPolicyError(
      'External chat URL does not resolve to a public address'
    );
  }
  return url;
}

export async function safeExternalChatFetch(
  urlValue: string,
  init: Parameters<typeof undiciFetch>[1]
) {
  const url = await assertSafeExternalChatUrl(urlValue);
  const dispatcher = new Agent({
    connect: {
      lookup: async (hostname, options, callback) => {
        try {
          const addresses = await lookup(hostname, {
            all: true,
            verbatim: true,
          });
          if (
            addresses.length === 0 ||
            addresses.some(({ address }) =>
              isBlockedExternalChatAddress(address)
            )
          ) {
            callback(new Error('Unsafe external chat destination'), '', 0);
            return;
          }
          if (options.all) {
            callback(null, addresses);
            return;
          }
          const selected = addresses[0]!;
          callback(null, selected.address, selected.family);
        } catch (error) {
          callback(error as Error, '', 0);
        }
      },
    },
  });

  try {
    const response = await undiciFetch(url, {
      ...init,
      dispatcher,
      redirect: 'error',
    });
    const contentLength = Number(response.headers.get('content-length'));
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_CONTROL_RESPONSE_BYTES
    ) {
      await response.body?.cancel();
      throw new Error('External chat control response is too large');
    }

    const chunks: Uint8Array[] = [];
    let bytes = 0;
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_CONTROL_RESPONSE_BYTES) {
          await reader.cancel();
          throw new Error('External chat control response is too large');
        }
        chunks.push(value);
      }
    }

    return new Response(Buffer.concat(chunks), {
      headers: Array.from(response.headers.entries()),
      status: response.status,
      statusText: response.statusText,
    });
  } finally {
    await closeExternalChatDispatcher(dispatcher);
  }
}
