import {
  readTranscriptChunk,
  resolveTranscriptActionOwners,
} from '@tuturuuu/ai/meetings/transcript';
import 'server-only';
import { meetNotesSchema } from '@tuturuuu/ai/meetings/gemini';
import { MEET_AI_MODEL } from '@tuturuuu/ai/meetings/usage';
import type { MeetAiState } from '@tuturuuu/internal-api';
import { MEETING_APP } from '../../../runtime';
import { MeetAiError, type MeetAiParams, meetAiAccess } from './access';
import { meetingProviderTransport } from './provider-transport';
import { readSelfReview } from './self-v1-review';
import { readTranscriptRoster } from './transcript-roster';
import { readMeetTranscriptionAvailability } from './transcription-availability';

type TranscriptOrder = {
  sessionId: string;
  start_seconds: number;
  sequence: number;
};

/**
 * A refused start ends its session at its creation time; rows closed by the
 * server clock instead land within this long of it.
 */
const REFUSED_START_MS = 2_000;

/**
 * A session the room refused to record: closed as it was created, with no
 * audio and no notes run. It has nothing to finish, so the view leaves it
 * out; listed, it reads as notes still being written and hides Start.
 */
const neverStarted = (
  session: {
    id: string;
    created_at: string;
    ended_at: string | null;
    notes_status: string;
  },
  heard: ReadonlySet<string>
) =>
  !!session.ended_at &&
  session.notes_status === 'pending' &&
  Date.parse(session.ended_at) - Date.parse(session.created_at) <
    REFUSED_START_MS &&
  !heard.has(session.id);

