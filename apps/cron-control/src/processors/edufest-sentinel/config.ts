import {
  ACTION_KINDS,
  type ActionKind,
  DEFAULT_RECOVERY_POLICY,
  DEFAULT_SENTINEL_CONFIG,
  EVENT_GRACE_MS,
  type RecoveryMode,
  type SentinelConfig,
  withSlo,
} from '@tuturuuu/edufest-ops';
import { decodeOpsSecret } from '@tuturuuu/edufest-ops';

/**
 * Sentinel settings, all from Worker variables and secrets. Unset or invalid
 * values fail safe: no hall origin means the job is unconfigured, an unknown
 * mode means `observe`, and only listed actions can ever run.
 */
export interface SentinelEnv {
  EDUFEST_SENTINEL_HALL_ORIGIN?: string;
  EDUFEST_SENTINEL_OBS_TOKEN?: string;
  /** `observe` (default), `dry-run` or `act`. */
  EDUFEST_SENTINEL_MODE?: string;
  /** Comma-separated action kinds allowed in `act` mode. */
  EDUFEST_SENTINEL_ACTIONS?: string;
  /** 32 bytes, base64url: the HMAC key for the Hall ops endpoint. */
  EDUFEST_SENTINEL_OPS_SECRET?: string;
  EDUFEST_SENTINEL_ROLLBACK_VERSION_ID?: string;
  EDUFEST_SENTINEL_CF_ACCOUNT_ID?: string;
  EDUFEST_SENTINEL_CF_SCRIPT?: string;
  EDUFEST_SENTINEL_CF_DEPLOY_TOKEN?: string;
  EDUFEST_SENTINEL_MIRA_WEBHOOK_URL?: string;
  EDUFEST_SENTINEL_MIRA_WEBHOOK_SECRET?: string;
  /** `1` sends owner alerts through the root operator alert RPC. */
  EDUFEST_SENTINEL_OWNER_ALERTS?: string;
  /** Required ISO event end for quota projection and the job cutoff. */
  EDUFEST_SENTINEL_EVENT_END?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_URL?: string;
}

export interface SentinelSettings {
  hall: URL;
  obsToken: string;
  opsKey: Uint8Array | null;
  mira: { url: URL; secret: string } | null;
  ownerAlerts: boolean;
  rollback: { accountId: string; script: string; token: string } | null;
  config: SentinelConfig;
}

const TOKEN = /^[\x21-\x7e]{16,512}$/u;
const VERSION = /^[A-Za-z0-9-]{8,64}$/u;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/u;

export function httpsOrigin(raw: string | undefined): URL | null {
  try {
    const url = new URL(raw?.trim() ?? '');
    const loopback =
      url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
      return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function token(raw: string | undefined) {
  const value = raw?.trim() ?? '';
  return TOKEN.test(value) ? value : null;
}

export function sentinelPastCutoff(eventEnd: string | undefined, now: number) {
  return now >= Date.parse(eventEnd ?? '') + EVENT_GRACE_MS;
}

export function readSettings(
  env: SentinelEnv
): SentinelSettings | { problem: string } {
  const hall = httpsOrigin(env.EDUFEST_SENTINEL_HALL_ORIGIN);
  if (!hall)
    return { problem: 'EDUFEST_SENTINEL_HALL_ORIGIN unset or invalid' };
  const obsToken = token(env.EDUFEST_SENTINEL_OBS_TOKEN);
  if (!obsToken) return { problem: 'EDUFEST_SENTINEL_OBS_TOKEN unset' };

  const mode: RecoveryMode = (['observe', 'dry-run', 'act'] as const).includes(
    env.EDUFEST_SENTINEL_MODE as RecoveryMode
  )
    ? (env.EDUFEST_SENTINEL_MODE as RecoveryMode)
    : 'observe';
  const enabled = (env.EDUFEST_SENTINEL_ACTIONS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is ActionKind =>
      (ACTION_KINDS as readonly string[]).includes(part)
    );
  const versionId = env.EDUFEST_SENTINEL_ROLLBACK_VERSION_ID?.trim() ?? '';
  const accountId = env.EDUFEST_SENTINEL_CF_ACCOUNT_ID?.trim() ?? '';
  const script = env.EDUFEST_SENTINEL_CF_SCRIPT?.trim() ?? '';
  const deployToken = token(env.EDUFEST_SENTINEL_CF_DEPLOY_TOKEN);
  const rollback =
    VERSION.test(versionId) &&
    /^[a-f0-9]{32}$/u.test(accountId) &&
    SLUG.test(script) &&
    deployToken
      ? { accountId, script, token: deployToken }
      : null;

  const miraUrl = httpsOrigin(env.EDUFEST_SENTINEL_MIRA_WEBHOOK_URL);
  const miraSecret = token(env.EDUFEST_SENTINEL_MIRA_WEBHOOK_SECRET);
  const end = Date.parse(env.EDUFEST_SENTINEL_EVENT_END ?? '');
  if (!Number.isFinite(end))
    return { problem: 'EDUFEST_SENTINEL_EVENT_END unset or invalid' };

  return {
    hall,
    obsToken,
    opsKey: decodeOpsSecret(env.EDUFEST_SENTINEL_OPS_SECRET),
    mira:
      miraUrl && miraSecret && miraSecret.length >= 32
        ? { url: miraUrl, secret: miraSecret }
        : null,
    ownerAlerts:
      env.EDUFEST_SENTINEL_OWNER_ALERTS === '1' &&
      !!env.SUPABASE_URL &&
      !!env.SUPABASE_SECRET_KEY,
    rollback,
    config: {
      ...DEFAULT_SENTINEL_CONFIG,
      slo: withSlo({ eventEndAt: end }),
      recovery: {
        ...DEFAULT_RECOVERY_POLICY,
        mode,
        enabled,
        rollbackVersionId: rollback ? versionId : null,
      },
    },
  };
}
