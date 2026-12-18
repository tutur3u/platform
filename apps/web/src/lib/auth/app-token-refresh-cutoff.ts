/**
 * Optional cut-off for app refresh tokens. When
 * `APP_TOKEN_REFRESH_NOT_BEFORE` holds an ISO UTC time, a refresh token
 * issued before it is refused, so a session ended before that time cannot be
 * carried on by an older refresh token. Unset or empty means off (the
 * default). A value that is not an ISO UTC time fails closed: every refresh
 * answers "unavailable" until it is fixed, rather than silently allowing
 * tokens the operator meant to refuse.
 */
export const APP_TOKEN_REFRESH_NOT_BEFORE_ENV = 'APP_TOKEN_REFRESH_NOT_BEFORE';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export type RefreshCutoff =
  | { kind: 'off' }
  | { kind: 'on'; notBeforeSeconds: number }
  | { kind: 'invalid' };

export function readRefreshCutoff(
  env: Record<string, string | undefined> = process.env
): RefreshCutoff {
  const raw = env[APP_TOKEN_REFRESH_NOT_BEFORE_ENV]?.trim();
  if (!raw) return { kind: 'off' };
  if (!ISO_UTC.test(raw)) return { kind: 'invalid' };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { kind: 'invalid' };
  return { kind: 'on', notBeforeSeconds: Math.floor(ms / 1000) };
}

/** Whether a token with this issue time falls before an active cut-off. */
export function isIssuedBeforeCutoff(
  claims: { iat?: unknown },
  cutoff: RefreshCutoff
): boolean {
  if (cutoff.kind !== 'on') return false;
  return (
    typeof claims.iat !== 'number' ||
    !Number.isFinite(claims.iat) ||
    claims.iat < cutoff.notBeforeSeconds
  );
}
