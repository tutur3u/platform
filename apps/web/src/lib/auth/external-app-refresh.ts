import {
  type AppCoordinationTokenClaims,
  verifyAppCoordinationToken,
} from '@tuturuuu/auth/app-coordination';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isAbuseGuardFamilyAssigned } from '@tuturuuu/utils/abuse-guard/select';
import { hasUpstashRestEnv } from '@tuturuuu/utils/upstash-rest';
import {
  APP_TOKEN_REFRESH_SCOPE,
  deriveLegacyRefreshFamily,
  readRefreshFamily,
} from '@/lib/app-coordination/refresh-family';
import {
  consumeRefreshTokenWithGrace,
  type RefreshFamilyFence,
} from '@/lib/app-coordination/refresh-replay';
import {
  APP_TOKEN_REFRESH_NOT_BEFORE_ENV,
  isIssuedBeforeCutoff,
  readRefreshCutoff,
} from './app-token-refresh-cutoff';
import {
  checkRefreshGrant,
  type RefreshApp,
  type RefreshGrant,
} from './external-app-refresh-grant';

const REFRESH_REPLAY_KEY_PREFIX = 'app-token:refresh:used';
const REFRESH_FAMILY_REVOKED_KEY_PREFIX = 'app-token:refresh:family-revoked';

export type ExternalAppRefreshResult =
  | {
      claims: AppCoordinationTokenClaims;
      family: string;
      /** A retry of an already-consumed token inside the replay grace. */
      graceReplay: boolean;
    }
  | 'limited'
  /**
   * The grant ended because one membership read found no direct MEMBER row.
   * A candidate only: the caller must confirm it before telling the app.
   */
  | { claims: AppCoordinationTokenClaims; denied: 'not_a_member' }
  /** The account needs a second step this session doesn't record. */
  | { claims: AppCoordinationTokenClaims; denied: 'second_step' }
  | 'unavailable'
  | null;

/**
 * Whether a refresh may proceed without its replay fence. Only a
 * non-production runtime with no replay store configured at all (local,
 * preview or staging without Upstash and without an assigned guard) qualifies;
 * production and every runtime with a configured store fail closed.
 */
export function mayRefreshWithoutFence() {
  return (
    !isAbuseGuardFamilyAssigned('replay') &&
    !hasUpstashRestEnv() &&
    isNonProductionDeployment()
  );
}

/**
 * Verifies and consumes an external-app refresh token. Callers have already
 * checked the app secret and pass the registration it resolved, so the replay
 * pre-limit is keyed on the app and the token's rotation family instead of
 * the source IP: one app server refreshing for many users shares an egress IP.
 * Reusing a rotated token outside the replay grace revokes its whole family
 * until the newest possible successor expires (`familyTtlSeconds`, the
 * refresh-token lifetime). A token issued without a family gets one derived
 * from its own id, so its successors and a later reuse of it share the family.
 *
 * The fence fails closed for every app: an unavailable store answers
 * `unavailable` (503) unless `mayRefreshWithoutFence` exempts the runtime.
 * `checkRefreshGrant` re-checks the registry and workspace membership before
 * the fence records the token's first use: a refused grant revokes the
 * family, and a failed lookup records nothing, so a retry after the 503's
 * `Retry-After` is judged as a first use rather than a replay. `mayRenew`
 * runs at the same point for a live grant; it throws when it can't decide.
 */
