import {
  CLI_REMOTE_ACCESS_TTL_SECONDS,
  createCliAppSession,
  createCliSessionResponseBody,
  verifyCliRefreshToken,
} from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getConfirmedAuthEmail } from '@tuturuuu/supabase/next/user';
import {
  isKnownReplay,
  preLimitReplayAttempt,
  rememberReplay,
} from '@tuturuuu/utils/abuse-guard/replay-guard';
import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { AI_CONSENT_REQUIRED_SCOPE } from '@tuturuuu/utils/ai-consent-session';
import { allowsSessionRenewal } from '@tuturuuu/utils/required-mfa-policy';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCliAppSessionPolicy } from '@/lib/app-coordination/session-policy';
import { checkAppSessionEnd } from '@/lib/auth/app-session-end';
import { mayRefreshWithoutFence } from '@/lib/auth/external-app-refresh';
import { readCliSessionLabel } from '@/lib/cli-sessions/remote-token';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';

const refreshSchema = z.object({
  refreshToken: z.string().trim().min(1),
});

const REFRESH_REPLAY_KEY_PREFIX = 'cli:refresh:used';

type RefreshAttempt =
  | (() => Promise<'consumed' | 'replayed' | 'unavailable'>)
  | 'ended'
  | 'limited'
  | 'replayed'
  | 'unavailable'
  | 'unread';

async function prepareRefresh({
  exp,
  iat,
  ip,
  jti,
  sub,
}: {
  exp: number;
  iat: number;
  ip: string;
  jti: string;
  sub: string;
}): Promise<RefreshAttempt> {
  const ttlSeconds = exp - Math.floor(Date.now() / 1000);

  if (ttlSeconds <= 0 || !jti.trim() || !sub.trim()) {
    return 'replayed';
  }

  const key = `${REFRESH_REPLAY_KEY_PREFIX}:${sub}:${jti}`;
  // Known replays and over-limit callers cost no store operation.
  if (isKnownReplay(key)) return 'replayed';
  if (preLimitReplayAttempt(sub, ip) !== null) return 'limited';

  // Asked before the token is marked as used, so a retry after a failed read
  // is judged afresh and nobody is signed out by it.
  const endCheck = await checkAppSessionEnd({ issuedAt: iat, userId: sub });
  if (endCheck === 'unavailable') return 'unread';
  if (endCheck === 'ended') return 'ended';

  const redis = await getUpstashRestRedisClient({
    family: 'replay',
    fairness: { principal: sub, source: guardSourceBucket(ip) },
  }).catch(() => null);
  if (!redis) {
    return 'unavailable';
  }

  // Refuse stored replays (including the legacy store) before reading Auth.
  // Only the conditional write after the lookup decides who may issue.
  try {
    if ((await redis.get(key)) !== null) {
      rememberReplay(key, exp);
      return 'replayed';
    }
  } catch {
    return 'unavailable';
  }
  return async () => {
    const remaining = exp - Math.floor(Date.now() / 1000);
    if (remaining <= 0) return 'replayed';
    try {
      const consumed = await redis.set(key, '1', { ex: remaining, nx: true });
      if (consumed === 'OK') return 'consumed';
      rememberReplay(key, exp);
      return 'replayed';
    } catch {
      return 'unavailable';
    }
  };
}

