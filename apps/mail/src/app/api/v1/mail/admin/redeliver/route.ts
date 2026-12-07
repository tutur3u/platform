import { verifyAppSessionRequestWithToken } from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { mailRedeliverRequest } from '@tuturuuu/internal-api/mail-admin';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isRequiredMfaAppSessionAllowed } from '@tuturuuu/utils/required-mfa-app-session';
import { isMfaSessionProof } from '@tuturuuu/utils/required-mfa-policy';
import { type NextRequest, NextResponse } from 'next/server';
import { safeErrorFields, safeLogUuid } from '@/lib/mail/log-safety';
import { redeliverFromCatchAll } from '@/lib/mail/redelivery/redeliver';

const MAX_BODY_CHARS = 2048;
/** The `ttr` write window (`freshForWrites`). */
const APPLY_MFA_MAX_AGE_SECONDS = 600;

const statuses = {
  count_mismatch: 409,
  domain_unavailable: 409,
  forbidden: 403,
  identity_unverified: 409,
  invalid_input: 400,
  mailbox_ineligible: 409,
  mailbox_not_found: 404,
  operation_unavailable: 503,
  resolver_mismatch: 409,
} as const;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });
}

/** Applying needs a recent MFA proof, whatever the account's MFA policy. */
function hasFreshMfa(proof: unknown) {
  const now = Math.floor(Date.now() / 1000);
  return (
    isMfaSessionProof(proof) &&
    proof.verifiedAt <= now &&
    now - proof.verifiedAt <= APPLY_MFA_MAX_AGE_SECONDS &&
    (proof.expiresAt === undefined || proof.expiresAt > now)
  );
}

/**
 * Staff-only. Accepts a `ttr` CLI bearer, never a browser cookie, so there is no
 * cross-site request surface. The database then verifies the actor with the
 * same root-admin staff gate as the other Mail admin operations.
 */
export async function POST(request: NextRequest) {
  try {
    const bearer = request.headers
      .get('authorization')
      ?.match(/^Bearer (\S+)$/iu)?.[1];
    const session = verifyAppSessionRequestWithToken(request, {
      requiredScope: CLI_APP_ACCESS_SCOPE,
      targetApp: CLI_APP_TARGET_APP,
    });
    if (
      !bearer ||
      !session.ok ||
      session.token !== bearer ||
      session.claims.origin_app !== 'cli' ||
      !session.claims.sub
    ) {
      return json({ error: 'unauthorized' }, 401);
    }
    if (!(await isRequiredMfaAppSessionAllowed(session.claims)))
      return json({ error: 'mfa_required' }, 403);

    if (
      request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
    )
      return json({ error: 'invalid_input' }, 400);
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS)
      return json({ error: 'payload_too_large' }, 413);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return json({ error: 'invalid_input' }, 400);
    }
    const input = mailRedeliverRequest.safeParse(payload);
    if (!input.success) return json({ error: 'invalid_input' }, 400);
    if (input.data.apply && !hasFreshMfa(session.claims.mfa))
      return json({ error: 'mfa_step_up_required' }, 403);

    const result = await redeliverFromCatchAll(
      { ...input.data, actorId: session.claims.sub },
      { admin: await createAdminClient({ noCookie: true }) }
    );
    // Identifiers only; the address never reaches the logs.
    console.info(
      input.data.apply
        ? '[mail] catch-all redelivery apply'
        : '[mail] catch-all redelivery dry run',
      {
        actorId: safeLogUuid(session.claims.sub),
        operationId: safeLogUuid(
          'error' in result ? undefined : result.operationId
        ),
      }
    );
    return 'error' in result
      ? json(result, statuses[result.error])
      : json(result);
  } catch (error) {
    console.error('[mail] catch-all redelivery request failed', {
      error: safeErrorFields(error),
    });
    return json({ error: 'unavailable' }, 503);
  }
}
