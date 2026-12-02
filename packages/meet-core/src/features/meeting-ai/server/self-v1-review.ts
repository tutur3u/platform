import 'server-only';
import { meetNotesSchema } from '@tuturuuu/ai/meetings/gemini';
import { resolveTranscriptActionOwners } from '@tuturuuu/ai/meetings/transcript';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MeetAiError } from './access';
import {
  listSelfCoverage,
  listSelfSegments,
  readSelfNotes,
  readSelfRoster,
} from './self-v1-reads';

type SelfSessionRow = {
  id: string;
  created_at: string;
  user_id: string | null;
  ended_at: string | null;
  notes_started_at: string | null;
  cost_settled_usd?: number | null;
  notes_cost_usd?: number | null;
};

/**
 * The post-call view of self_v1 sessions, read only through the self_v1
 * contracts for this reader, so hidden, fenced, discarded and redacted
 * content never appears. Speaker names come from current profiles. Chunks
 * use the room-capture review shape so existing readers render them.
 */
export async function readSelfReview(
  db: TypedSupabaseClient,
  sessions: SelfSessionRow[],
  readerId: string,
  canManage: boolean
) {
  const results = [];
  for (const session of sessions) {
    const [segments, notes, coverage] = await Promise.all([
      listSelfSegments(db, session.id, readerId),
      readSelfNotes(db, session.id, readerId),
      listSelfCoverage(db, session.id, readerId),
    ]);
    if (
      (!notes || notes.notes_state === 'unavailable') &&
      !segments.length &&
      !coverage.length
    )
      continue;
    const roster = await readSelfRoster(db, [
      ...segments,
      ...coverage.map((row) => ({ account_id: row.account_id })),
    ]);
    const label = (accountId: string) => roster.get(accountId) ?? 'Participant';
    const stored = notes?.notes_edited ?? notes?.notes ?? null;
    const parsed =
      notes?.notes_state === 'completed' && stored
        ? meetNotesSchema.safeParse(stored)
        : null;
    results.push({
      session: {
        id: session.id,
        user_id: session.user_id,
        created_at: session.created_at,
        ended_at: session.ended_at,
        notes_started_at:
          notes && notes.notes_state !== 'unavailable'
            ? session.notes_started_at
            : null,
        notes_status: notes?.notes_state ?? 'unavailable',
        notes_cost_usd: canManage ? (session.notes_cost_usd ?? null) : null,
        notes: parsed?.success
          ? {
              ...parsed.data,
              actionItems: resolveTranscriptActionOwners(
                parsed.data.actionItems,
                roster
              ),
            }
          : null,
      },
      coverage: coverage.map((row) => ({
        accountId: row.account_id,
        label: label(row.account_id),
        contributing: row.coverage === 'contributing',
      })),
      chunks: segments.map((segment) => ({
        id: segment.chunk_id,
        sessionId: session.id,
        sequence: segment.sequence,
        start_seconds: segment.start_ms / 1000,
        duration_seconds: (segment.end_ms - segment.start_ms) / 1000,
        cost_usd: null,
        transcript: segment.transcript,
        erased: false,
        speaker: {
          accountId: segment.account_id,
          kind: 'microphone' as const,
          label: label(segment.account_id),
        },
        segments: [],
        status: 'completed',
      })),
      transcriptionCostUsd: canManage
        ? Number(session.cost_settled_usd ?? 0)
        : 0,
      notesCostUsd: canManage ? Number(session.notes_cost_usd ?? 0) : 0,
    });
  }
  // Chunks whose provider cost stayed unknown after dispatch; counted like
  // room-capture unpriced attempts. Metadata only, never transcript content.
  let unpricedRequests = 0;
  if (canManage && results.length) {
    const { count, error } = await db
      .from('meet_ai_chunks')
      .select('id', { count: 'exact', head: true })
      .in(
        'session_id',
        results.map(({ session }) => session.id)
      )
      .eq('reservation_state', 'unknown');
    if (error) throw new MeetAiError(503, 'Transcript lookup failed');
    unpricedRequests = count ?? 0;
  }
  return {
    unpricedRequests,
    sessions: results.map((result) => result.session),
    coverageBySessionId: new Map(
      results.map(({ session, coverage }) => [session.id, coverage])
    ),
    chunks: results.flatMap((result) => result.chunks),
    transcriptionCostUsd: results.reduce(
      (sum, result) => sum + result.transcriptionCostUsd,
      0
    ),
    notesCostUsd: results.reduce((sum, result) => sum + result.notesCostUsd, 0),
  };
}
