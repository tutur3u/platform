'use client';
import { useTranscriptRetry } from './use-transcript-retry';

import { useMutation, useQuery } from '@tanstack/react-query';
import {
  MEET_AUDIO_PENDING_MAX_BYTES,
  MEET_AUDIO_SESSION_MAX_BATCHES,
} from '@tuturuuu/ai/meetings/audio-contract';
import type { TranscriptionHints } from '@tuturuuu/ai/meetings/transcription-hints';
import {
  getMeetAiState,
  updateMeetAiSession,
  uploadMeetAiChunk,
} from '@tuturuuu/internal-api';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onRoomCaptureInvalidated } from './room-capture-events';
import { type RoomCaptureGrant, roomCaptureAllows } from './room-capture-grant';
import { MeetAudioCapture, type MeetAudioSource } from './audio';
import { MeetAudioBatcher } from './audio-batches';
import { createMeetCaptureRuntime } from './capture-runtime';
import { recoverMeetChunk } from './chunk-recovery';
import { drainBeforeDeadline } from './leave-drain';
import {
  isTranscriptConsentRefusal,
  type MeetingAiCreditReason,
  meetingAiCreditReason,
  meetingAiRequestFailure,
} from './request-failure';

/** The protocol of a session the server started, when it says. */
function sessionProtocol(result: unknown): 'self_v1' | 'legacy' | null {
  const protocol =
    typeof result === 'object' && result !== null && 'protocol' in result
      ? result.protocol
      : null;
  return protocol === 'self_v1' || protocol === 'legacy' ? protocol : null;
}

/** When a 16 kHz mono PCM16 WAV clip that just arrived began. */
function capturedSince(audio: Blob, now = performance.now()) {
  return now - Math.max(0, audio.size - 44) / 32;
}