/** Current Auth state for the subject; null when Auth cannot be reached. */
async function readAuthUser(userId: string) {
  try {
    const sbAdmin = await createAdminClient({ noCookie: true });
    return await sbAdmin.auth.admin.getUserById(userId);
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }

  const verification = verifyCliRefreshToken(parsed.data.refreshToken);

  if (!verification.ok) {
    return NextResponse.json(
      { error: 'Invalid or expired refresh token' },
      { status: 401 }
    );
  }

  // The new session is dated before the check, so a slow answer cannot make it
  // younger than an end of sessions that came in between.
  const issuedAt = new Date();
  const attempt = await prepareRefresh({
    exp: verification.claims.exp,
    iat: verification.claims.iat,
    ip: extractIPFromRequest(request.headers),
    jti: verification.claims.jti,
    sub: verification.claims.sub,
  });

  if (attempt === 'limited') {
    return NextResponse.json(
      { error: 'Too many refresh attempts' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }
  if (
    attempt === 'unread' ||
    (attempt === 'unavailable' && !mayRefreshWithoutFence())
  ) {
    return NextResponse.json(
      { error: 'Refresh temporarily unavailable' },
      { status: 503, headers: { 'Retry-After': '30' } }
    );
  }
  if (attempt === 'ended' || attempt === 'replayed') {
    return NextResponse.json(
      { error: 'Invalid or expired refresh token' },
      { status: 401 }
    );
  }
  // SR-926: every refresh re-reads Auth for this subject. The new session's
  // email is the confirmed Auth email only, never the old token's claim.
  const authLookup = await readAuthUser(verification.claims.sub);

  if (!authLookup || authLookup.error) {
    return NextResponse.json(
      {
        code: 'AUTH_IDENTITY_UNAVAILABLE',
        error: 'Unable to verify account identity',
      },
      { status: 503, headers: { 'Retry-After': '30' } }
    );
  }

  const { data } = authLookup;
  if (!data.user || data.user.id !== verification.claims.sub) {
    return NextResponse.json(
      { error: 'Invalid or expired refresh token' },
      { status: 401 }
    );
  }

  if (!allowsSessionRenewal(data.user, verification.claims.mfa ?? null)) {
    return NextResponse.json(
      { code: 'MFA_REQUIRED', error: 'MFA verification required' },
      { status: 403 }
    );
  }

  const consumeResult =
    typeof attempt === 'function' ? await attempt() : attempt;
  if (consumeResult === 'unavailable') {
    // Without the fence a stolen, already used token would work again.
    if (!mayRefreshWithoutFence()) {
      return NextResponse.json(
        { error: 'Refresh temporarily unavailable' },
        { status: 503, headers: { 'Retry-After': '30' } }
      );
    }
    console.warn('CLI refresh replay protection unavailable; continuing');
  } else if (consumeResult !== 'consumed') {
    return NextResponse.json(
      { error: 'Invalid or expired refresh token' },
      { status: 401 }
    );
  }

  // The registry is read only after the replay and rate-limit guards, so a
  // replayed or flooded refresh token never reaches it.
  const policy = await getCliAppSessionPolicy();
  const registeredSessionId = verification.claims.cli_session_id;
  let accessTtlSeconds = policy.cliAccessTtlSeconds;
  if (registeredSessionId) {
    const registered = await supabaseCliSessionStore
      .refresh({
        refreshTtlSeconds: policy.cliRefreshTtlSeconds,
        sessionId: registeredSessionId,
        userId: verification.claims.sub,
      })
      .catch(() => null);
    if (!registered) {
      return NextResponse.json(
        { error: 'Refresh temporarily unavailable' },
        { status: 503, headers: { 'Retry-After': '30' } }
      );
    }
    if (registered.status !== 'active') {
      return NextResponse.json(
        { error: 'Invalid or expired refresh token' },
        { status: 401 }
      );
    }
    if (registered.origin === 'remote') {
      accessTtlSeconds = Math.min(
        accessTtlSeconds,
        CLI_REMOTE_ACCESS_TTL_SECONDS
      );
    }
  }

  // Every session issued before registration came from a browser login, so
  // its first refresh registers it as interactive. A failed registration
  // keeps it unregistered, which grants nothing new.
  const cliSessionId =
    registeredSessionId ??
    (await supabaseCliSessionStore
      .register({
        label: readCliSessionLabel(request),
        refreshTtlSeconds: policy.cliRefreshTtlSeconds,
        userId: verification.claims.sub,
      })
      .catch(() => {
        console.error('CLI session registration on refresh failed');
        return undefined;
      }));
  const session = createCliAppSession(
    {
      accessExpiresInSeconds: accessTtlSeconds,
      aiConsentRequired: verification.claims.scopes.includes(
        AI_CONSENT_REQUIRED_SCOPE
      ),
      cliSessionId,
      email: getConfirmedAuthEmail(data.user),
      mfa: verification.claims.mfa,
      refreshExpiresInSeconds: policy.cliRefreshTtlSeconds,
      userId: verification.claims.sub,
    },
    { now: issuedAt }
  );

  return NextResponse.json(createCliSessionResponseBody(session));
}
