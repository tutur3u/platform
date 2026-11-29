import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import { NextResponse } from 'next/server';
import { readParentPendingLinks } from '@/lib/parent-pending-links';

const headers = { 'Cache-Control': 'private, no-store' };

/**
 * Parent-only: the signed-in user's own pending parent links across
 * education-enabled workspaces. No workspace permission applies, because the
 * parent is usually not a workspace member before accepting.
 */
export async function GET() {
  try {
    const user = await getSatelliteAppSessionUser('learn');
    if (!user) {
      return NextResponse.json(
        { message: 'Unauthorized' },
        { headers, status: 401 }
      );
    }

    const links = await readParentPendingLinks(user.id);
    return NextResponse.json({ links }, { headers });
  } catch (error) {
    console.error(
      'Failed to list pending Tulearn parent links:',
      safeErrorFields(error)
    );
    return NextResponse.json(
      { message: 'Failed to load parent links' },
      { headers, status: 500 }
    );
  }
}
