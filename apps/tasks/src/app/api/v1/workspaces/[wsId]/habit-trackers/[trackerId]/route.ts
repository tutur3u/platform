import { NextResponse } from 'next/server';
import {
  archiveHabitTracker,
  updateHabitTracker,
} from '@/lib/habit-trackers/edits';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readQuery,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerUpdateSchema } from '@/lib/habit-trackers/schemas';
import { getHabitTrackerDetail } from '@/lib/habit-trackers/service';

interface RouteParams {
  wsId: string;
  trackerId: string;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId
    );
    const { scope, userId, options } = readQuery(request);
    const detail = await getHabitTrackerDetail(
      sbAdmin,
      wsId,
      trackerId,
      user.id,
      scope,
      userId,
      options
    );

    return NextResponse.json(detail);
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId
    );
    const body = habitTrackerUpdateSchema.parse(await request.json());
    const tracker = await updateHabitTracker(sbAdmin, wsId, trackerId, body);

    return NextResponse.json({ tracker });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId
    );
    await archiveHabitTracker(sbAdmin, wsId, trackerId);

    return NextResponse.json({ success: true });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
