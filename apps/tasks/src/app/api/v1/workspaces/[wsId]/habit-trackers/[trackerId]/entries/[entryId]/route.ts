import { NextResponse } from 'next/server';
import {
  deleteHabitTrackerEntry,
  updateHabitTrackerEntry,
} from '@/lib/habit-trackers/edits';
import {
  assertValidEntryId,
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
  readExpected,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerEntryUpdateSchema } from '@/lib/habit-trackers/schemas';

interface RouteParams {
  wsId: string;
  trackerId: string;
  entryId: string;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId, entryId } = await params;
    assertValidTrackerId(trackerId);
    assertValidEntryId(entryId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    const body = habitTrackerEntryUpdateSchema.parse(
      await request.json()
    ) as Parameters<typeof updateHabitTrackerEntry>[5];
    const entry = await updateHabitTrackerEntry(
      sbAdmin,
      wsId,
      trackerId,
      entryId,
      user.id,
      body
    );

    return NextResponse.json({ entry });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<RouteParams> }
) {
  try {
    const { wsId: rawWsId, trackerId, entryId } = await params;
    assertValidTrackerId(trackerId);
    assertValidEntryId(entryId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    await deleteHabitTrackerEntry(
      sbAdmin,
      wsId,
      trackerId,
      entryId,
      user.id,
      readExpected(request)
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
