import { readTranscriptChunk } from '@tuturuuu/ai/meetings/transcript';
import { readTranscriptRoster } from './transcript-roster';
import 'server-only';
import {
  MEET_AUDIO_REQUEST_MAX_BYTES,
  MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES,
} from '@tuturuuu/ai/meetings/audio-contract';
import { Effect, Either, Schedule } from '@tuturuuu/utils/effect';
import { z } from 'zod';
import { MeetAiError, type MeetAiParams, meetAiAccess } from './access';
import { generateBilledMeetArtifact } from './artifact-billing';
import { readAudioParts } from './audio-input';
import { readMeetAudioBody, readMeetAudioForm } from './body';
import { MEET_SELF_REQUEST_MAX_BYTES } from './self-v1-audio';
import { transcribeSelfChunk } from './self-v1-chunks';
import { admitMeetCredits } from './credit-admission';
import { requireMeetTranscriptPayer } from './transcript-authority';
import {
  MEET_ROOM_COMMIT_WINDOW_MS,
  publishMeetRoomConsentRevision,
  roomConsentRpcMissing,
} from './room-consent-revision';
import { requireMeetTranscriptFence } from './transcript-fence';
import { resolveTranscriptSpeaker } from './transcript-speaker';
import { enforceMeetAiUsage } from './usage-limit';

const schema = z.object({
  language: z.enum(['auto', 'vi', 'en', 'vi+en']).default('auto'),
  glossary: z.string().max(800).optional(),
  context: z.string().max(400).optional(),
  sessionId: z.uuid(),
  id: z.uuid(),
  captureRevision: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative()),
  sequence: z.coerce.number().int().min(0).max(1080),
  startSeconds: z.coerce.number().min(0).max(16_200),
});

const transcriptNotActive = () =>
  new MeetAiError(409, 'Transcription has ended', 'MEET_TRANSCRIPT_NOT_ACTIVE');

/**
 * One upload route for both capture protocols. A per-speaker request names
 * its capture stream; it runs the per-speaker uploader check and is accepted
 * only for a `self_v1` session. Every other request keeps the host-only room
 * capture path, which refuses `self_v1` sessions. The session row, not the
 * request, decides which audio a session accepts. [requireAiConsent] is the
 * route's Mira AI data consent check for the uploader; it runs after access
 * resolves and before audio reaches Gemini.
 */
export async function transcribeMeetChunk(
  request: Request,
  params: MeetAiParams,
  requireAiConsent?: (userId: string) => Promise<void>
) {
  // Preserve the batch budget even when the transport drops custom headers.
  const batched =
    request.headers.get('x-meet-audio-batch') === '1' ||
    new URL(request.url).searchParams.get('audioBatch') === '1';
  if (batched)
    return transcribeLegacyChunk(
      request,
      params,
      true,
      undefined,
      requireAiConsent
    );
  if (
    Number(request.headers.get('content-length') ?? 0) >
    MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES
  )
    throw new MeetAiError(413, 'Audio too large');
  const { form, size } = await readMeetAudioBody(
    request,
    MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES
  );
  if (form.has('streamId')) {
    if (size > MEET_SELF_REQUEST_MAX_BYTES)
      throw new MeetAiError(413, 'Audio too large');
    return transcribeSelfChunk(request, params, form, requireAiConsent);
  }
  return transcribeLegacyChunk(request, params, false, form, requireAiConsent);
}

