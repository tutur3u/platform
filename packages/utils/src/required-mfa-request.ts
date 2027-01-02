import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { verifyAppCoordinationToken } from './app-coordination-token';
import {
  isRetryableAuthError,
  type VerifiedUserResult,
} from './request-verified-user';
import { bindCurrentMfaFactor } from './required-mfa-lineage';
import {
  isMfaSessionProof,
  type MfaSessionProof,
  mfaProofFromVerifiedClaims,
  readRequiredMfaPolicy,
  requiresFreshPrimaryForMfa,
  satisfiesRequiredMfaPolicy,
} from './required-mfa-policy';
import { hasVerifiedTotpFactor } from './session-assurance';

type RequestLike = Pick<Request, 'headers'> & Partial<Pick<Request, 'url'>>;
export type AccountAssuranceResult =
  | {
      status: 'allowed';
      userId: string;
      proof: MfaSessionProof | null;
      /** The approving phone's own second step, for a session that passed
       * through a mobile approval. A handoff may carry it until the approval
       * runs out; it doesn't stand in for a step on this session. */
      approvalProof?: MfaSessionProof;
      /** When the mobile approval that let this session pass runs out, in
       * seconds. Set whether or not the phone had a second step of its own. */
      approvalEndsAt?: number;
    }
  | { status: 'required'; userId: string }
  | { status: 'unavailable' }
  | { status: 'invalid' };

export interface AccountAssuranceDependencies {
  createUserClient(request: RequestLike): Promise<TypedSupabaseClient>;
  createAdminClient(): Promise<TypedSupabaseClient>;
  nowSeconds(): number;
  /** Request-scoped lookup for an app token's principal; defaults to admin. */
  getAppTokenUser?(userId: string): Promise<VerifiedUserResult>;
}

type ConsumedApproval = {
  approvedAt: number;
  until: number;
  requiredMfaProof: unknown;
};

/** The latest mobile approval consumed by exactly this provider session that
 * has not run out, `null` without one, or `unavailable` when it can't be read. */
