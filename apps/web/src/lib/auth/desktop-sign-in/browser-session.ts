import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  mfaProofFromVerifiedClaims,
  primaryProofTime,
  readRequiredMfaPolicy,
  satisfiesRequiredMfaPolicy,
} from '@tuturuuu/utils/required-mfa-policy';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { isBrowserSessionId, isSignInSessionActive } from '../sign-in-handoff';
import { PRIMARY_MAX_AGE_SECONDS } from './config';
import { type Channel, eligible } from './channels';

export type BrowserSignIn = {
  email: string;
  primaryVerifiedAt: number;
  factorVerifiedAt?: number;
  sessionId: string;
  supabase: TypedSupabaseClient;
  userId: string;
};

export type BrowserSignInResult =
  | { status: 'ready'; signIn: BrowserSignIn }
  | {
      status: 'again' | 'other-way' | 'second-factor';
      email: string;
      sessionId: string;
      userId: string;
    }
  | { status: 'signed-out' }
  | { status: 'not-offered' }
  | { status: 'refused' };

/** What a session may hold besides its first factor. */
const LATER_METHODS: ReadonlySet<unknown> = new Set([
  'mfa/phone',
  'mfa/recovery_code',
  'mfa/webauthn',
  'token_refresh',
  'totp',
]);

/** Do not accept recovery, email links or sessions created by this exchange. */
function isInteractiveSignIn({ amr }: { amr?: unknown }): boolean {
  if (!Array.isArray(amr)) return false;
  const first = amr
    .map((entry: { method?: unknown } | null) => entry?.method)
    .filter((method) => !LATER_METHODS.has(method));
  return (
    first.length === 1 &&
    (first[0] === 'oauth' || first[0] === 'password' || first[0] === 'passkey')
  );
}

/**
 * The sign-in behind this browser's session cookie. Only `ready` may continue:
 * an interactive sign-in within five minutes, the second factor when the account
 * has one, and an account that may sign in. Anything unreadable is a refusal.
 */
export async function readBrowserSignIn(
  request: Pick<Request, 'headers'>,
  channel: Channel
): Promise<BrowserSignInResult> {
  try {
    // Without the request, so that no other credential in it is considered.
    const supabase = (await createClient()) as TypedSupabaseClient;
    const { data, error } = await supabase.auth.getUser();
    const user = data?.user;
    if (error || !user) return { status: 'signed-out' };
    if (!eligible(channel, user)) {
      return { status: 'not-offered' };
    }

    const now = Math.floor(Date.now() / 1000);
    const verified = await supabase.auth.getClaims();
    const claims = verified.data?.claims;
    if (
      verified.error ||
      claims?.sub !== user.id ||
      !isBrowserSessionId(claims.session_id) ||
      !user.email ||
      !user.email_confirmed_at ||
      user.is_anonymous ||
      claims.is_anonymous === true
    ) {
      return { status: 'refused' };
    }
    const sessionId = claims.session_id;
    if (!(await isSignInSessionActive({ sessionId, userId: user.id }))) {
      return { status: 'refused' };
    }

    const person = { email: user.email, sessionId, userId: user.id };
    if (!isInteractiveSignIn(claims)) {
      // An email code or a company's sign-in: again the same way never helps.
      return { ...person, status: 'other-way' };
    }
    const primaryVerifiedAt = primaryProofTime(claims, now);
    if (
      primaryVerifiedAt === null ||
      now - primaryVerifiedAt > PRIMARY_MAX_AGE_SECONDS
    ) {
      return { ...person, status: 'again' };
    }

    // One the person added themselves counts as much as a required one.
    const hasFactor = user.factors?.some(({ status }) => status === 'verified');
    if (hasFactor && claims.aal !== 'aal2') {
      return { ...person, status: 'second-factor' };
    }
    const assurance = await checkRequiredAccountMfa(
      request,
      {
        createUserClient: async () => supabase,
        createAdminClient: async () =>
          (await createAdminClient({ noCookie: true })) as TypedSupabaseClient,
        nowSeconds: () => now,
      },
      { userId: user.id }
    );
    if (assurance.status === 'required') {
      return { ...person, status: 'second-factor' };
    }
    if (assurance.status !== 'allowed') return { status: 'refused' };

    const policy = readRequiredMfaPolicy(user.app_metadata);
    const proof = mfaProofFromVerifiedClaims(claims, now);
    if (
      (hasFactor || policy.required) &&
      (!proof ||
        proof.verifiedAt < primaryVerifiedAt ||
        now - proof.verifiedAt > PRIMARY_MAX_AGE_SECONDS ||
        !satisfiesRequiredMfaPolicy(policy, proof, now))
    )
      return { ...person, status: 'second-factor' };
    return {
      signIn: {
        ...person,
        primaryVerifiedAt,
        factorVerifiedAt: proof?.verifiedAt,
        supabase,
      },
      status: 'ready',
    };
  } catch {
    return { status: 'refused' };
  }
}
