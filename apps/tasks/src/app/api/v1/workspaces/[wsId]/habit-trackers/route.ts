import { NextResponse } from 'next/server';
import { assertMayBePrivate } from '@/lib/habit-trackers/access';
import {
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readQuery,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerInputSchema } from '@/lib/habit-trackers/schemas';
import { listHabitTrackerCards } from '@/lib/habit-trackers/service';
import { createHabitTracker } from '@/lib/habit-trackers/writes';

interface RouteParams {
  wsId: string;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId } = await params;
    const { user, sbAdmin, wsId, access } =
      await createHabitTrackerRouteContext(request, rawWsId);
    const { scope, userId, options } = readQuery(request);
    const response = await listHabitTrackerCards(
      sbAdmin,
      wsId,
      user.id,
      scope,
      userId,
      options
    );

    return NextResponse.json({
      ...response,
      // A habit is private in the workspace of one person, never in a team.
      supports_private: response.supports_private && access.isPersonal,
    });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId } = await params;
    const { user, sbAdmin, wsId, access } =
      await createHabitTrackerRouteContext(request, rawWsId);
    const body = habitTrackerInputSchema.parse(await request.json());
    assertMayBePrivate(body, access);
    const { tracker, created } = await createHabitTracker(
      sbAdmin,
      wsId,
      user.id,
      body
    );

    return NextResponse.json(
      { tracker, created },
      { status: created ? 201 : 200 }
    );
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