async function readConsumedApproval(
  admin: TypedSupabaseClient,
  userId: string,
  sessionId: string,
  now: number
): Promise<ConsumedApproval | null | 'unavailable'> {
  const result = await admin
    .from('qr_login_challenges')
    .select('approved_at, approval_metadata, request_metadata')
    .eq('approver_user_id', userId)
    .eq('status', 'consumed')
    .eq('request_metadata->>kind', 'mfa_mobile_approval')
    .eq('request_metadata->>requesterSessionId', sessionId)
    .eq('approval_metadata->>approverSessionId', sessionId)
    .not('consumed_at', 'is', null)
    .order('approved_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) return 'unavailable';
  if (!result.data) return null;
  const metadata = result.data.approval_metadata as Record<
    string,
    unknown
  > | null;
  // `now` is in whole seconds, so both times are too.
  const seconds = (value: unknown) =>
    typeof value === 'string'
      ? Math.floor(Date.parse(value) / 1000)
      : Number.NaN;
  const approvedAt = seconds(result.data.approved_at);
  const until = seconds(metadata?.mobileMfaValidUntil);
  return approvedAt <= now && until > now
    ? { approvedAt, until, requiredMfaProof: metadata?.requiredMfaProof }
    : null;
}

/** Enforces fresh server-owned policy, never user metadata or unverified JWTs.
 * An account with a verified authenticator app needs an `aal2` session, or a
 * mobile approval bound to its session, whether or not the policy is set.
 * Authentication/authorization remains the responsibility of each route.
 * This helper intentionally has no policy cache: recovery takes effect on the
 * next request, including for an already-issued app access/refresh token.
 */
export async function checkRequiredAccountMfa(
  request: RequestLike,
  dependencies: AccountAssuranceDependencies,
  /** Bind to the principal resolved by the route, using its selected credential.
   * Never approve one cookie while the route authorizes another identity. */
  principal: { userId: string; appToken?: string }
): Promise<AccountAssuranceResult> {
  try {
    const token = principal.appToken;
    let user: SupabaseUser;
    let proof: MfaSessionProof | null;
    let sessionId: string | undefined;
    let admin: TypedSupabaseClient | undefined;
    const now = dependencies.nowSeconds();
    if (token) {
      const verification = verifyAppCoordinationToken(token);
      if (!verification.ok) return { status: 'invalid' };
      admin = await dependencies.createAdminClient();
      const result = await (dependencies.getAppTokenUser?.(
        verification.claims.sub
      ) ?? admin.auth.admin.getUserById(verification.claims.sub));
      if (result.error || !result.data.user) return { status: 'unavailable' };
      user = result.data.user;
      if (user.id !== verification.claims.sub || user.id !== principal.userId) {
        return { status: 'invalid' };
      }
      proof = verification.claims.mfa ?? null;
      sessionId = proof?.sessionId;
    } else {
      const client = await dependencies.createUserClient(request);
      const result = await client.auth.getUser();
      if (isRetryableAuthError(result.error)) return { status: 'unavailable' };
      if (result.error || !result.data.user) return { status: 'invalid' };
      user = result.data.user;
      if (user.id !== principal.userId) return { status: 'invalid' };
      if (user.banned_until && Date.parse(user.banned_until) / 1000 > now)
        return { status: 'invalid' };
      const required = readRequiredMfaPolicy(user.app_metadata).required;
      // No extra claims request is needed for accounts without the policy or
      // an authenticator app.
      if (!required && !hasVerifiedTotpFactor(user.factors)) {
        return { status: 'allowed', userId: user.id, proof: null };
      }
      const claims = await client.auth.getClaims();
      if (isRetryableAuthError(claims.error)) return { status: 'unavailable' };
      if (claims.error || claims.data?.claims?.sub !== user.id) {
        return { status: 'invalid' };
      }
      if (!required) {
        let approvalEndsAt: number | undefined;
        if (claims.data.claims.aal !== 'aal2') {
          const session = claims.data.claims.session_id;
          if (typeof session !== 'string' || !session)
            return { status: 'required', userId: user.id };
          const approval = await readConsumedApproval(
            await dependencies.createAdminClient(),
            user.id,
            session,
            now
          );
          if (approval === 'unavailable') return { status: 'unavailable' };
          if (!approval) return { status: 'required', userId: user.id };
          approvalEndsAt = approval.until;
          const source = approval.requiredMfaProof;
          if (isMfaSessionProof(source))
            return {
              status: 'allowed',
              userId: user.id,
              proof: null,
              approvalEndsAt,
              approvalProof: {
                ...source,
                approvedAt: approval.approvedAt,
                expiresAt: approval.until,
              },
            };
        }
        return {
          status: 'allowed',
          userId: user.id,
          proof: null,
          ...(approvalEndsAt === undefined ? {} : { approvalEndsAt }),
        };
      }
      if (requiresFreshPrimaryForMfa(user.app_metadata, claims.data.claims))
        return { status: 'required', userId: user.id };
      proof = mfaProofFromVerifiedClaims(claims.data.claims, now);
      sessionId =
        typeof claims.data.claims.session_id === 'string'
          ? claims.data.claims.session_id
          : undefined;
    }
    if (user.banned_until && Date.parse(user.banned_until) / 1000 > now)
      return { status: 'invalid' };
    const policy = readRequiredMfaPolicy(user.app_metadata);
    if (!policy.required) return { status: 'allowed', userId: user.id, proof };
    if (proof && satisfiesRequiredMfaPolicy(policy, proof, now)) {
      admin ??= await dependencies.createAdminClient();
      const bound = await bindCurrentMfaFactor(admin, user.id, proof, !token);
      if (bound) return { status: 'allowed', userId: user.id, proof: bound };
    }
    // A signed app proof is immutable: only its original provider requester
    // may consume a new mobile approval and mint a replacement handoff.
    if (!token && sessionId && Number.isFinite(policy.verifiedAfter)) {
      admin ??= await dependencies.createAdminClient();
      const approval = await readConsumedApproval(
        admin,
        user.id,
        sessionId,
        now
      );
      if (approval === 'unavailable') return { status: 'unavailable' };
      const source = approval?.requiredMfaProof;
      if (
        approval &&
        approval.approvedAt > policy.verifiedAfter &&
        isMfaSessionProof(source) &&
        satisfiesRequiredMfaPolicy(policy, source, now)
      ) {
        const bound = await bindCurrentMfaFactor(admin, user.id, source);
        if (bound)
          return {
            status: 'allowed',
            userId: user.id,
            proof: {
              ...bound,
              approvedAt: approval.approvedAt,
              expiresAt: approval.until,
            },
          };
      }
    }
    return { status: 'required', userId: user.id };
  } catch {
    return { status: 'unavailable' };
  }
}