export function useMeetingAi(
  wsId: string,
  meetingId: string,
  streams: MeetAudioSource[] = [],
  live = true,
  enabled = true,
  expectedActorId?: string,
  settings: {
    language?: TranscriptionHints['language'];
    title?: string;
    /** False while someone present has not allowed the transcript. */
    consentReady?: boolean;
    captureGrant?: RoomCaptureGrant;
    /**
     * `self`: each participant's own device captures its own voice, so this
     * device never captures the room. Defaults to room capture.
     */
    captureMode?: 'room' | 'self';
  } = {}
) {
  const actor = useWorkspaceActor();
  // TODO(M1-C/F): expose the locale suggestion in the transcription language picker.
  const suggestedLanguage =
    typeof navigator !== 'undefined' && navigator.language.startsWith('vi')
      ? 'vi'
      : 'en';
  const hints = useRef(settings);
  // The running session is per-speaker, as the server reported at start.
  const selfSession = useRef(false);
  const consentReadySince = useRef<number | null>(null);
  const grant = useRef<RoomCaptureGrant | undefined>(undefined);
  const invalidatedGrant = useRef<RoomCaptureGrant | undefined>(undefined);
  useLayoutEffect(() => {
    hints.current = settings;
  });

  const runtime = useMemo(
    () =>
      createMeetCaptureRuntime({
        actor,
        wsId,
        meetingId,
        enabled,
        expectedActorId,
      }),
    [actor, wsId, meetingId, enabled, expectedActorId]
  );
  const currentRuntime = useRef(runtime);
  useLayoutEffect(() => {
    currentRuntime.current.active = false;
    currentRuntime.current = runtime;
    runtime.active = true;
    return () => {
      runtime.active = false;
      runtime.epoch++;
    };
  }, [runtime]);
  const admitted = useCallback(
    (epoch = runtime.epoch) => {
      if (
        currentRuntime.current !== runtime ||
        epoch !== runtime.epoch ||
        !runtime.active ||
        !enabled ||
        !actor ||
        (expectedActorId !== undefined && actor.actorId !== expectedActorId)
      )
        return false;
      try {
        actor.assertActive();
        return true;
      } catch {
        runtime.active = false;
        return false;
      }
    },
    [runtime, enabled, actor, expectedActorId]
  );
  const assertScope = (epoch = runtime.epoch) => {
    if (!admitted(epoch))
      throw new DOMException('Meeting scope changed', 'AbortError');
  };
  const query = useQuery({
    queryKey: ['meet-ai', actor?.actorId, wsId, meetingId],
    enabled:
      enabled &&
      actor != null &&
      (expectedActorId === undefined || actor.actorId === expectedActorId),
    queryFn: async () => {
      const epoch = runtime.epoch;
      assertScope(epoch);
      const result = await getMeetAiState(wsId, meetingId);
      assertScope(epoch);
      return result;
    },
    refetchInterval: (current) =>
      live ||
      current.state.data?.sessions.some(
        (entry) =>
          !entry.ended_at ||
          entry.notes_status === 'processing' ||
          (entry.notes_status === 'pending' &&
            Date.now() - Date.parse(entry.ended_at) < 120_000)
      )
        ? 4000
        : false,
    retry: false,
  });
  const { mutateAsync: startSession } = useMutation({
    mutationFn: (epoch: number): Promise<{ sessionId: string }> => {
      assertScope(epoch);
      return updateMeetAiSession(wsId, meetingId, { action: 'start' });
    },
    retry: false,
  });
  const { mutateAsync: finishSession } = useMutation({
    mutationFn: ({
      payload,
      epoch,
    }: {
      payload: Parameters<typeof updateMeetAiSession>[2];
      epoch: number;
    }) => {
      assertScope(epoch);
      return updateMeetAiSession(wsId, meetingId, payload);
    },
    retry: false,
  });
  const { mutateAsync: uploadChunk } = useMutation({
    mutationFn: ({
      data,
      signal,
      epoch,
    }: {
      data: FormData;
      signal: AbortSignal;
      epoch: number;
    }): Promise<{ status: string }> => {
      assertScope(epoch);
      return uploadMeetAiChunk(wsId, meetingId, data, undefined, signal);
    },
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'starting' | 'finishing' | null>(null);
  const [ownsSession, setOwnsSession] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState(false);
  const [modelUnavailable, setModelUnavailable] = useState(false);
  const [creditFailure, setCreditFailure] =
    useState<MeetingAiCreditReason | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [pendingChunks, setPendingChunks] = useState(0);
  useLayoutEffect(() => {
    runtime.streams.current = streams;
    const discard = () => {
      if (grant.current && runtime.session.current) {
        runtime.capture.current?.discardSources();
        runtime.batches.current?.discardBuffered();
        runtime.errorRef.current = true;
        runtime.recovery.current.abort();
        runtime.recovery.current = new AbortController();
        runtime.queue.current = Promise.resolve();
        runtime.pending.current = 0;
        runtime.pendingBytes.current = 0;
        setPendingChunks(0);
        setRecovering(false);
      }
      consentReadySince.current = null;
      grant.current = undefined;
    };
    const invalidate = (revision?: number) => {
      if (revision !== undefined && grant.current?.revision === revision)
        return;
      invalidatedGrant.current = settings.captureGrant;
      discard();
    };
    const requested = settings.captureGrant;
    const now = performance.now();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    if (
      !settings.consentReady ||
      !requested ||
      requested === invalidatedGrant.current ||
      requested.revision < (grant.current?.revision ?? 0) ||
      (runtime.session.current &&
        requested.sessionId !== runtime.session.current) ||
      requested.deadline <= now
    ) {
      discard();
    } else {
      if (grant.current?.revision !== requested.revision) discard();
      grant.current = requested;
      consentReadySince.current ??= now;
      runtime.capture.current?.update(
        streams.filter((source) => roomCaptureAllows(requested, source, now)),
        requested.deadline - now
      );
      expiry = setTimeout(invalidate, requested.deadline - now);
    }
    const unsubscribe = onRoomCaptureInvalidated(meetingId, invalidate);
    return () => {
      unsubscribe();
      if (expiry !== undefined) clearTimeout(expiry);
    };
  }, [
    meetingId,
    runtime,
    settings.captureGrant,
    settings.consentReady,
    streams,
  ]);
  useEffect(() => {
    if (!admitted() || runtime.busyRef.current || !runtime.session.current)
      return;
    const current = query.data?.sessions.find(
      (entry) => entry.id === runtime.session.current
    );
    if (current?.ended_at) {
      runtime.recovery.current.abort();
      runtime.capture.current?.dispose();
      runtime.batches.current?.dispose();
      if (runtime.durationTimer.current)
        clearTimeout(runtime.durationTimer.current);
      runtime.capture.current = null;
      setCapturing(false);
      runtime.session.current = null;
      setOwnsSession(false);
    }
  }, [query.data, runtime, admitted]);
  useEffect(() => {
    runtime.active = true;
    runtime.mounted.current = true;
    setBusy(false);
    setPhase(null);
    setOwnsSession(false);
    setCapturing(false);
    setCaptureError(false);
    setModelUnavailable(false);
    setCreditFailure(null);
    setRecovering(false);
    setPendingChunks(0);
    return () => {
      runtime.active = false;
      runtime.mounted.current = false;
      runtime.preparing.current?.dispose();
      runtime.preparing.current = null;
      runtime.busyRef.current = false;
      runtime.starting.current = null;
      runtime.session.current = null;
      runtime.pending.current = 0;
      runtime.pendingBytes.current = 0;
      runtime.queue.current = Promise.resolve();
      runtime.recovery.current.abort();
      runtime.capture.current?.dispose();
      runtime.capture.current = null;
      runtime.batches.current?.dispose();
      runtime.batches.current = null;
      if (runtime.durationTimer.current)
        clearTimeout(runtime.durationTimer.current);
    };
  }, [runtime]);

  const start = useCallback(async () => {
    const epoch = runtime.epoch;
    const current = () => admitted(epoch);
    if (
      !current() ||
      runtime.leaving.current ||
      runtime.capture.current ||
      runtime.busyRef.current
    )
      return;
    if (runtime.pending.current)
      throw new Error('Previous transcription is still finishing');
    runtime.recovery.current = new AbortController();
    runtime.draining.current = null;
    runtime.busyRef.current = true;
    setPhase('starting');
    let finishStarting!: () => void;
    runtime.starting.current = new Promise<void>((resolve) => {
      finishStarting = resolve;
    });
    setBusy(true);
    setCaptureError(false);
    setModelUnavailable(false);
    setCreditFailure(null);
    runtime.errorRef.current = false;
    runtime.autoFinishRequested.current = false;
    const overflow = () => {
      if (!current()) return;
      recorder.dispose();
      batcher.dispose();
      runtime.capture.current = null;
      setCapturing(false);
      setCaptureError(true);
      runtime.errorRef.current = true;
      if (!runtime.autoFinishRequested.current) {
        runtime.autoFinishRequested.current = true;
        void runtime.queue.current
          .then(() => (current() ? runtime.finishRef.current?.() : undefined))
          .catch(() => {
            // Keep the partial session recoverable when finalization fails.
            if (current()) setCaptureError(true);
          });
      }
    };
    const batcher = new MeetAudioBatcher((clips) => {
      const revision = grant.current?.revision;
      const sessionId = runtime.session.current;
      if (!current() || !sessionId) return;
      // Audio heard while the consent fence is not ready never leaves the device.
      if (
        !grant.current ||
        grant.current.sessionId !== sessionId ||
        grant.current.deadline <= performance.now()
      )
        return;
      const bytes = clips.reduce((sum, clip) => sum + clip.audio.size, 0);
      if (runtime.sequence.current >= MEET_AUDIO_SESSION_MAX_BATCHES) {
        overflow();
        return;
      }
      if (runtime.pendingBytes.current + bytes > MEET_AUDIO_PENDING_MAX_BYTES) {
        runtime.errorRef.current = true;
        setCaptureError(true);
        return;
      }
      const data = new FormData();
      data.set('language', hints.current.language ?? 'auto');
      data.set('context', (hints.current.title ?? '').trim().slice(0, 400));
      // TODO(M1-B #7264): populate from workspace_meet_settings when available.
      data.set('glossary', '');

      clips.forEach((clip, index) => {
        data.set(`audio_${index}`, clip.audio, `source-${index}.wav`);
      });
      data.set(
        'sources',
        JSON.stringify(
          clips.map((clip) => ({
            speakerAccountId: clip.accountId,
            sourceKind: clip.kind,
            startSeconds: clip.startSeconds,
          }))
        )
      );
      data.set('sessionId', sessionId);
      data.set('captureRevision', String(revision));
      data.set('id', crypto.randomUUID());
      data.set('sequence', String(runtime.sequence.current++));
      data.set(
        'startSeconds',
        String(Math.min(...clips.map((clip) => clip.startSeconds)))
      );
      runtime.pendingBytes.current += bytes;
      runtime.pending.current++;
      setPendingChunks(runtime.pending.current);
      const recoverySignal = runtime.recovery.current.signal;
      const deadline = Date.now() + 5 * 60_000;
      runtime.queue.current = runtime.queue.current.then(async () => {
        try {
          if (!current() || recoverySignal.aborted) return;
          await recoverMeetChunk(
            (signal) => uploadChunk({ data, signal, epoch }),
            {
              deadline,
              signal: recoverySignal,
              onRetry: () => {
                if (
                  !recoverySignal.aborted &&
                  current() &&
                  runtime.mounted.current
                )
                  setRecovering(true);
              },
            }
          );
        } catch (error) {
          // Someone stopped allowing the transcript after this window was
          // captured; the room dropped it, which is a pause, not a failure.
          if (recoverySignal.aborted || isTranscriptConsentRefusal(error))
            return;
          const credits = meetingAiCreditReason(error);
          const modelDenied =
            meetingAiRequestFailure(error).code === 'MEET_AI_MODEL_UNAVAILABLE';
          if (current() && runtime.mounted.current) {
            setCaptureError(true);
            if (credits) setCreditFailure(credits);
            if (modelDenied) setModelUnavailable(true);
          }
          if (current()) runtime.errorRef.current = true;
          // Every later window hits the same reservation policy.
          if (credits || modelDenied) overflow();
        } finally {
          if (current() && !recoverySignal.aborted) {
            runtime.pending.current--;
            runtime.pendingBytes.current -= bytes;
          }
          if (current() && !recoverySignal.aborted && runtime.mounted.current) {
            setPendingChunks(runtime.pending.current);
            setRecovering(false);
          }
        }
      });
    }, overflow);
    const recorder = new MeetAudioCapture((audio, startSeconds, source) => {
      if (!current()) return;
      // Only attributed audio captured entirely after everyone allowed the
      // transcript may leave the device; anything else is discarded here.
      if (
        !source?.accountId ||
        grant.current?.sessionId !== runtime.session.current ||
        !roomCaptureAllows(grant.current, source, performance.now())
      )
        return;
      const readySince = consentReadySince.current;
      if (readySince === null || readySince > capturedSince(audio)) return;
      batcher.add({
        audio,
        startSeconds,
        kind: source?.kind ?? 'microphone',
        accountId: source?.accountId,
      });
    });
    runtime.preparing.current = recorder;
    try {
      // A room reported as per-speaker skips the browser check: this device
      // is not expected to capture it.
      const expectSelf = hints.current.captureMode === 'self';
      // Establish browser support before allocating the server session.
      if (!expectSelf) await recorder.start();
      if (!current() || !runtime.mounted.current) {
        recorder.dispose();
        return;
      }
      const result = await startSession(epoch);
      if (!current() || !runtime.mounted.current) {
        recorder.dispose();
        return;
      }
      // The session the server created decides; an answer without a
      // protocol keeps the mode the room reported.
      const protocol = sessionProtocol(result);
      if (protocol === 'self_v1' || (protocol === null && expectSelf)) {
        // Each participant captures their own voice; this device never
        // captures the room.
        recorder.dispose();
        batcher.dispose();
        runtime.preparing.current = null;
        selfSession.current = true;
        runtime.session.current = result.sessionId;
        setOwnsSession(true);
        runtime.sequence.current = 0;
        setCapturing(true);
        if (current()) await query.refetch();
        return;
      }
      if (expectSelf) await recorder.start();
      if (!current() || !runtime.mounted.current) {
        recorder.dispose();
        return;
      }
      selfSession.current = false;
      runtime.preparing.current = null;
      runtime.session.current = result.sessionId;
      setOwnsSession(true);
      runtime.sequence.current = 0;
      if (runtime.leaving.current) {
        recorder.dispose();
        batcher.dispose();
        runtime.errorRef.current = true;
        return;
      }
      runtime.capture.current = recorder;
      runtime.batches.current = batcher;
      batcher.start();
      // Flush before the database's three-hour reservation expiry.
      runtime.durationTimer.current = setTimeout(
        () => {
          if (!current()) return;
          void runtime.finishRef.current?.().catch(() => {
            if (current()) runtime.errorRef.current = true;
            if (current() && runtime.mounted.current) setCaptureError(true);
          });
        },
        3 * 60 * 60 * 1000 - 15_000
      );
      const now = performance.now();
      if (grant.current?.sessionId === result.sessionId)
        recorder.update(
          runtime.streams.current.filter((source) =>
            roomCaptureAllows(grant.current, source, now)
          ),
          grant.current.deadline - now
        );
      setCapturing(true);
      if (current()) await query.refetch();
    } catch (error) {
      recorder.dispose();
      batcher.dispose();
      if (current()) throw error;
    } finally {
      if (current()) {
        runtime.busyRef.current = false;
        runtime.starting.current = null;
      }
      finishStarting();
      if (current() && runtime.mounted.current) {
        setBusy(false);
        setPhase(null);
      }
    }
  }, [query.refetch, startSession, uploadChunk, runtime, admitted]);

  const drainCapture = useCallback(() => {
    runtime.draining.current ??= (async () => {
      if (runtime.durationTimer.current)
        clearTimeout(runtime.durationTimer.current);
      runtime.durationTimer.current = null;
      runtime.batches.current?.flush();
      const capture = runtime.capture.current;
      const flushed = !capture || (await capture.stop());
      if (!admitted() || runtime.recovery.current.signal.aborted) return false;
      runtime.capture.current = null;
      runtime.batches.current?.stop();
      runtime.batches.current = null;
      setCapturing(false);
      await runtime.queue.current;
      return flushed;
    })();
    return runtime.draining.current;
  }, [admitted, runtime]);

  const drainForLeave = async (timeoutMs: number) => {
    runtime.leaving.current = true;
    if (!admitted()) return;
    const drained = await drainBeforeDeadline(drainCapture(), timeoutMs).catch(
      () => false
    );
    if (drained) return;
    runtime.errorRef.current = true;
    runtime.recovery.current.abort();
    runtime.capture.current?.dispose();
    runtime.capture.current = null;
    runtime.batches.current?.dispose();
    runtime.batches.current = null;
    if (admitted()) setCapturing(false);
  };

  const finish = useCallback(
    async (sessionId?: string, missingTail = false) => {
      const epoch = runtime.epoch;
      const current = () => admitted(epoch);
      if (!current()) return;
      await runtime.starting.current;
      if (!current()) return;
      const target = sessionId ?? runtime.session.current;
      if (!target) return;
      if (runtime.busyRef.current)
        throw new Error('Meeting AI is already processing');
      runtime.busyRef.current = true;
      setBusy(true);
      setPhase('finishing');
      try {
        if (target === runtime.session.current && !runtime.leaving.current) {
          const flushed = await drainCapture();
          if (!current()) return;
          if (!flushed) {
            runtime.errorRef.current = true;
            setCaptureError(true);
          }
        }
        const response = await finishSession({
          epoch,
          payload: {
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...notesLanguage(hints.current.language),
            action: 'finish',
            sessionId: target,
            expectedChunks:
              target === runtime.session.current && !selfSession.current
                ? runtime.sequence.current
                : undefined,
            captureIncomplete:
              target === runtime.session.current
                ? missingTail || runtime.errorRef.current
                : true,
          },
        });
        if (!current()) return;
        if (target === runtime.session.current) {
          runtime.session.current = null;
          setOwnsSession(false);
        }
        if (current()) await query.refetch();
        // Returned so the caller can show notices the response carries.
        return response;
      } catch (error) {
        if (current()) throw error;
      } finally {
        if (current()) runtime.busyRef.current = false;
        if (current()) {
          setBusy(false);
          setPhase(null);
        }
      }
    },
    [query.refetch, finishSession, runtime, admitted, drainCapture]
  );
  useLayoutEffect(() => {
    runtime.finishRef.current = finish;
  }, [runtime, finish]);
  const retry = useTranscriptRetry(admitted, query.refetch);
  return {
    suggestedLanguage,
    /** The room language the host set, which the notes are written in. */
    notesLanguage: notesLanguage(settings.language).notesLanguage,
    meetingId,
    wsId,
    ...query,
    busy,
    phase,
    capturing,
    captureError,
    modelUnavailable,
    creditFailure,
    recovering,
    pendingChunks,
    ...retry,
    start,
    finish,
    drainForLeave,
    ownsSession,
  };
}

/** The notes language for a transcription hint set from the room language. */
function notesLanguage(language: TranscriptionHints['language'] | undefined) {
  return language === 'vi' || language === 'en'
    ? { notesLanguage: language }
    : {};
}
