import type { SignedInMeetCallAccess } from '@tuturuuu/meet-core/features/call/server/room-service';
import { MeetCallAccessError } from '../../../../../../features/call/lib/call-access';
import { requireMeetAiDataConsent } from '../../../../../../features/call/server/ai-data-consent';
import { analyzeMeetAssessment } from '../../../../../../features/call/server/live-activities/mira-assessment-analysis';
import { roomRoute } from '../../../../../../features/call/server/room-service';

type Params = { params: Promise<{ meetingId: string }> };

/** The request names only a locale; the room supplies everything Mira reads. */
const MAX_BODY_BYTES = 256;

async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES)
    throw new MeetCallAccessError(413, 'Analysis request is too large');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES)
    throw new MeetCallAccessError(413, 'Analysis request is too large');
  try {
    return JSON.parse(text);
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
