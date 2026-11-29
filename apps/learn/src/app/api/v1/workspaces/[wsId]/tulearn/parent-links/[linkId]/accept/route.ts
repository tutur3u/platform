import { hasEducationEnabled } from '@tuturuuu/education-core/tulearn/service';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { acceptPendingParentLink } from '@/lib/parent-links';

type Params = {
  linkId: string;
  wsId: string;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function privateJson(body: unknown, { status = 200 } = {}) {
  return NextResponse.json(body, {
    headers: { 'Cache-Control': 'private, no-store' },
    status,
  });
}

/**
 * Parent-only acceptance. The caller must be the link's own parent; workspace
 * staff cannot accept on a parent's behalf, so no workspace permission applies.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<Params> | Params }
) {
  const user = await getSatelliteAppSessionUser('learn');
  if (!user) {
    return privateJson({ message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { linkId, wsId } = await Promise.resolve(params);
    if (!UUID_PATTERN.test(linkId)) {
      return privateJson({ message: 'Parent link not found' }, { status: 404 });
    }

    const sbAdmin = await createAdminClient();
    const normalizedWsId = await normalizeWorkspaceId(wsId, sbAdmin);
    if (!(await hasEducationEnabled(normalizedWsId, sbAdmin))) {
      return privateJson(
        { message: 'Tulearn is not enabled for this workspace' },
        { status: 404 }
      );
    }

    const result = await acceptPendingParentLink(sbAdmin, {
      linkId,
      parentUserId: user.id,
      wsId: normalizedWsId,
    });

    if (result.ok) return privateJson({ link: result.link });
    if (result.reason === 'not_found') {
      return privateJson({ message: 'Parent link not found' }, { status: 404 });
    }
    return privateJson(
      {
        message:
          result.reason === 'student_unbound'
            ? 'The learner is no longer linked; ask the school to resend the link'
            : 'Parent link is not awaiting acceptance',
      },
      { status: 409 }
    );
  } catch (error) {
    console.error('Failed to accept Tulearn parent link:', error);
    return privateJson(
      { message: 'Failed to accept parent link' },
      { status: 500 }
    );
  }
}
