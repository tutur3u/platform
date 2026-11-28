/**
 * Server-side gate for EduFest 2026 staff-only content (the readiness
 * board). A viewer qualifies only with a verified, exact @tuturuuu.com staff
 * session (QA test accounts never do) that is also a member of the root
 * workspace, viewed from the root workspace. Anything else, including a
 * failed lookup, is denied, and callers render notFound().
 */
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';

export type EdufestStaffAccess =
  | { ok: true; userId: string }
  | {
      ok: false;
      reason: 'not_root' | 'signed_out' | 'not_staff' | 'not_member';
    };

export async function resolveEdufestStaffAccess(
  wsId: string
): Promise<EdufestStaffAccess> {
  if (resolveWorkspaceId(wsId) !== ROOT_WORKSPACE_ID)
    return { ok: false, reason: 'not_root' };

  const supabase = await createClient();
  const { user } = await resolveAuthenticatedSessionUser(supabase);
  if (!user) return { ok: false, reason: 'signed_out' };
  if (!isVerifiedTuturuuuStaffSession(user))
    return { ok: false, reason: 'not_staff' };

  const membership = await verifyWorkspaceMembershipType({
    wsId: ROOT_WORKSPACE_ID,
    userId: user.id,
    supabase,
  });
  if (!membership.ok) return { ok: false, reason: 'not_member' };

  return { ok: true, userId: user.id };
}
