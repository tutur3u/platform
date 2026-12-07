import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  roomRoute,
  type SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { observationSchema } from '@tuturuuu/meet-core/parley/contracts';
import {
  createFacilitatorNote,
  getFacilitatorNotes,
} from '@tuturuuu/meet-core/parley/repository';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { readScenarioFacilitatorOwnership } from '@tuturuuu/meet-core/scenario/session';
import { MEET_LIVE_PARLEY_ENABLED } from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';
import { z } from 'zod';

const noteKindSchema = z.enum(['observation', 'decision', 'debrief']);
const createNoteBodySchema = observationSchema.strict();

async function requireScenarioNotesFacilitator(access: SignedInMeetCallAccess) {
  if (!MEET_LIVE_PARLEY_ENABLED && !access.scenarioRoom)
    throw new MeetCallAccessError(404, 'Facilitator notes are unavailable');
  if (!access.isHost)
    throw new MeetCallAccessError(
      403,
      'Only the scenario facilitator can access notes'
    );
  const allowed = await hasParleyAccess(access.user.id).catch(() => {
    throw new MeetCallAccessError(503, 'Scenario access unavailable');
  });
  if (!allowed)
    throw new MeetCallAccessError(
      403,
      'Scenario access required',
      'MEET_PARLEY_ACCESS_REQUIRED'
    );
  const ownership = await readScenarioFacilitatorOwnership(
    access.meeting.id,
    access.user.id
  ).catch(() => {
    throw new MeetCallAccessError(503, 'Scenario access unavailable');
  });
  if (!ownership.exists)
    throw new MeetCallAccessError(404, 'Scenario session not found');
  if (!ownership.isFacilitator)
    throw new MeetCallAccessError(
      403,
      'Only the scenario facilitator can access notes'
    );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    await requireScenarioNotesFacilitator(access);
    const url = new URL(request.url);
    const rawPage = url.searchParams.get('page');
    const page = rawPage === null ? 0 : Number(rawPage);
    if (!Number.isInteger(page) || page < 0 || page > 1000)
      throw new MeetCallAccessError(400, 'Invalid page parameter');
    const rawKind = url.searchParams.get('kind');
    let kind: z.infer<typeof noteKindSchema> | undefined;
    if (rawKind !== null && rawKind !== '') {
      const parsedKind = noteKindSchema.safeParse(rawKind);
      if (!parsedKind.success)
        throw new MeetCallAccessError(400, 'Invalid note kind');
      kind = parsedKind.data;
    }
    const result = await getFacilitatorNotes(
      access.meeting.id,
      access.user.id,
      page,
      kind
    ).catch(() => {
      throw new MeetCallAccessError(503, 'Facilitator notes unavailable');
    });
    if (!result)
      throw new MeetCallAccessError(404, 'Scenario session not found');
    return result;
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    await requireScenarioNotesFacilitator(access);
    const parsed = createNoteBodySchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) throw new MeetCallAccessError(400, 'Invalid note');
    const note = await createFacilitatorNote({
      meetingId: access.meeting.id,
      authorId: access.user.id,
      kind: parsed.data.kind,
      content: parsed.data.content,
    }).catch(() => {
      throw new MeetCallAccessError(503, 'Facilitator notes unavailable');
    });
    return Response.json({ note }, { status: 201 });
  });
}
