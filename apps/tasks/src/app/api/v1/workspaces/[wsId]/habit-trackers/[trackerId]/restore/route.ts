import { NextResponse } from 'next/server';
import { restoreHabitTracker } from '@/lib/habit-trackers/edits';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readExpected,
  readQuery,
} from '@/lib/habit-trackers/route-utils';

interface RouteParams {
  wsId: string;
  trackerId: string;
}

export async function POST(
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
    const tracker = await restoreHabitTracker(
      sbAdmin,
      wsId,
      trackerId,
      readQuery(request).options.today,
      readExpected(request)
    );

    return NextResponse.json({ tracker });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
