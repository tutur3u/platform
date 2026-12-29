import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { aiConsentBrowserOriginTransferFor } from '@tuturuuu/utils/ai-consent-session';
import { mfaProofFromVerifiedClaims } from '@tuturuuu/utils/required-mfa-policy';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { createMfaTransfer } from '@tuturuuu/utils/required-mfa-transfer';
import { requiresWorkerRedeemProof } from '../app-redeem-proof';

/**
 * Browser/CLI handoffs must carry server-signed assurance, never raw metadata.
 * Worker-only targets mint only through the cross-app return, which binds
 * the handoff to the browser's PKCE challenge; this unbound mint refuses
 * them.
 */
export async function generateAssuredCrossAppToken(
  request: Request,
  supabase: TypedSupabaseClient,
  targetApp: string,
  originApp: string,
  expirySeconds = 300,
  cli?: { codeChallenge?: string; minimumMfaTime?: number }
): Promise<string | null> {
  if (requiresWorkerRedeemProof(targetApp)) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const assurance = await checkRequiredAccountMfa(
    request,
    {
      createUserClient: async () => supabase,
      createAdminClient: async () =>
        (await createAdminClient({ noCookie: true })) as TypedSupabaseClient,
      nowSeconds: () => Math.floor(Date.now() / 1000),
    },
    { userId: data.user.id }
  );
  if (assurance.status !== 'allowed') return null;
  const claims = await supabase.auth.getClaims();
  const proof =
    assurance.proof ??
    (claims.data?.claims?.sub === data.user.id && !claims.error
      ? mfaProofFromVerifiedClaims(claims.data.claims)
      : null);
  // A CLI login by phone approval is timed from the approval, when the handoff
  // is redeemed. That answer tells the person how to go on.
  if (
    cli &&
    ((proof &&
      proof.approvedAt === undefined &&
      proof.verifiedAt < Math.floor(Date.now() / 1000) - 600) ||
      (cli.minimumMfaTime !== undefined &&
        (!proof || proof.verifiedAt < cli.minimumMfaTime)))
  )
    return null;
  const mfaTransfer = createMfaTransfer(
    data.user.id,
    targetApp,
    proof ?? assurance.approvalProof ?? null
  );
  const aiConsentTransfer = aiConsentBrowserOriginTransferFor(
    request,
    data.user.id,
    targetApp
  );
  const args = {
    p_user_id: data.user.id,
    p_origin_app: originApp,
    p_target_app: targetApp,
    p_expiry_seconds: Math.min(300, Math.max(1, expirySeconds)),
    p_session_data: {
      ...(aiConsentTransfer ? { aiConsentTransfer } : {}),
      email: data.user.email ?? null,
      ...(mfaTransfer ? { mfaTransfer } : {}),
    },
  };
  const result = cli?.codeChallenge
    ? await supabase.rpc('generate_cross_app_token_pkce', {
        ...args,
        p_code_challenge: cli.codeChallenge,
        p_code_challenge_method: 'S256',
      })
    : await supabase.rpc('generate_cross_app_token', args);
  return result.error ? null : result.data;
}
