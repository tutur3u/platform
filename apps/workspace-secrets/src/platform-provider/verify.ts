import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import {
  type ApiKeyProvider,
  googleOAuthTokenUrl,
  type ProviderCredential,
  type VertexCredential,
} from './config';

export type ProviderVerification = 'success' | 'rejected' | 'unavailable';

const keyChecks = {
  google_ai_studio: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
    headers: (key: string) => ({ 'x-goog-api-key': key }),
  },
  openai: {
    url: 'https://api.openai.com/v1/models',
    headers: (key: string) => ({ Authorization: `Bearer ${key}` }),
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: (key: string) => ({
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    }),
  },
} satisfies Record<
  ApiKeyProvider,
  {
    url: string;
    headers: (key: string) => Record<string, string>;
  }
>;

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

function base64UrlJson(value: Record<string, string | number>) {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function vertexAssertion(config: VertexCredential, now: number) {
  const encodedKey = config.privateKey
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s/gu, '');
  const keyBytes = Uint8Array.from(atob(encodedKey), (char) =>
    char.charCodeAt(0)
  );
  try {
    const key = await crypto.subtle.importKey(
      'pkcs8',
      keyBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const algorithm = key.algorithm as RsaHashedKeyAlgorithm;
    if (algorithm.modulusLength < 2048 || algorithm.modulusLength > 4096) {
      throw new Error('unsupported_vertex_key_size');
    }
    const issuedAt = Math.floor(now / 1000);
    const header = base64UrlJson({ alg: 'RS256', typ: 'JWT' });
    const claims = base64UrlJson({
      iss: config.serviceAccountEmail,
      aud: googleOAuthTokenUrl,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      iat: issuedAt,
      exp: issuedAt + 300,
    });
    const unsigned = `${header}.${claims}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      new TextEncoder().encode(unsigned)
    );
    return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
  } finally {
    keyBytes.fill(0);
  }
}

function verificationStatus(status: number): ProviderVerification {
  if (status >= 200 && status < 300) return 'success';
  if (status === 401 || status === 403) return 'rejected';
  return 'unavailable';
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

async function verifyGeminiBadRequest(
  response: Response,
  signal: AbortSignal
): Promise<ProviderVerification> {
  const bytes = await readBoundedResponseBytes({
    response,
    maxBytes: 8_192,
    signal,
  });
  try {
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    const details: unknown = payload?.error?.details;
    return Array.isArray(details) &&
      details.some(
        (detail) =>
          detail?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo' &&
          detail.domain === 'googleapis.com' &&
          detail.reason === 'API_KEY_INVALID'
      )
      ? 'rejected'
      : 'unavailable';
  } finally {
    bytes.fill(0);
  }
}

async function checkVertex(
  config: VertexCredential,
  fetchProvider: typeof fetch,
  signal: AbortSignal,
  now: number
): Promise<ProviderVerification> {
  let assertion: string;
  try {
    assertion = await vertexAssertion(config, now);
  } catch {
    return 'rejected';
  }
  const tokenResponse = await fetchProvider(googleOAuthTokenUrl, {
    method: 'POST',
    redirect: 'manual',
    cache: 'no-store',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      assertion,
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    }),
    signal,
  });
  if (!tokenResponse.ok) {
    discard(tokenResponse);
    return tokenResponse.status === 400
      ? 'rejected'
      : verificationStatus(tokenResponse.status);
  }
  const bytes = await readBoundedResponseBytes({
    response: tokenResponse,
    maxBytes: 16_384,
    signal,
  });
  let token: unknown;
  try {
    token = JSON.parse(new TextDecoder().decode(bytes))?.access_token;
  } finally {
    bytes.fill(0);
  }
  if (typeof token !== 'string' || !/^[!-~]{1,8192}$/u.test(token)) {
    return 'unavailable';
  }
  const host =
    config.location === 'global'
      ? 'aiplatform.googleapis.com'
      : `${config.location}-aiplatform.googleapis.com`;
  const endpoint = `https://${host}/v1/projects/${config.projectId}/locations/${config.location}/publishers/google/models/gemini-3.5-flash-lite:countTokens`;
  const response = await fetchProvider(endpoint, {
    method: 'POST',
    redirect: 'manual',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
    }),
    signal,
  });
  discard(response);
  return verificationStatus(response.status);
}

export async function verifyProviderCredential(
  credential: ProviderCredential,
  options: {
    signal?: AbortSignal;
    fetch?: typeof fetch;
    now?: () => number;
  } = {}
): Promise<ProviderVerification> {
  const fetchProvider = options.fetch ?? fetch;
  const timeout = AbortSignal.timeout(5000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  try {
    signal.throwIfAborted();
    if (credential.provider === 'google_vertex') {
      return await checkVertex(
        credential,
        fetchProvider,
        signal,
        (options.now ?? Date.now)()
      );
    }
    const check = keyChecks[credential.provider];
    const response = await fetchProvider(check.url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: check.headers(credential.apiKey),
      signal,
    });
    if (credential.provider === 'google_ai_studio' && response.status === 400) {
      return await verifyGeminiBadRequest(response, signal);
    }
    discard(response);
    return verificationStatus(response.status);
  } catch {
    return 'unavailable';
  }
}