/** The shared Notes view. Per-speaker content comes only from reader-scoped RPCs. */
export async function readMeetAi(request: Request, params: MeetAiParams) {
  const { db, meetingId, wsId, user, canManage } = await meetAiAccess(
    request,
    params
  );
  const { data: rows, error } = await db
    .from('meet_ai_sessions')
    .select('*')
    .eq('meeting_id', meetingId)
    .order('created_at')
    .order('id')
    .range(0, 999);
  if (error) throw new MeetAiError(503, 'Meeting AI storage is not ready');
  // Room capture reads only its own sessions; self_v1 has its own contracts.
  const sessions = rows.filter(
    (session) => (session.protocol ?? 'legacy') === 'legacy'
  );
  const ids = sessions.map((session) => session.id);
  const chunks = [];
  if (ids.length) {
    for (let offset = 0; ; offset += 1000) {
      const page = await db
        .from('meet_ai_chunks')
        .select('*')
        .in('session_id', ids)
        .order('created_at')
        .order('id')
        .range(offset, offset + 999);
      if (page.error) throw new MeetAiError(500, 'Transcript lookup failed');
      chunks.push(...page.data);
      if (page.data.length < 1000) break;
      if (offset >= 19_000)
        throw new MeetAiError(413, 'Meeting transcript exceeds display limit');
    }
  }
  /** Sessions that saved any audio. */
  const heard = new Set(chunks.map((chunk) => chunk.session_id));
  const [roster, self] = await Promise.all([
    readTranscriptRoster(db, chunks),
    readSelfReview(
      db,
      rows.filter((session) => session.protocol === 'self_v1'),
      user.id,
      canManage
    ),
  ]);
  let estimatedCostUsd = chunks.reduce(
      (sum, chunk) => sum + (chunk.prior_cost_usd ?? 0),
      0
    ),
    unpricedRequests = 0,
    inputTokens = 0,
    outputTokens = 0;
  for (const row of [
    ...chunks.map((chunk) => ({
      cost: chunk.cost_usd,
      usage: chunk.usage,
      done:
        chunk.status !== 'processing' ||
        Date.now() - Date.parse(chunk.attempt_started_at ?? chunk.created_at) >
          90_000,
    })),
    ...sessions.map((session) => ({
      cost: session.notes_cost_usd,
      usage: session.notes_usage,
      done: session.notes_status === 'completed',
    })),
  ]) {
    if (!row.done) continue;
    if (row.cost === null) unpricedRequests++;
    else estimatedCostUsd += row.cost;
    const usage = row.usage as {
      inputTokens?: number;
      outputTokens?: number;
    } | null;
    inputTokens += usage?.inputTokens ?? 0;
    outputTokens += usage?.outputTokens ?? 0;
  }
  unpricedRequests += chunks.reduce(
    (sum, chunk) => sum + (chunk.unpriced_attempts ?? 0),
    0
  );
  unpricedRequests += sessions.reduce(
    (sum, session) => sum + session.notes_unpriced_attempts,
    0
  );
  const sessionOrder = new Map<string, number>(
    rows.map((row, index) => [row.id, index])
  );
  const order = (id: string) => sessionOrder.get(id) ?? 0;
  const availability = await readMeetTranscriptionAvailability(wsId).catch(
    () => ({ available: false as const, reason: 'error' as const })
  );
  return {
    available: availability.available,
    unavailableReason: availability.available ? undefined : availability.reason,
    configured:
      MEETING_APP === 'parley'
        ? await meetingProviderTransport().then(
            () => true,
            () => false
          )
        : !!process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    canManage,
    sessions: [
      ...sessions
        .filter((session) => !neverStarted(session, heard))
        .map((session) => ({
          id: session.id,
          user_id: session.user_id,
          created_at: session.created_at,
          ended_at: session.ended_at,
          notes_started_at: session.notes_started_at,
          notes_status: session.notes_status,
          notes_cost_usd: canManage ? session.notes_cost_usd : null,
          notes:
            session.notes === null
              ? null
              : (() => {
                  const notes = meetNotesSchema.parse(session.notes);
                  return {
                    ...notes,
                    actionItems: resolveTranscriptActionOwners(
                      notes.actionItems,
                      roster
                    ),
                  };
                })(),
        })),
      ...self.sessions,
    ].sort((a, b) => order(a.id) - order(b.id)),
    chunks: [
      ...chunks.map((chunk) => ({
        id: chunk.id,
        sessionId: chunk.session_id,
        sequence: chunk.sequence,
        start_seconds: chunk.start_seconds,
        duration_seconds: chunk.duration_seconds,
        ...readTranscriptChunk(chunk, roster),
        cost_usd: canManage ? chunk.cost_usd : null,
        status:
          chunk.status === 'processing' &&
          Date.now() -
            Date.parse(chunk.attempt_started_at ?? chunk.created_at) >
            90_000
            ? 'failed'
            : chunk.status,
      })),
      ...self.chunks,
    ]
      .sort(
        (a: TranscriptOrder, b: TranscriptOrder) =>
          order(a.sessionId) - order(b.sessionId) ||
          a.start_seconds - b.start_seconds ||
          a.sequence - b.sequence
      )
      .map(({ sessionId: _sessionId, ...chunk }) => chunk),
    transcriptionCostUsd: canManage
      ? self.transcriptionCostUsd +
        chunks.reduce(
          (sum, chunk) =>
            sum + (chunk.cost_usd ?? 0) + (chunk.prior_cost_usd ?? 0),
          0
        )
      : null,
    notesCostUsd: canManage
      ? self.notesCostUsd +
        sessions.reduce(
          (sum, session) => sum + (session.notes_cost_usd ?? 0),
          0
        )
      : null,
    model: MEET_AI_MODEL,
    estimatedCostUsd: canManage
      ? estimatedCostUsd + self.transcriptionCostUsd + self.notesCostUsd
      : null,
    unpricedRequests: canManage
      ? unpricedRequests + self.unpricedRequests
      : null,
    inputTokens: canManage ? inputTokens : null,
    outputTokens: canManage ? outputTokens : null,
  } satisfies MeetAiState;
}
