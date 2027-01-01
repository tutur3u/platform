import { NextResponse } from 'next/server';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readQuery,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerStreakActionInputSchema } from '@/lib/habit-trackers/schemas';
import {
  applyHabitTrackerStreakAction,
  getTrackerOrThrow,
  listTrackerStreakActions,
} from '@/lib/habit-trackers/service';

interface RouteParams {
  wsId: string;
  trackerId: string;
}

/** The member's own saved days, which a second app needs to count a streak. */
export async function GET(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    await getTrackerOrThrow(sbAdmin, wsId, trackerId, { archived: true });
    const actions = await listTrackerStreakActions(sbAdmin, wsId, [trackerId]);

    return NextResponse.json({
      actions: actions.filter((action) => action.user_id === user.id),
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
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    const body = habitTrackerStreakActionInputSchema.parse(
      await request.json()
    );
    const action = await applyHabitTrackerStreakAction(
      sbAdmin,
      wsId,
      trackerId,
      user.id,
      body,
      readQuery(request).options.today
    );

    return NextResponse.json({ action }, { status: 201 });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
