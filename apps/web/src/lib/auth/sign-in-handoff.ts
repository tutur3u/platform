import { createHash } from 'node:crypto';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isUserCurrentlySuspended } from '@tuturuuu/utils/abuse-protection/user-suspension';
import {
  createSignedAccessToken,
  verifySignedAccessToken,
} from '@tuturuuu/utils/signed-access-token';
import { z } from 'zod';
import { readExternalSessionState } from './external-session-state';

/** Who the sign-in is for. Each purpose signs with its own key. */
export type SignInPurpose = 'desktop';

type PageApproval = {
  purpose: SignInPurpose;
  /** Browser session that is looking at the page. */
  sessionId: string;
  userId: string;
  /** Every request value the approval covers; null when the request has none. */
  values: Record<string, string | number | null>;
};

export function isBrowserSessionId(value: unknown): value is string {
  return z.uuid().safeParse(value).success;
}

function approvalDigest({ sessionId, userId, values }: PageApproval) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        userId,
        sessionId,
        Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)),
      ])
    )
    .digest('base64url');
}

/**
 * Value carried by the button of a sign-in page. It is written only into the
 * page of the signed-in browser session. In a browser, a request that brings it
 * back comes from a press on that page, for the same account and request. It
 * does not prove a press by a program that holds the session itself.
 */
export function createPageApproval(approval: PageApproval, ttlSeconds: number) {
  return createSignedAccessToken(
    `sign-in-page:v2:${approval.purpose}`,
    { digest: approvalDigest(approval) },
    ttlSeconds
  ).token;
}

export function isPageApproved(value: unknown, expected: PageApproval) {
  const claims = verifySignedAccessToken(
    `sign-in-page:v2:${expected.purpose}`,
    value
  );
  return claims?.digest === approvalDigest(expected);
}

const SESSION_CHECK_TIMEOUT_MS = 5000;

/**
 * Whether the browser session still exists and its account may sign in: not
 * banned, deleted or suspended. Pass the session id of a verified mark. An
 * error or no answer in time means no.
 */
export async function isSignInSessionActive({
  sessionId,
  userId,
}: {
  sessionId: string;
  userId: string;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const admin = (await createAdminClient({
      noCookie: true,
    })) as TypedSupabaseClient;
    const [state, suspended] = await Promise.all([
      readExternalSessionState(admin, userId, sessionId),
      isUserCurrentlySuspended(userId),
    ]);
    return state.ok && state.session !== null && suspended === false;
  };
  try {
    return await Promise.race([
      check(),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), SESSION_CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
