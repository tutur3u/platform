import { NextResponse } from 'next/server';
import { assertMayBePrivate } from '@/lib/habit-trackers/access';
import {
  archiveHabitTracker,
  updateHabitTracker,
} from '@/lib/habit-trackers/edits';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readExpected,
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
      rawWsId,
      trackerId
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
    const { sbAdmin, wsId, access } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    const body = habitTrackerUpdateSchema.parse(await request.json());
    assertMayBePrivate(body, access);
    const tracker = await updateHabitTracker(
      sbAdmin,
      wsId,
      trackerId,
      body,
      readQuery(request).options.today
    );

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
      rawWsId,
      trackerId
    );
    await archiveHabitTracker(sbAdmin, wsId, trackerId, {
      today: readQuery(request).options.today,
      expected: readExpected(request),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
