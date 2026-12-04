import 'server-only';
import { isTranscriptNoise } from '@tuturuuu/ai/meetings/transcript-noise';
import { resolveTranscriptActionOwners } from '@tuturuuu/ai/meetings/transcript';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Json } from '@tuturuuu/types';
import { Effect, Schedule } from '@tuturuuu/utils/effect';
import { MeetAiError } from './access';
import { generateRoutedMeetNotes } from './routed-notes';
import {
  formatSelfSegment,
  listSelfCoverage,
  listSelfSegments,
  readSelfRoster,
} from './self-v1-reads';
import { type MeetAiSessionRow, selfRpc } from './self-v1-rpc';
import { requireMeetTranscriptPayer } from './transcript-authority';
import { requireMeetNotesSources } from './transcript-fence';
import { enforceMeetAiUsage } from './usage-limit';

const EMPTY_NOTES = {
  summary: '',
  decisions: [],
  actionItems: [],
  openQuestions: [],
};

/**
 * Final notes for a closed self_v1 session, generated only from the merged
 * segments the host may read. The host payer is billed, every provider
 * attempt is counted (at most 3 per session) before dispatch, and a session
 * without host or payer generates nothing. Notes never list anyone who did
 * not contribute, and say when coverage is partial. Each provider dispatch
 * needs the room to confirm every speaker's current choice.
 */
export async function generateSelfNotes(input: {
  db: TypedSupabaseClient;
  session: MeetAiSessionRow;
  meetingId: string;
  /** The account finishing the session; the room answers for its sources. */
  actorId: string;
  meetingStartedAt: string;
  timezone?: string;
  /** The room language the host set, for the notes. */
  language?: 'en' | 'vi';
  captureIncomplete?: boolean;
  /** Rechecked before each provider dispatch of the notes run. */
  requireAiConsent: () => Promise<void>;
}) {
  const { db, session, meetingId } = input;
  const hostId = session.billing_host_id;
  const payerWsId = session.billing_ws_id;
  if (!session.user_id || !hostId || !payerWsId)
    throw new MeetAiError(409, 'This session cannot generate notes');
  if (session.notes_status === 'completed') return { sessionId: session.id };
  await enforceMeetAiUsage({
    kind: 'notes',
    userId: hostId,
    meetingId,
    workspaceId: payerWsId,
  });
  if (
    session.notes_status === 'processing' &&
    session.notes_started_at &&
    Date.now() - Date.parse(session.notes_started_at) > 120_000
  )
    // A stalled attempt stays counted; only its claim is released.
    await db
      .from('meet_ai_sessions')
      .update({ notes_status: 'failed' })
      .eq('id', session.id)
      .eq('notes_status', 'processing')
      .eq('notes_started_at', session.notes_started_at);
  const attemptStartedAt = new Date().toISOString();
  const claimed = await db
    .from('meet_ai_sessions')
    .update({ notes_status: 'processing', notes_started_at: attemptStartedAt })
    .eq('id', session.id)
    .in('notes_status', ['pending', 'failed'])
    .select('id')
    .maybeSingle();
  if (claimed.error || !claimed.data)
    throw new MeetAiError(409, 'Notes are already processing');
  let feedback:
    | Pick<
        Awaited<ReturnType<typeof generateRoutedMeetNotes>>,
        'notices' | 'providerWarning'
      >
    | undefined;
  try {
    const [segments, coverage] = await Promise.all([
      listSelfSegments(db, session.id, hostId),
      listSelfCoverage(db, session.id, hostId),
    ]);
    const incomplete =
      !!input.captureIncomplete ||
      coverage.some((row) => row.coverage !== 'contributing');
    const spoken = segments.filter(
      (segment) =>
        segment.transcript.trim() && !isTranscriptNoise(segment.transcript)
    );
    const transcript =
      (incomplete
        ? '[Coverage is partial: some participants did not contribute.]\n'
        : '') + spoken.map(formatSelfSegment).join('\n');
    if (transcript.length > 500_000)
      throw new MeetAiError(413, 'Transcript exceeds notes limit');
    let result: Awaited<ReturnType<typeof generateRoutedMeetNotes>> | null =
      null;
    if (spoken.length) {
      const { billing } = await requireMeetTranscriptPayer({
        userId: hostId,
        wsId: payerWsId,
        meetingId,
      });
      const attempt = await selfRpc.noteAttempt(db, session.id);
      result = await generateRoutedMeetNotes(
        {
          transcript,
          meetingStartedAt: input.meetingStartedAt,
          timezone: input.timezone,
          language: input.language,
        },
        {
          userId: hostId,
          meetingId,
          attemptId: `${session.id}:notes:${attempt}`,
          hostingWorkspaceId: payerWsId,
        },
        billing,
        {
          // Every speaker in the notes must still hold a current choice.
          beforeProvider: async () => {
            await input.requireAiConsent();
            await requireMeetNotesSources({
              meetingId,
              actorId: input.actorId,
              sourceAccountIds: [
                ...new Set(spoken.map(({ account_id }) => account_id)),
              ],
            });
          },
        }
      );
    }
    if (result)
      feedback = {
        ...(result.notices ? { notices: result.notices } : {}),
        ...(result.providerWarning
          ? { providerWarning: result.providerWarning }
          : {}),
      };
    if (result?.notes) {
      const roster = await readSelfRoster(db, spoken);
      result.notes.actionItems = resolveTranscriptActionOwners(
        result.notes.actionItems,
        roster
      );
    }
    const payload = {
      notes_status: 'completed',
      notes: { ...(result?.notes ?? EMPTY_NOTES), incomplete } as Json,
      notes_usage: (result?.usage as Json) ?? null,
      notes_cost_usd: result ? result.costUsd : 0,
    };
    const persisted = await Effect.runPromise(
      Effect.tryPromise({
        try: async () => {
          const saved = await db
            .from('meet_ai_sessions')
            .update(payload)
            .eq('id', session.id)
            .eq('notes_started_at', attemptStartedAt)
            .select('id')
            .maybeSingle();
          if (saved.error) throw new MeetAiError(500, 'Could not save notes');
          if (!saved.data)
            throw new MeetAiError(409, 'Notes finalization changed');
        },
        catch: (error) =>
          error instanceof MeetAiError
            ? error
            : new MeetAiError(500, 'Could not save notes'),
      }).pipe(
        Effect.retry({
          times: 2,
          schedule: Schedule.exponential('100 millis'),
          while: (error) => error.status === 500,
        }),
        Effect.either
      )
    );
    if (persisted._tag === 'Left') throw persisted.left;
  } catch (error) {
    await db
      .from('meet_ai_sessions')
      .update({ notes_status: 'failed' })
      .eq('id', session.id)
      .eq('notes_started_at', attemptStartedAt)
      .eq('notes_status', 'processing');
    throw error;
  }
  return { sessionId: session.id, ...feedback };
}