async function transcribeLegacyChunk(
  request: Request,
  params: MeetAiParams,
  batched: boolean,
  preread?: FormData,
  requireAiConsent?: (userId: string) => Promise<void>
) {
  const { db, meetingId, wsId, user } = await meetAiAccess(
    request,
    params,
    true
  );
  await requireAiConsent?.(user.id);
  const maxBytes = batched
    ? MEET_AUDIO_REQUEST_MAX_BYTES
    : MEET_AUDIO_SINGLE_REQUEST_MAX_BYTES;
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes)
    throw new MeetAiError(413, 'Audio too large');
  const body = preread ?? (await readMeetAudioForm(request, maxBytes));
  if (batched && body.has('streamId'))
    throw new MeetAiError(
      400,
      'Batched audio is not accepted for a capture stream'
    );
  const parsed = schema.safeParse(Object.fromEntries(body));
  if (!parsed.success) throw new MeetAiError(400, 'Invalid audio');
  const hints = {
    language: parsed.data.language,
    glossary: parsed.data.glossary,
    context: parsed.data.context,
  };
  const parts = await readAudioParts(body, batched);
  const { sessionId, id, sequence, startSeconds, captureRevision } =
    parsed.data;
  const { data: session, error } = await db
    .from('meet_ai_sessions')
    .select('*')
    .eq('id', sessionId)
    .eq('meeting_id', meetingId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw new MeetAiError(500, 'Session lookup failed');
  if (!session) throw new MeetAiError(404, 'Session not found');
  // Room-mix audio never enters a per-speaker session.
  if ((session.protocol ?? 'legacy') !== 'legacy')
    throw new MeetAiError(
      409,
      'This session does not accept room audio',
      'MEET_SELF_PROTOCOL_MISMATCH'
    );
  if (
    session.ended_at ||
    Date.now() - Date.parse(session.created_at) > 3 * 60 * 60 * 1000
  )
    throw transcriptNotActive();
  const existing = await db
    .from('meet_ai_chunks')
    .select('*')
    .eq('session_id', sessionId)
    .eq('sequence', sequence)
    .maybeSingle();
  if (existing.error) throw new MeetAiError(500, 'Chunk lookup failed');
  const project = async (chunk: NonNullable<typeof existing.data>) => {
    const roster = await readTranscriptRoster(db, [chunk]);
    const { usage: _usage, ...metadata } = chunk;
    return { ...metadata, ...readTranscriptChunk(chunk, roster) };
  };
  // Everyone present and every attributed source must currently allow the
  // transcript before any limiter, credit, row or provider work.
  const requireCurrentConsent = () =>
    requireMeetTranscriptFence({
      meetingId,
      actorId: user.id,
      sessionId,
      captureRevision,
      sourceAccountIds: parts.map((part) => part.speakerAccountId),
    });
  await requireCurrentConsent();
  if (existing.data?.status === 'completed') return project(existing.data);
  // Per-user, per-meeting and per-workspace volume limits, charged in
  // server-computed audio seconds before any credit check, chunk row or
  // provider call. Fails closed (503) when the limiter cannot decide.
  await enforceMeetAiUsage({
    kind: 'chunk',
    userId: user.id,
    meetingId,
    workspaceId: wsId,
    audioSeconds: parts.reduce(
      (total, part) => total + part.durationSeconds,
      0
    ),
  });
  // A credit refusal must reject the upload before it can leave a failed row.
  const { billingWorkspaceId } = await requireMeetTranscriptPayer({
    userId: user.id,
    wsId,
    meetingId,
  });
  const admission = await admitMeetCredits(
    user.id,
    meetingId,
    billingWorkspaceId
  );
  const resolved = await Effect.runPromise(
    Effect.either(
      Effect.forEach(
        parts,
        (part) =>
          Effect.tryPromise({
            try: () =>
              resolveTranscriptSpeaker({
                db,
                meetingId,
                actorId: user.id,
                accountId: part.speakerAccountId,
                kind: part.sourceKind,
              }),
            catch: (error) => error,
          }),
        { concurrency: 4 }
      )
    )
  );
  if (Either.isLeft(resolved)) throw resolved.left;
  const speakers = resolved.right;
  // Claim one provider attempt at a time, including recovery of failed attempts.
  const reservationStarted = performance.now();
  const inserted = await db.rpc('reserve_meet_ai_chunk', {
    p_id: id,
    p_session_id: sessionId,
    p_sequence: sequence,
    p_start_seconds: startSeconds,
    p_duration_seconds: Math.max(...parts.map((part) => part.durationSeconds)),
  });
  if (inserted.error)
    throw new MeetAiError(
      ['P0001', '23505'].includes(inserted.error.code) ? 409 : 500,
      'Chunk cannot be submitted'
    );
  if (!inserted.data?.id) {
    const duplicate = await db
      .from('meet_ai_chunks')
      .select('*')
      .eq('session_id', sessionId)
      .eq('sequence', sequence)
      .single();
    if (duplicate.error) throw new MeetAiError(500, 'Chunk lookup failed');
    const exhausted =
      duplicate.data.attempts >= 5 &&
      (duplicate.data.status === 'failed' ||
        (duplicate.data.status === 'processing' &&
          Date.now() - Date.parse(duplicate.data.attempt_started_at) >=
            90_000));
    if (exhausted)
      throw new MeetAiError(409, 'Transcription retries exhausted');
    return project(duplicate.data);
  }
  try {
    const requireOpenSession = async () => {
      const current = await db
        .from('meet_ai_sessions')
        .select('ended_at')
        .eq('id', sessionId)
        .maybeSingle();
      if (current.error) throw new MeetAiError(500, 'Session lookup failed');
      if (!current.data || current.data.ended_at) throw transcriptNotActive();
    };
    if (performance.now() - reservationStarted > 30_000)
      throw new MeetAiError(
        409,
        'Transcription has ended or reservation expired'
      );
    await requireOpenSession();
    const result = await generateBilledMeetArtifact(
      batched
        ? { audioSegments: parts.map((part) => part.bytes), hints }
        : { audio: parts[0]!.bytes, hints },
      { userId: user.id, meetingId, attemptId: inserted.data.attempt_id ?? id },
      admission,
      {
        beforeProvider: async () => {
          await requireCurrentConsent();
          await requireOpenSession();
        },
      }
    );
    const segments = batched
      ? parts.map((part, index) => ({
          speaker: speakers[index] ?? null,
          kind: part.sourceKind ?? 'microphone',
          startSeconds: part.startSeconds,
          transcript: result.transcripts?.[index] ?? '',
        }))
      : null;
    if (batched && result.transcripts?.length !== parts.length)
      throw new MeetAiError(502, 'Incomplete transcription result');
    const transcript = segments
      ? segments.map((segment) => segment.transcript).join('\n')
      : result.text;
    const speaker = speakers[0];
    // Preserve the settled provider output across persistence-only retries.
    const usage = {
      ...result.usage,
      ...(segments ? { segments } : speaker ? { speaker } : {}),
    };
    const persisted = await Effect.runPromise(
      Effect.tryPromise({
        try: async () => {
          // Recheck after the provider. A withdrawal discards this output:
          // the transcript is not written, and the reserved row is failed.
          // The commit deadline counts from before the room read, so it is
          // never later than the room's own check plus the window.
          const readAt = Date.now();
          const revision = await requireCurrentConsent();
          const published = await publishMeetRoomConsentRevision({
            sessionId,
            revision,
          });
          // Only the fenced completion may store text. Without it the output
          // is discarded: the reserved row is failed and nothing is written.
          if (published !== 'noted' || !inserted.data.attempt_id) {
            console.warn('[meet-ai] fenced room completion is unavailable');
            throw new MeetAiError(503, 'Transcript could not be saved');
          }
          const saved = await db.rpc('complete_meet_ai_legacy_chunk', {
            p_id: id,
            p_attempt_id: inserted.data.attempt_id,
            p_transcript: transcript,
            p_usage: usage,
            // Null is passed deliberately when the attempt has no price; the SQL
            // parameter accepts null, but the generated argument type omits it.
            p_cost_usd: result.costUsd as number,
            p_consent_revision: revision,
            p_commit_by: new Date(
              readAt + MEET_ROOM_COMMIT_WINDOW_MS
            ).toISOString(),
          });
          if (roomConsentRpcMissing(saved.error)) {
            console.warn('[meet-ai] fenced room completion is unavailable');
            throw new MeetAiError(503, 'Transcript could not be saved');
          }
          if (saved.error?.code === '55000')
            throw new MeetAiError(
              409,
              'Transcription has ended or reservation expired'
            );
          if (saved.error)
            throw new MeetAiError(500, 'Could not save transcript');
          if (!saved.data)
            throw new MeetAiError(409, 'Transcription attempt changed');
          return saved.data;
        },
        catch: (error) =>
          error instanceof MeetAiError
            ? error
            : new MeetAiError(500, 'Could not save transcript'),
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
    return project(persisted.right);
  } catch (error) {
    // A credit refusal comes before the provider runs (the billed run is
    // refused), so like an admission refusal it leaves no transcript
    // segment: the reserved row is removed instead of marked failed.
    if (error instanceof MeetAiError && error.status === 402) {
      let refused = db
        .from('meet_ai_chunks')
        .delete()
        .eq('id', id)
        .eq('status', 'processing');
      if (inserted.data.attempt_id)
        refused = refused.eq('attempt_id', inserted.data.attempt_id);
      await refused;
      throw error;
    }
    let failure = db
      .from('meet_ai_chunks')
      .update({ status: 'failed' })
      .eq('id', id)
      .eq('status', 'processing');
    if (inserted.data.attempt_id)
      failure = failure.eq('attempt_id', inserted.data.attempt_id);
    await failure;
    throw error;
  }
}
