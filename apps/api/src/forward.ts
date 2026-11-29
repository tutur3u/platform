import { CLOUDFLARE_ORIGIN_AUTH_HEADER } from '@tuturuuu/utils/abuse-protection/client-ip';
import { createOriginClientIpProof } from '@tuturuuu/utils/abuse-protection/origin-ip-proof';
import type { ApiEnv } from './contracts';
import { ApiError } from './errors';

const hopHeaders = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];
export const FORWARD_HOP = 'x-tuturuuu-api-forwarded';

export async function forwardToRetainedOrigin(
  request: Request,
  env: ApiEnv,
  signal: AbortSignal,
  fetcher: (request: Request) => Promise<Response>
): Promise<Response> {
  if (request.headers.has(FORWARD_HOP))
    throw new ApiError('unavailable', 503, 'Forwarding loop');
  let origin: URL;
  try {
    origin = new URL(env.RETAINED_API_ORIGIN ?? '');
  } catch {
    throw new ApiError('unavailable', 503, 'Retained origin is not configured');
  }
  const incoming = new URL(request.url);
  const originHost = origin.hostname.replace(/\.+$/u, '');
  const incomingHost = incoming.hostname.replace(/\.+$/u, '');
  const originPort =
    origin.port || (origin.protocol === 'http:' ? '80' : '443');
  const incomingPort =
    incoming.port || (incoming.protocol === 'http:' ? '80' : '443');
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    !originHost ||
    (originHost === incomingHost &&
      (originPort === incomingPort || (!origin.port && !incoming.port))) ||
    originHost === 'tuturuuu.com' ||
    originHost.endsWith('.tuturuuu.com')
  ) {
    throw new ApiError(
      'unavailable',
      503,
      'Retained origin must bypass public routing'
    );
  }
  if (
    /^\/(?:\/|%2f|%5c)/iu.test(incoming.pathname) ||
    /^[^?#]*\\/u.test(request.url) ||
    /[\r\n\t]/u.test(request.url) ||
    /%0[ad]/iu.test(incoming.pathname + incoming.search)
  ) {
    throw new ApiError('bad_request', 400, 'Invalid forwarding URL');
  }
  const target = new URL(origin.origin);
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  if (target.origin !== origin.origin) {
    throw new ApiError('unavailable', 503, 'Retained origin mismatch');
  }
  const proof = createOriginClientIpProof({
    ip: request.headers.get('cf-connecting-ip') ?? '',
    secret: env.TRUSTED_PROXY_ORIGIN_SECRET?.trim() ?? '',
  });
  if (!proof)
    throw new ApiError(
      'unavailable',
      503,
      'Trusted client IP forwarding is not configured'
    );
  const headers = new Headers(request.headers);
  for (const header of (headers.get('connection') ?? '').split(',')) {
    if (header.trim()) headers.delete(header.trim());
  }
  for (const name of [
    ...hopHeaders,
    'host',
    'forwarded',
    'x-real-ip',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'cf-connecting-ip',
  ])
    headers.delete(name);
  for (const name of [...headers.keys()]) {
    if (
      [
        'x-tuturuuu-actor',
        'x-tuturuuu-app-base',
        'x-tuturuuu-proxy-not-found',
      ].includes(name) ||
      name.startsWith('x-tuturuuu-verified-') ||
      name.startsWith('x-middleware-')
    )
      headers.delete(name);
  }
  headers.delete(CLOUDFLARE_ORIGIN_AUTH_HEADER);
  headers.set(CLOUDFLARE_ORIGIN_AUTH_HEADER, proof);
  headers.set(FORWARD_HOP, '1');
  // Manual redirects preserve the legacy Location and never replay a write.
  const init: RequestInit & { duplex: 'half' } = {
    method: request.method,
    headers,
    body: request.body,
    redirect: 'manual',
    signal,
    duplex: 'half',
  };
  return fetcher(new Request(target, init));
}
