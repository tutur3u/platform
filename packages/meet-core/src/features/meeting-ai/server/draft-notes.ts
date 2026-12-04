import {
  formatTranscriptChunk,
  hasTranscriptSpeech,
  resolveTranscriptActionOwners,
} from '@tuturuuu/ai/meetings/transcript';
import 'server-only';
import type { MeetAiNotes } from '@tuturuuu/internal-api';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MeetAiError } from './access';
import { generateRoutedMeetNotes } from './routed-notes';
import type { MeetAiRefusal } from '@tuturuuu/internal-api/meet-ai-refusal';
import { requireMeetTranscriptPayer } from './transcript-authority';
import { consentRequired, requireMeetNotesSources } from './transcript-fence';
import {
  consentCheckedTranscript,
  OMITTED_SPEECH_LINE,
  readTranscriptRoster,
} from './transcript-roster';
import { enforceMeetAiUsage } from './usage-limit';

type Chunk = Parameters<typeof formatTranscriptChunk>[0] & {
  status: string;
  transcript: string | null;
  usage: unknown;
  start_seconds: number;
  sequence: number;
};

export type MeetAiDraft = {
  sessionId: string;
  /** Completed chunks the draft covers; null notes when none hold speech. */
  basedOnChunks: number;
  notes: MeetAiNotes | null;
  notices?: string[];
  providerWarning?: MeetAiRefusal;
};

/**
 * Live notes for the host's running session, from the transcript saved so
 * far. Nothing is stored: the final notes are generated when the session
 * stops. Each draft is one billed run for the host's payer, keyed by the
 * covered chunk count, so the same transcript is never charged twice, and it
 * counts against the notes limiter before any credit or provider work. The
 * room must confirm every attributed source's current transcript Allow and
 * room Mira on before that work and at every provider dispatch.
 */
export async function draftMeetAiNotes(input: {
  db: TypedSupabaseClient;
  meetingId: string;
  wsId: string;
  userId: string;
  sessionId: string;
  meetingStartedAt: string;
  timezone?: string;
  /** The room language the host set, for the notes. */
  language?: 'en' | 'vi';
  /** Rechecked before each provider dispatch of the draft run. */
  requireAiConsent: () => Promise<void>;
}): Promise<MeetAiDraft> {
  const { db, meetingId, sessionId } = input;
  const { data: session, error } = await db
    .from('meet_ai_sessions')
    .select('id, ended_at, protocol')
    .eq('id', sessionId)
    .eq('meeting_id', meetingId)
    .eq('user_id', input.userId)
    .maybeSingle();
  if (error) throw new MeetAiError(500, 'Session lookup failed');
  if (!session) throw new MeetAiError(404, 'Session not found');
  // Live drafts read room-capture chunks only; self_v1 notes are final-only.
  if ((session.protocol ?? 'legacy') !== 'legacy')
    throw new MeetAiError(
      409,
      'Live notes are not available for this session',
      'MEET_SELF_PROTOCOL_MISMATCH'
    );
  if (session.ended_at) throw new MeetAiError(409, 'Transcription has ended');
  const { data, error: chunkError } = await db
    .from('meet_ai_chunks')
    .select('*')
    .eq('session_id', sessionId)
    .eq('status', 'completed')
    .order('sequence')
    .range(0, 1080);
  if (chunkError) throw new MeetAiError(500, 'Transcript lookup failed');
  const chunks = (data ?? []) as unknown as Chunk[];
  if (!chunks.some(hasTranscriptSpeech))
    return { sessionId, basedOnChunks: chunks.length, notes: null };
  // Only speech attributed to an account reaches the model, and exactly those
  // accounts are checked with the room.
  const checked = consentCheckedTranscript(chunks);
  if (!checked.speech) throw consentRequired();
  const transcript =
    (checked.omitted ? OMITTED_SPEECH_LINE : '') +
    [...checked.chunks]
      .sort(
        (a, b) => a.start_seconds - b.start_seconds || a.sequence - b.sequence
      )
      .map((chunk) => formatTranscriptChunk(chunk))
      .filter(Boolean)
      .join('\n');
  if (transcript.length > 500_000)
    throw new MeetAiError(413, 'Transcript exceeds notes limit');
  // Every attributed speaker, not only the host, must still hold a current
  // choice: checked before paid work and again at each provider dispatch.
  const requireSources = () =>
    requireMeetNotesSources({
      meetingId,
      actorId: input.userId,
      sourceAccountIds: checked.sources,
    });
  await requireSources();
  await enforceMeetAiUsage({
    kind: 'notes',
    userId: input.userId,
    meetingId,
    workspaceId: input.wsId,
  });
  // The same entitlement and payer as the final notes.
  const { billing } = await requireMeetTranscriptPayer({
    userId: input.userId,
    wsId: input.wsId,
    meetingId,
  });
  let result: Awaited<ReturnType<typeof generateRoutedMeetNotes>>;
  try {
    result = await generateRoutedMeetNotes(
      {
        transcript,
        meetingStartedAt: input.meetingStartedAt,
        timezone: input.timezone,
        language: input.language,
      },
      {
        userId: input.userId,
        meetingId,
        attemptId: `${sessionId}:draft:${chunks.length}`,
        hostingWorkspaceId: input.wsId,
      },
      billing,
      {
        beforeProvider: async () => {
          await input.requireAiConsent();
          await requireSources();
        },
      }
    );
  } catch (cause) {
    // The same covered transcript already has a draft run.
    if (
      typeof cause === 'object' &&
      cause !== null &&
      'status' in cause &&
      cause.status === 409 &&
      !(cause instanceof MeetAiError)
    )
      throw new MeetAiError(409, 'Live notes are already up to date');
    throw cause;
  }
  const notes = result.notes;
  if (!notes) return { sessionId, basedOnChunks: chunks.length, notes: null };
  const roster = await readTranscriptRoster(db, chunks);
  return {
    sessionId,
    basedOnChunks: chunks.length,
    ...(result.notices ? { notices: result.notices } : {}),
    ...(result.providerWarning
      ? { providerWarning: result.providerWarning }
      : {}),
    notes: {
      ...notes,
      incomplete: true,
      actionItems: resolveTranscriptActionOwners(notes.actionItems, roster),
    },
  };
}
