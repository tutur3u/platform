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
 * non-central origin, so only a proxy-minted bearer can ever reach that host.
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
    centralOrigin: string;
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
  const target = context.apiOrigin(new NextRequest(request), {
    env: context.env,
    path: context.appPath,
  });
  if (!target || target === context.centralOrigin) return request;
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  return new Request(request, { headers });
}

/**
 * Prepares an isolated mount's forwarded request for an upstream origin.
 * Central Web keeps its existing behavior; any other upstream receives no
 * credentials unless `isolated.credentialedUpstream` explicitly names its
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
  if (!context.isolated || context.origin === context.centralOrigin) {
    return forwarded;
  }
  if (!context.isolated.credentialedUpstream) {
    return new NextRequest(withoutCredentials(forwarded));
  }
  const allowedOrigin = resolveCredentialedUpstreamOrigin(
    context.isolated.credentialedUpstream(
      (context.env ?? {}) as Record<string, unknown>
    )
  );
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