export async function verifyExternalAppRefreshToken({
  admin,
  app,
  familyTtlSeconds,
  ip,
  mayRenew,
  replayGraceSeconds,
  refreshToken,
  targetApp,
}: {
  admin: TypedSupabaseClient;
  app: RefreshApp;
  familyTtlSeconds: number;
  ip: string;
  mayRenew: (claims: AppCoordinationTokenClaims) => Promise<boolean>;
  replayGraceSeconds: number;
  refreshToken: string;
  targetApp: string;
}): Promise<ExternalAppRefreshResult> {
  let verification: ReturnType<typeof verifyAppCoordinationToken>;

  try {
    verification = verifyAppCoordinationToken(refreshToken);
  } catch {
    return null;
  }

  if (!verification.ok) {
    return null;
  }

  const { claims } = verification;

  if (
    claims.target_app !== targetApp ||
    !claims.scopes.includes(APP_TOKEN_REFRESH_SCOPE)
  ) {
    return null;
  }

  // The optional cut-off runs before the replay fence, so a refused token
  // consumes nothing and leaves its family as it was.
  const cutoff = readRefreshCutoff();
  if (cutoff.kind === 'invalid') {
    console.warn(
      `${APP_TOKEN_REFRESH_NOT_BEFORE_ENV} is not an ISO UTC time; refusing refresh`
    );
    return 'unavailable';
  }
  if (isIssuedBeforeCutoff(claims, cutoff)) return null;

  const carriedFamily = readRefreshFamily(claims.scopes);
  const family =
    carriedFamily ??
    deriveLegacyRefreshFamily({ jti: claims.jti, sub: claims.sub, targetApp });
  const familyFence: RefreshFamilyFence = {
    key: `${REFRESH_FAMILY_REVOKED_KEY_PREFIX}:${targetApp}:${family}`,
    ttlSeconds: familyTtlSeconds,
  };
  const onError = (error: unknown) =>
    console.warn('External app refresh replay check failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  let grant: RefreshGrant | undefined;
  let renewable = false;
  const checkGrant = async (): Promise<RefreshGrant> => {
    const current = await checkRefreshGrant(admin, app, claims);
    if (current !== 'live') return current;
    try {
      renewable = await mayRenew(claims);
      return 'live';
    } catch {
      return 'unavailable';
    }
  };
  const consumeResult = await consumeRefreshTokenWithGrace({
    admit: async () => {
      grant = await checkGrant();
      return grant === 'live'
        ? 'admit'
        : grant === 'revoked' || grant === 'not_a_member'
          ? 'refuse'
          : 'unavailable';
    },
    keyPrefix: REFRESH_REPLAY_KEY_PREFIX,
    onError,
    exp: claims.exp,
    family: familyFence,
    graceSeconds: replayGraceSeconds,
    ip,
    jti: claims.jti,
    preLimit: {
      ip: null,
      // A legacy token's derived family is unique per token, so pacing those
      // stays per user.
      principal: carriedFamily
        ? `app:${targetApp}:family:${carriedFamily}`
        : `app:${targetApp}:sub:${claims.sub}`,
    },
    sub: claims.sub,
  });

  // Only a membership denial proven by this request's own grant check is
  // reported; a family revoked earlier stays an indistinct refusal.
  if (consumeResult === 'revoked' && grant === 'not_a_member') {
    return { claims, denied: 'not_a_member' };
  }
  if (consumeResult === 'replayed' || consumeResult === 'revoked') {
    return null;
  }
  if (consumeResult === 'limited') {
    return 'limited';
  }
  if (consumeResult === 'unavailable') {
    // A grant that ran and could not be read, or a fence store that is down
    // where no exemption applies.
    if (grant !== undefined || !mayRefreshWithoutFence()) return 'unavailable';
    // The exempt runtime has no fence store, so the grant runs on its own.
    grant = await checkGrant();
    if (grant === 'not_a_member') return { claims, denied: 'not_a_member' };
    if (grant !== 'live') return grant === 'revoked' ? null : 'unavailable';
  }

  if (!renewable) return { claims, denied: 'second_step' };

  return { claims, family, graceReplay: consumeResult === 'grace' };
}

/** Deploy markers that name a non-production runtime. */
const NON_PRODUCTION_DEPLOY_ENVS = new Set([
  'development',
  'local',
  'preview',
  'staging',
  'test',
]);

/**
 * Whether this runtime is known not to be production. An explicit deploy
 * marker wins (`TUTURUUU_DEPLOY_ENV`, then `VERCEL_ENV`) and counts only when
 * it is an allow-listed non-production value; without one, only a development
 * or test `NODE_ENV` counts. Anything else, including an unknown marker or an
 * unmarked build, is treated as production.
 */
export function isNonProductionDeployment(
  env: Record<string, string | undefined> = process.env
) {
  const deploy = (env.TUTURUUU_DEPLOY_ENV || env.VERCEL_ENV)
    ?.trim()
    .toLowerCase();
  if (deploy) return NON_PRODUCTION_DEPLOY_ENVS.has(deploy);
  const node = env.NODE_ENV?.trim().toLowerCase();
  return node === 'development' || node === 'test';
}
