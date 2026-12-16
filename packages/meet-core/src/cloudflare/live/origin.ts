import { MEET_CANONICAL_ORIGIN } from '@tuturuuu/utils/meet-url';

function normalizeOrigin(value: string | null | undefined) {
  if (!value) return null;
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/**
 * Meet and Parley are served from their legacy subdomains and the shared
 * tuturuuu.com apex mount, so the Live socket accepts each app's configured
 * origin plus MEET_CANONICAL_ORIGIN (while rejecting cross-subdomain origins).
 */
export function liveSocketOriginAllowed(
  headers: Pick<Headers, 'get'>,
  app: 'meet' | 'parley' | undefined,
  env: { NEXT_PUBLIC_APP_URL: string; PARLEY_APP_URL?: string }
) {
  const requested = normalizeOrigin(headers.get('Origin'));
  if (!requested) return false;
  const allowed = [
    normalizeOrigin(
      app === 'parley' ? env.PARLEY_APP_URL : env.NEXT_PUBLIC_APP_URL
    ),
    MEET_CANONICAL_ORIGIN,
  ];
  return allowed.includes(requested);
}
