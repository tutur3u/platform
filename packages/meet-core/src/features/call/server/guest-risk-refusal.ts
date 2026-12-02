/** Error code for a guest request that arrives without a trusted client IP. */
export const MEET_GUEST_NETWORK_UNTRUSTED = 'MEET_GUEST_NETWORK_UNTRUSTED';

/**
 * The developer-set flag for running ordinary-room guest steps without a
 * trusted client IP. It belongs only in a gitignored local env file, never in
 * a script or any deploy configuration (a config test enforces this).
 */
export const MEET_ALLOW_UNTRUSTED_LOCAL_IP = 'MEET_ALLOW_UNTRUSTED_LOCAL_IP';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function hostName(host: string | null | undefined) {
  const value = host?.trim().toLowerCase() ?? '';
  return value.replace(/:\d+$/, '');
}

/**
 * A missing trusted client IP is accepted only outside a production build,
 * with the local flag set to `1` and a request host of `localhost`,
 * `127.0.0.1` or `*.localhost`. A Cloudflare zone can strip
 * `cf-connecting-ip`, so its absence alone, or a development build alone, is
 * never treated as safe.
 */
export function meetGuestLocalUntrustedIpAllowed(
  host: string | null | undefined,
  env: Record<string, string | undefined> = process.env
) {
  if (env.NODE_ENV === 'production') return false;
  if (env[MEET_ALLOW_UNTRUSTED_LOCAL_IP] !== '1') return false;
  const name = hostName(host);
  return LOCAL_HOSTS.has(name) || name.endsWith('.localhost');
}

/** The request host: the URL's when present, else the `Host` header. */
export function meetGuestRequestHost(request: {
  headers: Headers;
  url?: string;
}) {
  if (request.url) {
    try {
      return new URL(request.url).hostname;
    } catch {
      return null;
    }
  }
  return request.headers.get('host');
}

/**
 * Whether an unverified step must be refused for lack of a trusted client
 * IP. An event room always needs one, before any reputation lookup.
 */
export function meetGuestNetworkUntrusted(
  ip: string | undefined,
  event: unknown,
  host: string | null | undefined,
  allowLocal = meetGuestLocalUntrustedIpAllowed
) {
  return !ip && (Boolean(event) || !allowLocal(host));
}

/**
 * The `403` for a guest step the risk check refused. A request without a
 * trusted client IP gets its own code so the guest is told to try another
 * network or browser instead of retrying the same check.
 */
export function meetGuestRiskRefusal(
  risk: { untrustedNetwork?: true } | undefined,
  headers: Record<string, string>
) {
  return Response.json(
    risk?.untrustedNetwork
      ? { error: 'Untrusted network', code: MEET_GUEST_NETWORK_UNTRUSTED }
      : {
          error: 'Verification required',
          code: 'MEET_GUEST_VERIFICATION_REQUIRED',
        },
    { status: 403, headers }
  );
}
