import type { SignedInMeetCallAccess } from '@tuturuuu/meet-core/features/call/server/room-service';
import { readBoundedBody } from '@tuturuuu/utils/bounded-body';
import { MeetCallAccessError } from '../../../../../../features/call/lib/call-access';
import { requireMeetAiDataConsent } from '../../../../../../features/call/server/ai-data-consent';
import { analyzeMeetAssessment } from '../../../../../../features/call/server/live-activities/mira-assessment-analysis';
import { roomRoute } from '../../../../../../features/call/server/room-service';

type Params = { params: Promise<{ meetingId: string }> };

/** The request names only a locale; the room supplies everything Mira reads. */
const MAX_BODY_BYTES = 256;

async function readBody(request: Request): Promise<unknown> {
  const read = await readBoundedBody(request, MAX_BODY_BYTES);
  if (read.kind === 'too-large')
    throw new MeetCallAccessError(413, 'Analysis request is too large');
  if (read.kind === 'invalid')
    throw new MeetCallAccessError(400, 'Invalid analysis request');
  try {
    return JSON.parse(read.text);
  } catch {
    throw new MeetCallAccessError(400, 'Invalid analysis request');
  }
}

export async function POST(request: Request, { params }: Params) {
  const { meetingId } = await params;
  const run = async (access: SignedInMeetCallAccess) => {
    const body = await readBody(request);
    await requireMeetAiDataConsent(request, access.user.id);
    return analyzeMeetAssessment(access, body);
  };
  return roomRoute(request, meetingId, run, { aiRefusals: true });
}
