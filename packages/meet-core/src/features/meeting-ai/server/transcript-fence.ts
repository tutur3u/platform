import 'server-only';
import {
  MEET_TRANSCRIPT_CONSENT_REQUIRED,
  type MeetTranscriptConsentView,
} from '@tuturuuu/realtime/meet';
import { getMeetCallAccess } from '../../call/lib/call-access';
import { callRoomService } from '../../call/server/room-service';
import { MeetAiError } from './access';
import { publishMeetRoomConsentRevision } from './room-consent-revision';

const status = (error: unknown) =>
  typeof error === 'object' && error !== null && 'status' in error
    ? Number(error.status)
    : 0;

const transcriptNotActive = () =>
  new MeetAiError(409, 'Transcription has ended', 'MEET_TRANSCRIPT_NOT_ACTIVE');

async function hostRoom(meetingId: string, actorId: string) {
  const room = await getMeetCallAccess(meetingId, 'Participant');
  if (room.user.id !== actorId) throw new MeetAiError(409, 'Account changed');
  return room;
}

/**
 * Throws unless the chunk's session is the room's running recording and
 * every admitted participant and every source of this chunk currently allows
 * the live transcript. Runs before any usage,
 * credit, row or provider work; any room failure refuses the chunk.
 */
export async function requireMeetTranscriptFence(input: {
  meetingId: string;
  actorId: string;
  sessionId: string;
  captureRevision: number;
  sourceAccountIds: string[];
}) {
  let view: MeetTranscriptConsentView;
  try {
    const room = await hostRoom(input.meetingId, input.actorId);
    view = await callRoomService<MeetTranscriptConsentView>(room, {
      action: 'transcript.consent.read',
      accounts: [...new Set(input.sourceAccountIds)],
      sessionId: input.sessionId,
      captureRevision: input.captureRevision,
    });
  } catch (error) {
    if (error instanceof MeetAiError) throw error;
    throw status(error) === 403
      ? new MeetAiError(
          409,
          MEET_TRANSCRIPT_CONSENT_REQUIRED,
          'MEET_TRANSCRIPT_CONSENT_REQUIRED'
        )
      : new MeetAiError(503, 'Meeting room is unavailable');
  }
  const revision = view.captureRevision ?? view.captureGrant?.revision;
  // Record the revision even when this read refuses, so a completion that
  // already sampled an older revision cannot store text afterwards.
  await publishMeetRoomConsentRevision({
    sessionId: input.sessionId,
    revision,
  });
  // The chunk must belong to the session the room shows as recording. While
  // the room still records the session but the host's connection lapsed, the
  // chunk is refused as a pause so capture resumes once the host reconnects.
  if (view.sessionActive !== true)
    throw view.sessionRecorded === true
      ? new MeetAiError(
          409,
          MEET_TRANSCRIPT_CONSENT_REQUIRED,
          'MEET_TRANSCRIPT_CONSENT_REQUIRED'
        )
      : transcriptNotActive();
  if (
    view.fence?.ready !== true ||
    view.sourcesAllowed !== true ||
    view.captureGrant?.revision !== input.captureRevision
  )
    throw new MeetAiError(
      409,
      MEET_TRANSCRIPT_CONSENT_REQUIRED,
      'MEET_TRANSCRIPT_CONSENT_REQUIRED'
    );
  return revision ?? input.captureRevision;
}

/** The most accounts one room read checks. */
const NOTES_SOURCES_PER_READ = 256;

export const consentRequired = () =>
  new MeetAiError(
    409,
    MEET_TRANSCRIPT_CONSENT_REQUIRED,
    'MEET_TRANSCRIPT_CONSENT_REQUIRED'
  );

/**
 * Throws unless at least one source is named, the room's Mira acceptance is
 * current and every account attributed in transcript-derived notes, present
 * or not, holds a current
 * transcript Allow and a current room Mira on under the current room notice.
 * After the meeting ends, the room answers the host from the consent snapshot
 * it took when it ended: only accounts on at that moment count, and a room
 * that ended without a snapshot refuses. Notes runs call it before any paid
 * work and again at every provider dispatch. A room that cannot answer for
 * the caller refuses the run; it is never treated as consent.
 */
export async function requireMeetNotesSources(input: {
  meetingId: string;
  actorId: string;
  sourceAccountIds: string[];
}) {
  const sources = [...new Set(input.sourceAccountIds)];
  // Speech sent to a model always has a checked source; none is a refusal.
  if (!sources.length) throw consentRequired();
  try {
    const room = await hostRoom(input.meetingId, input.actorId);
    let start = 0;
    do {
      const accounts = sources.slice(start, start + NOTES_SOURCES_PER_READ);
      const view = await callRoomService<{ sourcesAllowed?: unknown } | null>(
        room,
        { action: 'transcript.consent.read', accounts, notes: true }
      );
      if (view?.sourcesAllowed !== true) throw consentRequired();
      start += NOTES_SOURCES_PER_READ;
    } while (start < sources.length);
  } catch (error) {
    if (error instanceof MeetAiError) throw error;
    throw status(error) === 403
      ? consentRequired()
      : new MeetAiError(503, 'Meeting room is unavailable');
  }
}

/** The session the room shows as recording, read as the host. */
export async function readMeetRoomTranscriptSession(input: {
  meetingId: string;
  actorId: string;
}) {
  let view: Pick<MeetTranscriptConsentView, 'session'>;
  try {
    const room = await hostRoom(input.meetingId, input.actorId);
    view = await callRoomService<MeetTranscriptConsentView>(room, {
      action: 'transcript.consent.read',
    });
  } catch (error) {
    if (error instanceof MeetAiError) throw error;
    throw new MeetAiError(503, 'Meeting room is unavailable');
  }
  return view.session ?? null;
}

/**
 * Records the host's session in the room so every participant sees the
 * recording indicator. An unsuccessful close can be retried for the same
 * session without changing a newer room session.
 */
export async function recordMeetTranscriptSession(input: {
  meetingId: string;
  actorId: string;
  sessionId: string;
  active: boolean;
}) {
  try {
    const room = await hostRoom(input.meetingId, input.actorId);
    await callRoomService(room, {
      action: 'transcript.session',
      sessionId: input.sessionId,
      active: input.active,
    });
  } catch (error) {
    if (
      status(error) === 409 &&
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'MEET_TRANSCRIPT_CONSENT_REQUIRED'
    )
      throw new MeetAiError(409, MEET_TRANSCRIPT_CONSENT_REQUIRED, error.code);
    throw error instanceof MeetAiError
      ? error
      : new MeetAiError(
          status(error) === 403 ? 409 : 503,
          status(error) === 403
            ? 'Join the meeting before starting the transcript'
            : 'Meeting room is unavailable'
        );
  }
}
