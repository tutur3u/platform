import 'server-only';
import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';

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

  const authorization = request.headers.get('authorization')?.trim() ?? '';
  const bearer = /^Bearer\s+(\S+)$/iu.exec(authorization)?.[1];
  if (!bearer) {
    return deny(401, 'Unauthorized');
  }

  let candidateUserId: string | null = null;
  if (bearer.startsWith('ttr_app_')) {
    const cli = verifyCliAccessToken(bearer);
    if (!cli.ok) return deny(401, 'Unauthorized');
    candidateUserId = cli.claims.sub;
  } else {
    const bearerRequest = new Request(request.url, {
      headers: { authorization: `Bearer ${bearer}` },
    });
    const resolved = await resolveSupabaseSessionRequest(bearerRequest).catch(
      () => ({
        user: null,
      })
    );
    candidateUserId = resolved.user?.id ?? null;
  }

  if (!candidateUserId) {
    return deny(401, 'Unauthorized');
  }

  const admin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const { data, error } = await admin.auth.admin
    .getUserById(candidateUserId)
    .catch(() => ({ data: { user: null }, error: new Error('unavailable') }));
  if (error) {
    return deny(503, 'Unable to verify QA operator access');
  }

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

  let permissions: Awaited<ReturnType<typeof getPermissions>>;
  try {
    permissions = await getPermissions({
      wsId: ROOT_WORKSPACE_ID,
      user: { id: operator.id, email: operator.email },
    });
  } catch {
    return deny(503, 'Unable to verify QA operator access');
  }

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
