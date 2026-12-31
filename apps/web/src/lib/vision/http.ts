import 'server-only';

import { checkCsrf } from '@tuturuuu/auth/csrf';
import {
  createAdminClient,
  getBearerAccessToken,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { extractIPFromHeaders } from '@tuturuuu/utils/abuse-protection';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { isUuid } from '@tuturuuu/vision-core/board';
import type { NextRequest, NextResponse } from 'next/server';
import { type SessionAuthContext, withSessionAuth } from '@/lib/api-auth';
import { isFeatureEnabled } from '@/lib/feature-flags/server';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import { VisionError, visionRefusal } from './response';

const MINUTE = 60_000;
/**
 * Counted apart from the other routes: a move sends up to 200 boards and a few
 * hundred photos, and must not use up what the person may change elsewhere.
 */
const LIMITS = {
  read: { windowMs: MINUTE, maxRequests: 600 },
  room: { windowMs: MINUTE, maxRequests: 30 },
  board: { windowMs: MINUTE, maxRequests: 240 },
  photo: { windowMs: MINUTE, maxRequests: 240 },
} as const;
type Limit = keyof typeof LIMITS;

async function count(limit: Limit, who: string) {
  const { allowed, reset } = await checkRateLimitRedis(
    `vision:${limit}:${who}`,
    LIMITS[limit]
  );
  if (allowed) return;
  const retryAfter = Math.max(1, reset - Math.floor(Date.now() / 1000));
  throw new VisionError('too_many_requests', { retryAfter });
}

/** A change with a cookie must come from this website itself. */
function refuseOtherWebsites(request: NextRequest) {
  const { ok } = checkCsrf({
    allowedOrigins: [request.nextUrl.origin],
    bearerRequiresNoSessionCookie: true,
    headers: request.headers,
    method: request.method,
    pathname: request.nextUrl.pathname,
  });
  if (!ok) throw new VisionError('cross_site');
}

/** Off until it was checked on the real website, and whenever nobody can say. */
async function requireSwitch(request: NextRequest) {
  if (!(await isFeatureEnabled('VISION_BOARDS_SYNC', { request })))
    throw new VisionError('not_ready');
}

/**
 * The account's second step, read from the session that `withSessionAuth` let in
 * and from no other credential on the same request.
 */
async function requireSecondStep(
  request: NextRequest,
  { user, supabase }: SessionAuthContext
) {
  const bearer = getBearerAccessToken(request);
  // The session of another app. The boards are only for the person.
  if (bearer?.startsWith('ttr_app_')) throw new VisionError('unauthorized');
  const client = {
    auth: {
      getClaims: () => supabase.auth.getClaims(bearer),
      getUser: () => supabase.auth.getUser(),
    },
  } as unknown as TypedSupabaseClient;
  const { status } = await checkRequiredAccountMfa(
    request,
    {
      createUserClient: async () => client,
      createAdminClient: async () =>
        (await createAdminClient({ noCookie: true })) as TypedSupabaseClient,
      nowSeconds: () => Math.floor(Date.now() / 1000),
    },
    { userId: user.id }
  );
  if (status === 'unavailable') throw new VisionError('try_again');
  if (status === 'invalid') throw new VisionError('unauthorized');
  if (status !== 'allowed') throw new VisionError('second_step_required');
}

export type VisionRequest<Params> = {
  request: NextRequest;
  params: Params;
  wsId: string;
  actorId: string;
};

/**
 * Every route of the boards. Whether the workspace is this person's own is checked
 * in the database, together with the read or write itself.
 */
export function visionRoute<Params extends { wsId: string }>(
  limit: Limit,
  maxPayloadSize: number,
  action: (context: VisionRequest<Params>) => Promise<NextResponse>
) {
  const signedIn = withSessionAuth<Params>(
    async (request, auth, params) => {
      try {
        // Only by ID, and the same answer as for a workspace that isn't theirs.
        if (!Object.values(params).every(isUuid))
          throw new VisionError('not_found');
        refuseOtherWebsites(request);
        await count(limit, `user:${auth.user.id}`);
        await requireSwitch(request);
        await requireSecondStep(request, auth);
        const { wsId } = params;
        return await action({ request, params, wsId, actorId: auth.user.id });
      } catch (error) {
        return visionRefusal(error);
      }
    },
    // No session of another app and no temporary access for an assistant: both
    // are off unless a route asks for them. The limits are counted here.
    { maxPayloadSize, rateLimit: false }
  );
  return async (
    request: NextRequest,
    context: { params: Promise<Params> }
  ): Promise<NextResponse> => {
    try {
      await count(limit, `ip:${extractIPFromHeaders(request.headers)}`);
    } catch (error) {
      return visionRefusal(error);
    }
    return signedIn(request, context);
  };
}

/** The bytes of a request, counted while they come in. */
export async function readBytes(
  request: Request,
  most: number
): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) throw new VisionError('invalid');
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most) {
        void reader.cancel().catch(() => undefined);
        throw new VisionError('too_large');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}
