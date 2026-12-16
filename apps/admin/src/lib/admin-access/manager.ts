import 'server-only';

import type { PermissionId } from '@tuturuuu/types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { recordGranteeWriteRefusal } from './gate';

/**
 * Who may grant and revoke Admin access: root workspace members with the
 * `admin` permission. Grantees never qualify, whatever their sections.
 */
export function authorizeAdminAccessManager(request?: Request) {
  return authorizeInfrastructureAdminRequest(
    'admin' as PermissionId,
    true,
    request
  );
}

/** `authorizeAdminAccessManager` for grant and revoke, auditing a grantee's refusal. */
export async function authorizeAdminAccessChange(request: Request) {
  const access = await authorizeAdminAccessManager(request);
  if (!access.ok && access.response.status === 403) {
    await recordGranteeWriteRefusal({
      path: new URL(request.url).pathname,
      request,
      section: null,
    });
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
