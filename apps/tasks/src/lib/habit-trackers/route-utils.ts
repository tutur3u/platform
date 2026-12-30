import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { isHabitsEnabled } from '@/lib/habits/access';
import { ZodError } from 'zod';
import { HabitTrackerError } from './errors';
import { habitTrackerListQuerySchema } from './schemas';
import {
  type HabitTrackerReadOptions,
  verifyWorkspaceMembership,
} from './service';

export function assertValidTrackerId(trackerId: string) {
  if (!validate(trackerId)) {
    throw new HabitTrackerError('Invalid habit tracker ID');
  }
}

export function assertValidEntryId(entryId: string) {
  if (!validate(entryId)) {
    throw new HabitTrackerError('Invalid habit tracker entry ID');
  }
}

/** What a request for habits asks to see. */
export function readQuery(request: Request) {
  const query = habitTrackerListQuerySchema.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  const options: HabitTrackerReadOptions = {
    archived: query.archived === 'include',
    private: query.private === 'include',
    today: query.today,
  };
  return { scope: query.scope ?? 'self', userId: query.userId, options };
}

export async function createHabitTrackerRouteContext(
  request: Request,
  wsId: string
) {
  const supabase = await createClient(request);
  const sbAdmin = await createAdminClient();
  const { user, authError } = await resolveAuthenticatedSessionUser(
    request,
    supabase
  );

  if (authError || !user) {
    throw new HabitTrackerError('Please sign in to use habit trackers', 401);
  }

  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  await verifyWorkspaceMembership(supabase, normalizedWsId, user.id);

  if (!(await isHabitsEnabled(normalizedWsId))) {
    throw new HabitTrackerError('Not found', 404);
  }

  return { supabase, sbAdmin, user, wsId: normalizedWsId };
}

export function habitTrackerErrorResponse(error: unknown) {
  if (error instanceof HabitTrackerError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status }
    );
  }

  // An app that saves later must know that trying again cannot help.
  if (error instanceof ZodError) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  console.error('[habit-tracker]', error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}
