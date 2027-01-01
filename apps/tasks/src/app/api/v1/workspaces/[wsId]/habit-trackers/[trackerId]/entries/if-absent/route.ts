import { NextResponse } from 'next/server';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerEntryIfAbsentSchema } from '@/lib/habit-trackers/schemas';
import { createHabitTrackerEntry } from '@/lib/habit-trackers/writes';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ wsId: string; trackerId: string }> }
) {
  try {
    const { wsId: rawWsId, trackerId } = await params;
    assertValidTrackerId(trackerId);
    const { user, sbAdmin, wsId } = await createHabitTrackerRouteContext(
      request,
      rawWsId,
      trackerId
    );
    const input = habitTrackerEntryIfAbsentSchema.parse(
      await request.json().catch(() => null)
    );
    const result = await createHabitTrackerEntry(
      sbAdmin,
      wsId,
      trackerId,
      user.id,
      input,
      'if-absent'
    );
    return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
