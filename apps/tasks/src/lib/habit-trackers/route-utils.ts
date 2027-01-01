import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { validate } from 'uuid';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { ZodError } from 'zod';
import { maySee, readHabitTrackerAccess } from './access';
import { HabitTrackerError } from './errors';
import {
  habitTrackerExpectedQuerySchema,
  habitTrackerEntryExpectedQuerySchema,
  habitTrackerListQuerySchema,
} from './schemas';
import {
  getTrackerOrThrow,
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

/** The `updated_at` a delete, an archive or a restore goes by, if it says so. */
export const readExpected = (request: Request) =>
  habitTrackerExpectedQuerySchema.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  ).expected_updated_at;

export const readExpectedEntryVersion = (request: Request) =>
  habitTrackerEntryExpectedQuerySchema.parse(
    Object.fromEntries(new URL(request.url).searchParams)
  );

/** Who asks, and where. With a habit: only if this person may see it. */
export async function createHabitTrackerRouteContext(
  request: Request,
  wsId: string,
  trackerId?: string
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

  const access = await readHabitTrackerAccess(sbAdmin, normalizedWsId);

  if (trackerId) {
    const tracker = await getTrackerOrThrow(
      sbAdmin,
      normalizedWsId,
      trackerId,
      { archived: true }
    );
    // Nobody learns that somebody else has a private one.
    if (!maySee(tracker, user.id))
      throw new HabitTrackerError('Habit tracker not found', 404);
  }

  return { supabase, sbAdmin, user, wsId: normalizedWsId, access };
}

export function habitTrackerErrorResponse(error: unknown) {
  if (error instanceof HabitTrackerError) {
    return NextResponse.json(
      { error: error.message, ...(error.code ? { code: error.code } : {}) },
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
