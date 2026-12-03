import 'server-only';
import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { readMeetQaBearer } from '@tuturuuu/utils/meet-qa-operator-contract';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { verifyMeetQaCliOperator } from './qa-cli-verification';

const QA_OPERATOR_PERMISSION = 'manage_qa_test_users' as PermissionId;
const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

function isBrowserFetchRequest(headers: Headers) {
  return Boolean(
    headers.get('origin') ||
    headers.get('sec-fetch-site') ||
    headers.get('sec-fetch-mode') ||
    headers.get('sec-fetch-dest')
  );
}

function deny(status: 401 | 403 | 503, message: string, code?: string) {
  return {
    ok: false as const,
    response: Response.json(
      { error: message, ...(code ? { code } : {}) },
      { status, headers: NO_STORE }
    ),
  };
}

export type MeetQaOperatorAuthResult =
  | {
      ok: true;
      admin: TypedSupabaseClient;
      operator: { id: string; email: string };
    }
  | {
      ok: false;
      response: Response;
    };

/**
 * API-only QA operator gate for Meet QA guest session issuance and cleanup.
 *
 * - Refuses browser requests (Origin / Fetch Metadata) so browser pages never
 *   mint QA guest sessions.
 * - Requires an explicit Authorization: Bearer token (CLI app-session or
 *   Supabase JWT); never falls back to browser cookies.
 * - Verifies live Auth user state on every call: verified @tuturuuu.com staff,
 *   never a QA account, not banned, active MEMBER of ROOT_WORKSPACE_ID, and
 *   holds `manage_qa_test_users`.
 */
export async function requireMeetQaOperator(
  request: Request
): Promise<MeetQaOperatorAuthResult> {
  if (isBrowserFetchRequest(request.headers)) {
    return deny(
      403,
      'QA guest session issuance is API-only',
      'QA_BROWSER_REQUEST_FORBIDDEN'
    );
  }

  const bearer = readMeetQaBearer(request.headers);
  if (!bearer) return deny(401, 'Unauthorized');

  if (bearer.startsWith('ttr_app_')) {
    const verified = await verifyMeetQaCliOperator(bearer, request.signal);
    if (verified.kind === 'unavailable') {
      return deny(503, 'Unable to verify QA operator access');
    }
    if (
      verified.kind !== 'verified' ||
      !verified.identity.isStaff ||
      !verified.identity.qaOperator
    ) {
      return deny(401, 'Unauthorized');
    }
    const access = await resolveMeetQaOperatorIdentity(
      verified.identity.userId
    );
    if (!access.ok && access.response.status === 503) return access;
    if (!access.ok || access.operator.email !== verified.identity.email) {
      return deny(401, 'Unauthorized');
    }
    return access;
  }

  const bearerRequest = new Request(request.url, {
    headers: { authorization: `Bearer ${bearer}` },
  });
  const resolved = await resolveSupabaseSessionRequest(bearerRequest).catch(
    () => ({ user: null })
  );
  if (!resolved.user?.id) return deny(401, 'Unauthorized');
  return resolveMeetQaOperatorIdentity(resolved.user.id);
}

/** Read current Auth and root permission state for a verified subject. */
export async function resolveMeetQaOperatorIdentity(
  candidateUserId: string
): Promise<MeetQaOperatorAuthResult> {
  try {
    return await readMeetQaOperatorIdentity(candidateUserId);
  } catch {
    return deny(503, 'Unable to verify QA operator access');
  }
}

async function readMeetQaOperatorIdentity(
  candidateUserId: string
): Promise<MeetQaOperatorAuthResult> {
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin.auth.admin.getUserById(candidateUserId);
  if (error) return deny(503, 'Unable to verify QA operator access');
  const operator = data.user;
  if (
    !operator ||
    operator.id !== candidateUserId ||
    !operator.email ||
    !operator.email_confirmed_at ||
    !isExactTuturuuuDotComEmail(operator.email) ||
    !isVerifiedTuturuuuStaffSession(operator) ||
    isQaTestAccount(operator) ||
    (operator.banned_until && Date.parse(operator.banned_until) > Date.now())
  ) {
    return deny(403, 'Forbidden');
  }

  const permissions = await getPermissions({
    wsId: ROOT_WORKSPACE_ID,
    user: { id: operator.id, email: operator.email },
  });

  if (
    !permissions ||
    permissions.membershipType !== 'MEMBER' ||
    !permissions.containsPermission(QA_OPERATOR_PERMISSION)
  ) {
    return deny(403, 'Forbidden');
  }

  return {
    ok: true,
    admin,
    operator: { id: operator.id, email: operator.email.toLowerCase() },
  };
}
