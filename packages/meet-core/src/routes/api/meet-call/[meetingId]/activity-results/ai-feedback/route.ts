import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { requireMeetAiDataConsent } from '../../../../../../features/call/server/ai-data-consent';
import { draftMeetActivityResultFeedback } from '../../../../../../features/call/server/activity-results-ai';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { allowMeetActorAction } from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';
import { z } from 'zod';

const bodySchema = z.strictObject({
  resultId: z.uuid(),
  locale: z.enum(['en', 'vi']).default('en'),
});

/** Drafts AI feedback for one written answer, on a manager's request only. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(
    request,
    meetingId,
    async (access) => {
      if (
        !allowMeetActorAction(
          'activity-results-ai',
          access.user.id,
          `${access.meeting.ws_id}:${access.meeting.id}`
        )
      )
        throw new MeetCallAccessError(429, 'Too many requests');
      const requestId = z
        .uuid()
        .safeParse(request.headers.get('Idempotency-Key'));
      if (!requestId.success)
        throw new MeetCallAccessError(400, 'Idempotency-Key is required');
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new MeetCallAccessError(400, 'Invalid JSON body');
      }
      const parsed = bodySchema.safeParse(body);
      if (!parsed.success)
        throw new MeetCallAccessError(400, 'Invalid AI feedback request');
      // The draft sends one learner answer to the AI provider.
      await requireMeetAiDataConsent(request, access.user.id);
      return draftMeetActivityResultFeedback(
        access,
        parsed.data,
        requestId.data
      );
    },
    { aiRefusals: true }
  );
}
