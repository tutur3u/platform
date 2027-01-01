import { NextResponse } from 'next/server';
import { settleHabitTrackerEntry } from '@/lib/habit-trackers/entry-receipts';
import {
  assertValidTrackerId,
  createHabitTrackerRouteContext,
  habitTrackerErrorResponse,
} from '@/lib/habit-trackers/route-utils';
import { habitTrackerEntrySettleSchema } from '@/lib/habit-trackers/schemas';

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
    const { idempotency_key } = habitTrackerEntrySettleSchema.parse(
      await request.json().catch(() => null)
    );
    const state = await settleHabitTrackerEntry(
      sbAdmin,
      wsId,
      trackerId,
      user.id,
      idempotency_key
    );
    return NextResponse.json({
      ...state,
      is_own_version: false,
      revision: null,
    });
  } catch (error) {
    return habitTrackerErrorResponse(error);
  }
}
