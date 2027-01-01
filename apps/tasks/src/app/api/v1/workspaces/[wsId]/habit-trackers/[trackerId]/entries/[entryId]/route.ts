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
  readExpectedEntryVersion,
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
      await request.json().catch(() => null)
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
    const { expected_updated_at, expected_revision } =
      readExpectedEntryVersion(request);
    await deleteHabitTrackerEntry(
      sbAdmin,
      wsId,
      trackerId,
      entryId,
      user.id,
      expected_updated_at,
      expected_revision
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
