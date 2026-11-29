import { CLI_EXIT, CliError } from '../cli-contracts';
import type { UpskiiAuthMaterial } from './product-client';

function assertNotUpskiiRefreshToken(rawValue: string): void {
  const normalized = rawValue
    .trim()
    .replace(/^Bearer\s+/iu, '')
    .trim();
  if (normalized.startsWith('upskii_cli_r_')) {
    throw new CliError({
      code: 'UPSKII_REFRESH_TOKEN_NOT_ACCESS',
      exitCode: CLI_EXIT.auth,
      hint: 'Store an Upskii CLI access token (`upskii_cli_a_*`) instead of a refresh token.',
      message:
        'Upskii CLI refresh tokens (`upskii_cli_r_*`) cannot be used as API access credentials.',
    });
  }
}

export function assertCookiePairNotRefreshToken(cookiePair: string): void {
  for (const part of cookiePair.split(';')) {
    const eqIdx = part.indexOf('=');
    const cookieVal = eqIdx >= 0 ? part.slice(eqIdx + 1).trim() : part.trim();
    if (cookieVal) assertNotUpskiiRefreshToken(cookieVal);
  }
}

export function resolveStoredUpskiiAuth(
  secret: string,
  family: 'upskii-user' | 'upskii-admin'
): UpskiiAuthMaterial {
  const trimmed = secret.trim();
  const normalizedToken = trimmed.replace(/^Bearer\s+/iu, '').trim();
  assertNotUpskiiRefreshToken(normalizedToken);

  if (normalizedToken.startsWith('upskii_cli_')) {
    return { bearerToken: normalizedToken };
  }

  if (trimmed.includes('upskii.session_token=')) {
    assertCookiePairNotRefreshToken(trimmed);
    if (family === 'upskii-admin') {
      throw new CliError({
        code: 'UPSKII_ADMIN_USER_COOKIE_REFUSED',
        exitCode: CLI_EXIT.policy,
        hint: 'Store an Upskii admin Bearer token (`upskii_cli_a_*` or service session) under `--mode admin`.',
        message:
          'Upskii admin commands require a dedicated Bearer credential and refuse user session cookies.',
      });
    }
    return { cookiePair: trimmed };
  }

  return { bearerToken: normalizedToken };
}
