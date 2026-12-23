import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getUserGroupRoutePermissions } from '@tuturuuu/users-core/lib/user-groups/route-auth';
import { resolveUserGroupRouteWorkspaceId } from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { restoreCancelledDays } from '@tuturuuu/users-core/lib/user-groups/session-cancelled-days';
import { restoreUserGroupSession } from '@tuturuuu/users-core/lib/user-groups/session-schedule';
import { NextResponse } from 'next/server';
import { z } from 'zod';

// Without a body, only the session itself is restored.
const RestoreSchema = z
  .object({
    days: z
      .array(
        z.object({
          id: z.string().uuid(),
          updatedAt: z.string().datetime({ offset: true }),
        })
      )
      .min(1)
      .max(1000),
  })
  .nullable();

interface Params {
  params: Promise<{ sessionId: string; wsId: string }>;
}

export async function POST(req: Request, { params }: Params) {
  const { sessionId, wsId } = await params;
  const normalizedWsId = await resolveUserGroupRouteWorkspaceId(wsId, req);
  const permissions = await getUserGroupRoutePermissions(wsId, req);
  if (!permissions) {
    return NextResponse.json({ message: 'Not found' }, { status: 404 });
  }
  if (permissions.withoutPermission('update_user_groups')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to update user group sessions' },
      { status: 403 }
    );
  }

  const text = await req.text();
  let body: unknown = null;
  try {
    if (text) body = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { message: 'Invalid request body' },
      { status: 400 }
    );
  }
  const parsed = RestoreSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request body', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  try {
    const supabase = await createAdminClient({ noCookie: true });
    const target = { sessionId, supabase, wsId: normalizedWsId };
    const data = parsed.data
      ? await restoreCancelledDays({ ...target, days: parsed.data.days })
      : await restoreUserGroupSession(target);
    if (!data) {
      return NextResponse.json(
        { message: 'User group session not found' },
        { status: 404 }
      );
    }
    return NextResponse.json({ data, message: 'success' });
  } catch (error) {
    console.error('Failed to restore user group session', { error });
    return NextResponse.json(
      { message: 'Failed to restore user group session' },
      { status: 500 }
    );
  }
}
