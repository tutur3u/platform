import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';

export function isCliAppSessionClaims(claims: {
  origin_app?: string | null;
  scopes?: readonly string[];
  target_app?: string | null;
}) {
  return (
    claims.origin_app === 'cli' &&
    claims.target_app === CLI_APP_TARGET_APP &&
    claims.scopes?.includes(CLI_APP_ACCESS_SCOPE) === true
  );
}
