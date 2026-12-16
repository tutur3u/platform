import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  guestPollRoomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  MEET_TRANSCRIPT_NOTICE_VERSION,
  type MeetTranscriptConsentView,
} from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import {
  consentViewExtras,
  selfModeConsentChoice,
} from '../../../../../features/meeting-ai/server/self-v1-controls';
import { withoutPending } from '../../../../../features/meeting-ai/server/self-v1-view';
import {
  beginMeetRoomWithdrawal,
  recordMeetRoomConsentRevision,
  settleMeetRoomWithdrawal,
} from '../../../../../features/meeting-ai/server/room-consent-revision';
import { readMeetTranscriptionAvailability } from '../../../../../features/meeting-ai/server/transcription-availability';

const choice = z
  .object({
    choice: z.enum(['allow', 'decline']),
    version: z.literal(MEET_TRANSCRIPT_NOTICE_VERSION),
    sessionId: z.uuid().nullable().optional(),
  })
  .strict();

/**
 * Live transcript notice for every admitted participant, anonymous guests
 * included. Each account records its own choice; the room never accepts one
 * on behalf of someone else. Only aggregate counts are returned.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return guestPollRoomRoute(request, meetingId, async (access) => {
    const availability = await readMeetTranscriptionAvailability(
      access.meeting.ws_id
    );
    if (!availability.available) return availability;
    let consent = withoutPending(
      await callRoomService<MeetTranscriptConsentView>(access, {
        action: 'transcript.consent.read',
      })
    );
    // The session row closes before the room notification. A delayed or
    // failed notification must never let this read show the session live.
    if (consent.active && consent.session) {
      const db = await createAdminClient({ noCookie: true });
      const { data, error } = await db
        .from('meet_ai_sessions')
        .select('ended_at')
        .eq('meeting_id', meetingId)
        .eq('id', consent.session.sessionId)
        .maybeSingle();
      if (error)
        throw new MeetCallAccessError(503, 'Transcript session unavailable');
      if (!data || data.ended_at) {
        if (data?.ended_at && access.isHost)
          await callRoomService(access, {
            action: 'transcript.session',
            sessionId: consent.session.sessionId,
            active: false,
            ...(consent.session.protocol === 'self_v1'
              ? {
                  protocol: 'self_v1',
                  generation: consent.session.generation,
                  hard: true,
                }
              : {}),
          }).catch(() => undefined);
        consent = {
          ...consent,
          active: false,
          activeSince: null,
          stoppedSessionId: consent.session.sessionId,
          choice: null,
          fence: { ...consent.fence, ready: false },
          session: null,
          captureGrant: undefined,
        };
      }
    }
    return {
      available: true,
      ...consent,
      ...(await consentViewExtras(access, consent)),
    };
  });
}

/** The room capture revision in a choice response, or undefined. */
async function responseCaptureRevision(response: Response) {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return body &&
    typeof body === 'object' &&
    'captureRevision' in body &&
    typeof body.captureRevision === 'number'
    ? body.captureRevision
    : undefined;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const { meetingId } = await params;
  return guestPollRoomRoute(request, meetingId, async (access) => {
    const input = choice.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new MeetCallAccessError(400, 'Invalid choice');
    // A Decline closes legacy chunk completion before the room changes and
    // records the revision after it, so transcript text cannot be stored once
    // the withdrawal is acknowledged. Neither step blocks the Decline. A
    // per-speaker Decline is fenced too: a legacy session may still be open.
    const declining = input.data.choice === 'decline';
    const fence = declining ? await beginMeetRoomWithdrawal(meetingId) : null;
    const self = await selfModeConsentChoice(
      request,
      access,
      input.data.choice
    );
    if (self) {
      if (declining)
        await settleMeetRoomWithdrawal({
          meetingId,
          fence,
          revision: await responseCaptureRevision(self),
        });
      return self;
    }
    // Decline always records, so anyone can pause the transcript at any time.
    if (input.data.choice === 'allow') {
      const availability = await readMeetTranscriptionAvailability(
        access.meeting.ws_id
      );
      if (!availability.available)
        throw new MeetCallAccessError(403, 'Live transcript is unavailable');
    }
    const consent = withoutPending(
      await callRoomService<MeetTranscriptConsentView>(access, {
        action: 'transcript.consent.choice',
        ...input.data,
      })
    );
    if (declining)
      await settleMeetRoomWithdrawal({
        meetingId,
        fence,
        revision: consent.captureRevision,
      });
    else
      await recordMeetRoomConsentRevision({
        meetingId,
        revision: consent.captureRevision,
      });
    return {
      available: true,
      ...consent,
      ...(await consentViewExtras(access, consent)),
    };
  });
}
