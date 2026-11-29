import { hasEducationEnabled } from '@tuturuuu/education-core/tulearn/service';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { listPendingLinksForParent } from '@/lib/parent-pending-links';

/**
 * Parent-only: the signed-in user's own pending parent links across
 * education-enabled workspaces. No workspace permission applies, because the
 * parent is usually not a workspace member before accepting.
 */
export async function GET() {
  const user = await getSatelliteAppSessionUser('learn');
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const sbAdmin = await createAdminClient();
    const links = await listPendingLinksForParent(sbAdmin, {
      isEducationEnabled: (wsId) => hasEducationEnabled(wsId, sbAdmin),
      parentUserId: user.id,
    });
    return NextResponse.json(
      { links },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Failed to list pending Tulearn parent links:', error);
    return NextResponse.json(
      { message: 'Failed to load parent links' },
      { status: 500 }
    );
  }
}
