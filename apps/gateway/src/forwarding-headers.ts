export const HOP_HEADER = 'x-gateway-hop';

const HTTP_HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * The Worker-only redemption proof (`@tuturuuu/auth/app-redeem-proof`): an
 * HMAC of the handoff token or refresh credential that Web verifies itself
 * with the coordination secret. It asserts nothing Web takes on trust, so it
 * passes through; without it every Mastermind sign-in exchange and session
 * refresh answers `REDEEM_PROOF_REQUIRED`.
 */
export const APP_REDEEM_PROOF_HEADER = 'x-tuturuuu-app-redeem-proof';

/**
 * Client action-intent headers: a same-origin CSRF signal (value `1`) that
 * first-party mutation clients send so a cross-site form cannot reach the
 * route without a CORS preflight. They assert no identity or address; each
 * route still verifies the session, permission and Origin itself. Stripping
 * them refuses every such mutation behind the gateway (Admin vault uploads
 * answered `mobile_deployment_csrf_required`), so they pass through.
 */
export const CLIENT_ACTION_HEADERS: ReadonlySet<string> = new Set([
  'x-tuturuuu-account-action',
  'x-tuturuuu-desktop-deployment-action',
  'x-tuturuuu-feature-flag-action',
  'x-tuturuuu-github-bot-action',
  'x-tuturuuu-mobile-deployment-action',
]);

/**
 * Client-supplied forwarding, rewrite and framework-internal request headers.
 * Neither a mounted app nor a web family Worker receives them from a client:
 * the gateway is the only party that states the public origin, and the
 * edge-set `cf-connecting-ip` is the only client address that passes through.
 */
export function isClientForwardingHeader(name: string) {
  const lower = name.toLowerCase();
  if (lower === APP_REDEEM_PROOF_HEADER || CLIENT_ACTION_HEADERS.has(lower))
    return false;
  return (
    lower.startsWith('x-forwarded-') ||
    lower.startsWith('x-original-') ||
    lower.startsWith('x-middleware-') ||
    lower.startsWith('x-nextjs-') ||
    lower.startsWith('x-next-intl-') ||
    lower.startsWith('x-tuturuuu-') ||
    (lower.startsWith('x-gateway-') && lower !== HOP_HEADER) ||
    lower.startsWith('x-vercel-') ||
    lower === 'forwarded' ||
    lower === 'x-real-ip' ||
    lower === 'x-rewrite-url'
  );
}

const TURNSTILE_TOKEN_HEADER = 'x-tuturuuu-turnstile-token';
const CHANGE_METHODS: ReadonlySet<string> = new Set([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

/**
 * API roots of the mounted apps that verify the browser check on a change.
 * Each one redeems the one-use token with Cloudflare itself, so the token
 * grants nothing on its own. The LMS serves Teach and Learn below its base.
 */
export const BROWSER_CHECK_API_ROOTS: readonly string[] = [
  '/admin/api/',
  '/calendar/api/',
  '/learn/api/',
  '/lms/learn/api/',
  '/lms/teach/api/',
  '/tasks/api/',
  '/teach/api/',
  '/track/api/',
];

export function isMountedClientForwardingHeader(
  name: string,
  pathname: string,
  method: string
) {
  if (
    name === TURNSTILE_TOKEN_HEADER &&
    CHANGE_METHODS.has(method) &&
    BROWSER_CHECK_API_ROOTS.some((root) => pathname.startsWith(root))
  ) {
    return false;
  }
  // These client inputs are used only to invoke stronger download protection
  // or submit a token the destination verifies itself.
  if (
    pathname.startsWith('/admin/api/v1/mobile-calendar/api/v1/') &&
    (name === 'x-tuturuuu-offline-download' || name === TURNSTILE_TOKEN_HEADER)
  ) {
    return false;
  }
  return isClientForwardingHeader(name);
}

/**
 * Sessionless mounts that never receive the visitor's credentials. External
 * strips them at its own boundary as well; stripping them here keeps every
 * External version, including one served before that boundary, from
 * receiving the apex session or an `Authorization` header.
 */
export const CREDENTIAL_FREE_MOUNTS: ReadonlySet<string> = new Set([
  '/external',
]);
const CREDENTIAL_HEADERS = ['cookie', 'authorization'] as const;

/**
 * Client-supplied forwarding, rewrite and framework-internal headers never
 * reach a mounted app, apart from the client inputs named above, and the
 * gateway synthesizes none: a mounted app takes its public origin from trusted
 * configuration. A clean request keeps its identity; otherwise one copy
 * carries the same URL, method, redirect mode and unbuffered body with the
 * cleaned headers. The edge-set `cf-connecting-ip` passes through.
 */
export function mountedRequest(request: Request, pathname: string): Request {
  const headers = new Headers(request.headers);
  let changed = false;
  for (const name of request.headers.keys()) {
    if (isMountedClientForwardingHeader(name, pathname, request.method)) {
      headers.delete(name);
      changed = true;
    }
  }
  if (CREDENTIAL_FREE_MOUNTS.has(`/${pathname.split('/')[1] ?? ''}`)) {
    for (const name of CREDENTIAL_HEADERS) {
      if (headers.has(name)) {
        headers.delete(name);
        changed = true;
      }
    }
  }
  return changed ? new Request(request, { headers }) : request;
}

/** Strips inbound connection metadata and forwarding claims for HTTP origins. */
export function stripHttpOriginHeaders(headers: Headers) {
  const connectionHeaders = new Set(
    headers
      .get('connection')
      ?.toLowerCase()
      .split(',')
      .map((name) => name.trim())
  );
  for (const name of [...headers.keys()]) {
    if (
      HTTP_HOP_BY_HOP_HEADERS.has(name) ||
      connectionHeaders.has(name) ||
      isClientForwardingHeader(name)
    ) {
      headers.delete(name);
    }
  }
}
