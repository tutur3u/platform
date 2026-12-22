import 'server-only';

import type { PermissionId } from '@tuturuuu/types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { carriesClientCredential, recordGranteeWriteRefusal } from './gate';
import { crossOriginWriteResponse, isSameOriginWrite } from './same-origin';

/**
 * Who may grant and revoke Admin access: root workspace members with the
 * `admin` permission, signed in through the Admin session. Grantees never
 * qualify, whatever their sections. Route handlers pass their request: an
 * `Authorization` header other than a signed Admin app session is refused,
 * because a bearer makes the legacy-host proxy skip the session refresh and
 * its assurance checks.
 */
export async function authorizeAdminAccessManager(request?: Request) {
  if (request && carriesClientCredential(request)) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }
  return authorizeInfrastructureAdminRequest('admin' as PermissionId, true);
}

/**
 * `authorizeAdminAccessManager` for grant and revoke, auditing a grantee's
 * refusal. The request must come from Admin's own pages.
 */
export async function authorizeAdminAccessChange(request: Request) {
  const access = await authorizeAdminAccessManager(request);
  if (!access.ok && access.response.status === 403) {
    await recordGranteeWriteRefusal({
      path: new URL(request.url).pathname,
      request,
      section: null,
    });
  }
  if (access.ok && !isSameOriginWrite(request)) {
    return { ok: false as const, response: crossOriginWriteResponse() };
  }
  return access;
}

/** Emails for the account ids shown in grant and audit lists. */
export async function lookupAccountEmails(ids: readonly (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const emails = new Map<string, string>();
  if (unique.length === 0) return emails;
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .from('user_private_details')
    .select('user_id, email')
    .in('user_id', unique.slice(0, 500));
  if (error) {
    console.error('Admin access account lookup failed', error);
    return emails;
  }
  for (const row of data ?? []) {
    if (row.email) emails.set(row.user_id, row.email);
  }
  return emails;
}
