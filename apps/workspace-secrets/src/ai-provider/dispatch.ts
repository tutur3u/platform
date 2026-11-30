/**
 * Builds the provider request the broker forwards. The destination origin is
 * fixed per provider, only inference endpoints are forwarded (never files,
 * batches, fine-tuning or other account state a key can reach),
 * caller-supplied credentials and broker routing headers are removed, and the
 * key travels only in the provider's auth header, never in the URL.
 */
import {
  AI_BROKER_DISPATCH_HEADER,
  AI_BROKER_HEADERS,
  AI_BROKER_REFUSAL_HEADER,
  AI_PROVIDER_ORIGINS,
  type AiBrokerDispatch,
  type AiBrokerRefusal,
  type AiProvider,
  isAiProviderRequestRejection,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

/** Inference endpoints only, all POST. */
const INFERENCE_PATHS: Readonly<Record<AiProvider, RegExp>> = {
  anthropic: /^\/v1\/messages(?:\/count_tokens)?$/u,
  google:
    /^\/v1(?:beta)?\/models\/[A-Za-z0-9._-]{1,128}:(?:generateContent|streamGenerateContent|countTokens|embedContent|batchEmbedContents)$/u,
  openai:
    /^\/v1\/(?:chat\/completions|responses|embeddings|audio\/speech|audio\/transcriptions|images\/generations)$/u,
};

const ANTHROPIC_VERSION = '2023-06-01';

/** Headers a caller may never set on the provider request. */
const STRIPPED_HEADERS = new Set([
  'authorization',
  'api-key',
  'cookie',
  'host',
  'openai-organization',
  'openai-project',
  'proxy-authorization',
  'x-api-key',
  'x-goog-api-key',
  'x-goog-user-project',
  'x-forwarded-for',
  'x-real-ip',
  AI_BROKER_DISPATCH_HEADER,
  AI_BROKER_REFUSAL_HEADER,
  ...Object.values(AI_BROKER_HEADERS),
]);

export function brokerRefusal(
  code: AiBrokerRefusal,
  status: number,
  dispatch: AiBrokerDispatch = 'not_sent'
) {
  return Response.json(
    { code, dispatch },
    {
      status,
      headers: {
        'cache-control': 'no-store',
        [AI_BROKER_REFUSAL_HEADER]: code,
        [AI_BROKER_DISPATCH_HEADER]: dispatch,
      },
    }
  );
}

/**
 * The validated provider URL, or null when the request leaves the provider's
 * origin or API prefixes. A `key` query parameter is refused so a key can
 * never ride in a URL.
 */
export function providerUrl(
  provider: AiProvider,
  raw: string,
  method = 'POST'
): URL | null {
  if (method !== 'POST') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.origin !== AI_PROVIDER_ORIGINS[provider]) return null;
  if (url.username || url.password || url.hash) return null;
  if (url.searchParams.has('key')) return null;
  // Reject dot segments and encoded separators that could escape a prefix.
  if (/(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c|\\/iu.test(url.pathname)) {
    return null;
  }
  return INFERENCE_PATHS[provider].test(url.pathname) ? url : null;
}

function authHeaders(provider: AiProvider, apiKey: string) {
  switch (provider) {
    case 'anthropic':
      return { 'x-api-key': apiKey };
    case 'google':
      return { 'x-goog-api-key': apiKey };
    case 'openai':
      return { authorization: `Bearer ${apiKey}` };
  }
}

/** Copies the caller's request onto the provider origin with the key added. */
export function providerRequest(
  provider: AiProvider,
  url: URL,
  request: Request,
  apiKey: string
): Request {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (STRIPPED_HEADERS.has(lower) || lower.startsWith('cf-')) continue;
    headers.set(lower, value);
  }
  for (const [name, value] of Object.entries(authHeaders(provider, apiKey))) {
    headers.set(name, value);
  }
  if (provider === 'anthropic' && !headers.has('anthropic-version')) {
    headers.set('anthropic-version', ANTHROPIC_VERSION);
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return new Request(url.toString(), {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: 'manual',
    signal: request.signal,
    // Streams the caller's body through; required for streaming bodies.
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit);
}

/** Preserve successful streams and keep provider failures inside the broker boundary. */
export function passThrough(response: Response): Response {
  if (response.ok) {
    const headers = new Headers({ 'cache-control': 'no-store' });
    const contentType = response.headers.get('content-type');
    if (contentType) headers.set('content-type', contentType);
    return new Response(response.body, { status: response.status, headers });
  }

  void response.body?.cancel().catch(() => undefined);
  const status = response.status;
  if (status < 400)
    return brokerRefusal('provider_unavailable', 502, 'uncertain');
  const dispatch = isAiProviderRequestRejection(status)
    ? 'rejected_no_charge'
    : 'uncertain';
  const failure =
    status === 401 || status === 403
      ? 'provider_auth_failed'
      : status === 429
        ? 'provider_rate_limited'
        : status >= 500
          ? 'provider_unavailable'
          : 'provider_request_rejected';
  const headers = new Headers({
    'cache-control': 'no-store',
    'content-type': 'application/json',
  });
  const retryAfter = response.headers.get('retry-after');
  if (
    (status === 429 || status === 503) &&
    retryAfter &&
    /^\d{1,4}$/u.test(retryAfter)
  )
    headers.set('retry-after', String(Math.min(Number(retryAfter), 120)));
  headers.set(AI_BROKER_DISPATCH_HEADER, dispatch);
  return Response.json({ code: failure, dispatch }, { status, headers });
}
