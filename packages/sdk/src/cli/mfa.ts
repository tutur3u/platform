import { exchangeCliToken, receiveTokenFromBrowser } from './auth';
import { CLI_EXIT, CliError } from './cli-contracts';
import { type CliConfig, readCliConfig, writeCliConfig } from './config';

const writeWindowSeconds = 600;

function accessClaims(token?: string) {
  if (!token?.startsWith('ttr_app_')) return null;
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      mfa?: { verifiedAt?: number };
    } | null;
  } catch {
    return null;
  }
}

export function getMfaFreshness(
  token?: string,
  now = Math.floor(Date.now() / 1000)
) {
  const verifiedAt = accessClaims(token)?.mfa?.verifiedAt;
  if (
    typeof verifiedAt !== 'number' ||
    !Number.isSafeInteger(verifiedAt) ||
    verifiedAt <= 0 ||
    verifiedAt > now
  )
    return null;
  const ageSeconds = now - verifiedAt;
  return {
    verifiedAt,
    ageSeconds,
    writeSecondsRemaining: Math.max(0, writeWindowSeconds - ageSeconds),
    freshForWrites: ageSeconds <= writeWindowSeconds,
  };
}

export function mfaRequiredError() {
  return new CliError({
    code: 'IP_OPERATOR_MFA_REQUIRED',
    message:
      'Run ttr auth step-up and retry. If your session expired, run ttr login --fresh-mfa.',
    exitCode: CLI_EXIT.auth,
  });
}

export async function exchangeFreshBrowserSession(baseUrl: string) {
  const started = Math.floor(Date.now() / 1000);
  const handoff = await receiveTokenFromBrowser(baseUrl, true);
  const result = await exchangeCliToken({ baseUrl, ...handoff });
  const mfa = getMfaFreshness(result.session.access_token);
  if (!mfa?.freshForWrites || mfa.verifiedAt < started)
    throw mfaRequiredError();
  return result;
}

export async function stepUpCliSession(config: CliConfig) {
  const userId = accessClaims(config.session?.accessToken)?.sub;
  if (!userId) {
    throw new CliError({
      code: 'IP_OPERATOR_SIGN_IN_REQUIRED',
      message: 'Run ttr login --fresh-mfa.',
      exitCode: CLI_EXIT.auth,
    });
  }
  const result = await exchangeFreshBrowserSession(config.baseUrl);
  if (result.userId !== userId) {
    throw new CliError({
      code: 'CLI_STEP_UP_ACCOUNT_MISMATCH',
      message:
        'Sign in to the browser with the same account as the CLI and run ttr auth step-up.',
      exitCode: CLI_EXIT.auth,
    });
  }
  const current = await readCliConfig();
  if (
    current.baseUrl !== config.baseUrl ||
    accessClaims(current.session?.accessToken)?.sub !== userId
  ) {
    throw new CliError({
      code: 'CLI_STEP_UP_SESSION_CHANGED',
      message: 'The saved CLI account changed. Run ttr auth step-up again.',
      exitCode: CLI_EXIT.auth,
    });
  }
  const nextConfig = {
    ...current,
    session: {
      accessToken: result.session.access_token,
      expiresAt: result.session.expires_at,
      refreshExpiresAt: result.session.refresh_expires_at,
      refreshToken: result.session.refresh_token,
      tokenType: result.session.token_type,
    },
  };
  await writeCliConfig(nextConfig);
  return nextConfig;
}
