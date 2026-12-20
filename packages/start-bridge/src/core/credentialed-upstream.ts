import { NextRequest } from '../next/server';
import {
  type MountIsolationConfig,
  withoutCredentials,
} from './mount-isolation';

const BEARER_HEADER = /^Bearer\s+\S+$/iu;

/**
 * Validates one exact `https://` origin (no credentials, path, query or
 * fragment) resolved from Worker env for an isolated mount's credentialed
 * upstream. Throws on any invalid value so the bridge fails closed with 500.
 */
export function resolveCredentialedUpstreamOrigin(
  raw: string | undefined
): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Isolated credentialedUpstream origin is required');
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid isolated credentialedUpstream origin');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash ||
    raw !== parsed.origin
  ) {
    throw new Error(
      'Isolated credentialedUpstream must be an exact https:// origin'
    );
  }
  return parsed.origin;
}

/**
 * Strips `Cookie` and every credential header except a proxy-minted
 * `Authorization: Bearer <token>`. Any client-supplied authorization matching
 * `incomingAuth` or non-Bearer scheme is dropped.
 */
export function withBearerOnly(
  request: Request,
  incomingAuth: string | null = null
): Request {
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  const current = headers.get('authorization')?.trim() ?? '';
  const minted =
    BEARER_HEADER.test(current) &&
    (incomingAuth === null || current !== incomingAuth.trim());
  if (minted) headers.set('authorization', current);
  else headers.delete('authorization');
  return new Request(request, { headers });
}

/**
 * Drops client-supplied `Authorization` before proxy runs on an isolated mount
 * whose `credentialedUpstream` is configured and whose `apiOrigin` targets a
 * non-central origin, without consuming `request.body` and without calling
 * `centralOrigin()` when `credentialedUpstream` is not configured.
 */
export function stripClientAuthForCredentialedUpstream<Env>(
  request: Request,
  context: {
    isolated: MountIsolationConfig | undefined;
    appPath: string;
    env: Env;
    apiOrigin?: (
      request: NextRequest,
      ctx: { env: Env; path: string }
    ) => string | undefined;
    centralOrigin: () => string;
  }
): Request {
  if (
    !context.isolated?.credentialedUpstream ||
    !context.apiOrigin ||
    !(context.appPath === '/api' || context.appPath.startsWith('/api/')) ||
    !request.headers.has('authorization')
  ) {
    return request;
  }
  // Body-less probe preserves POST/PUT/PATCH bodies on `request`.
  const probe = new NextRequest(request.url, {
    method: request.method,
    headers: request.headers,
  });
  const target = context.apiOrigin(probe, {
    env: context.env,
    path: context.appPath,
  });
  if (!target) return request;
  // Validate the pin even if `target` coincides with `centralOrigin`.
  const allowedOrigin = resolveCredentialedUpstreamOrigin(
    context.isolated.credentialedUpstream(
      (context.env ?? {}) as Record<string, unknown>
    )
  );
  if (target === context.centralOrigin() && target !== allowedOrigin) {
    return request;
  }
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  return new Request(request, { headers });
}

/**
 * Prepares an isolated mount's forwarded request for an upstream origin.
 * Validates `isolated.credentialedUpstream` before the central-origin exemption
 * so a misconfigured upstream coinciding with `centralOrigin` still fails
 * closed. Central Web keeps its existing behavior when valid; any other
 * upstream receives no credentials unless `credentialedUpstream` names its
 * exact `https://` origin, in which case it receives only a proxy-minted
 * `Authorization: Bearer` header and never `Cookie`.
 */
export function prepareIsolatedUpstreamRequest(
  forwarded: NextRequest,
  context: {
    origin: string;
    centralOrigin: string;
    isolated: MountIsolationConfig | undefined;
    env: unknown;
    incomingAuth: string | null;
  }
): NextRequest {
  if (!context.isolated) return forwarded;
  if (!context.isolated.credentialedUpstream) {
    return context.origin === context.centralOrigin
      ? forwarded
      : new NextRequest(withoutCredentials(forwarded));
  }
  const allowedOrigin = resolveCredentialedUpstreamOrigin(
    context.isolated.credentialedUpstream(
      (context.env ?? {}) as Record<string, unknown>
    )
  );
  if (context.origin === context.centralOrigin) return forwarded;
  let targetOrigin: string;
  try {
    targetOrigin = new URL(context.origin).origin;
  } catch {
    return new NextRequest(withoutCredentials(forwarded));
  }
  if (targetOrigin !== allowedOrigin) {
    return new NextRequest(withoutCredentials(forwarded));
  }
  return new NextRequest(withBearerOnly(forwarded, context.incomingAuth));
}
