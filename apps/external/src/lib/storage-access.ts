import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';

const EXTERNAL_APP = 'external';

type StorageAccess = { ok: true } | { ok: false; status: 401 | 403 };

/**
 * The storage demo acts through a workspace SDK key (`TUTURUUU_API_KEY`), so
 * every caller must be a signed-in, verified staff member of the root
 * workspace, checked before the SDK client is touched. Fails closed.
 */
async function getStorageAccess(): Promise<StorageAccess> {
  const user = await getSatelliteAppSessionUser(EXTERNAL_APP);
  if (!user?.id) return { ok: false, status: 401 };

  const admin = await createAdminClient({ noCookie: true });
  const authUser = await getVerifiedAuthUser(admin, user.id);
  if (!isVerifiedTuturuuuStaffSession(authUser))
    return { ok: false, status: 403 };

  const membership = await verifyWorkspaceMembershipType({
    requiredType: 'ANY',
    supabase: admin,
    userId: user.id,
    wsId: ROOT_WORKSPACE_ID,
  });
  return membership.ok ? { ok: true } : { ok: false, status: 403 };
}

/** Runs a storage route handler only for staff; others get 401 or 403. */
export function withStorageAccess<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>
) {
  return async (...args: Args): Promise<Response> => {
    let access: StorageAccess;
    try {
      access = await getStorageAccess();
    } catch (error) {
      console.error('Storage access check failed:', error);
      access = { ok: false, status: 403 };
    }
    if (!access.ok)
      return NextResponse.json(
        {
          error:
            access.status === 401
              ? 'Sign in required'
              : 'Staff access required',
        },
        {
          status: access.status,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    return handler(...args);
  };
}

/** Headers that keep a stored file from rendering on a Tuturuuu origin. */
export function attachmentHeaders(path: string, contentType: string) {
  const name = path.split('/').pop() || 'download';
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return {
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
  };
}
