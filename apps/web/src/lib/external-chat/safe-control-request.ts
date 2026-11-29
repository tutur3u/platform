import {
  fetchPublicUrl,
  PublicUrlPolicyError,
  type PublicUrlValidation,
  resolvePublicFetchDestination,
} from '@tuturuuu/utils/public-fetch/server';
import { isPrivateOrReservedIp } from '@tuturuuu/utils/public-url-policy';

const MAX_CONTROL_RESPONSE_BYTES = 1024 * 1024;
const CONTROL_TIMEOUT_MS = 10_000;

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

const HOST_POLICY_ERROR = 'External chat URL must be a public HTTPS hostname';
const CONTROL_IP_POLICY = {
  allowMappedPublicIpv4: true,
  allowNat64PublicIpv4: true,
  allowProtocolAnycast: true,
  failClosedOnNonIp: true,
};
const CONTROL_VALIDATION: PublicUrlValidation = {
  httpsOnly: true,
  normalizeHostname: true,
  rejectIpLiterals: true,
  resolvedIpOptions: CONTROL_IP_POLICY,
  errors: {
    scheme: HOST_POLICY_ERROR,
    credentials: HOST_POLICY_ERROR,
    port: HOST_POLICY_ERROR,
    host: HOST_POLICY_ERROR,
    dns: 'External chat URL does not resolve to a public address',
  },
};

export function isBlockedExternalChatAddress(address: string) {
  return isPrivateOrReservedIp(address, CONTROL_IP_POLICY);
}

function rethrowControlPolicyError(error: unknown): never {
  if (error instanceof PublicUrlPolicyError) {
    throw new ExternalChatUrlPolicyError(error.message, { cause: error });
  }
  throw error;
}

export async function assertSafeExternalChatUrl(value: string) {
  const url = new URL(value);
  await resolvePublicFetchDestination(url, CONTROL_VALIDATION, {
    signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
  }).catch(rethrowControlPolicyError);
  return url;
}

export async function safeExternalChatFetch(
  urlValue: string,
  init: Pick<RequestInit, 'body' | 'headers' | 'method' | 'signal'> = {}
) {
  const { bytes, headers, status, statusText } = await fetchPublicUrl(
    urlValue,
    {
      validation: CONTROL_VALIDATION,
      body: init.body,
      headers: init.headers ?? {},
      method: init.method,
      signal: init.signal ?? AbortSignal.timeout(CONTROL_TIMEOUT_MS),
      maxRedirects: 0,
      redirectMode: 'error',
      reportStatus: true,
      maxBytes: MAX_CONTROL_RESPONSE_BYTES,
      tooLargeMessage: 'External chat control response is too large',
      disposeDispatcher: closeExternalChatDispatcher,
    }
  ).catch(rethrowControlPolicyError);

  return new Response(
    [204, 205, 304].includes(status) ? null : Buffer.from(bytes),
    {
      headers,
      status,
      statusText,
    }
  );
}
