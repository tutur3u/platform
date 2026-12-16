import type { MeetAudioCapture, MeetAudioSource } from './audio';
import type { MeetAudioBatcher } from './audio-batches';

/** The protocol confirmed by the session start response. */
export function sessionProtocol(result: unknown): 'self_v1' | 'legacy' | null {
  const protocol =
    typeof result === 'object' && result !== null && 'protocol' in result
      ? result.protocol
      : null;
  return protocol === 'self_v1' || protocol === 'legacy' ? protocol : null;
}

/** When a 16 kHz mono PCM16 WAV clip that just arrived began. */
export function capturedSince(audio: Blob, now = performance.now()) {
  return now - Math.max(0, audio.size - 44) / 32;
}

const slot = <T>(current: T) => ({ current });

/** Mutable transport belongs to one opaque actor/workspace/meeting lifetime. */
export function createMeetCaptureRuntime(scope: {
  actor: { actorId: string; assertActive: () => void } | null;
  wsId: string;
  meetingId: string;
  enabled: boolean;
  expectedActorId?: string;
}) {
  return {
    scope,
    active: false,
    epoch: 0,
    streams: slot<MeetAudioSource[]>([]),
    busyRef: slot(false),
    mounted: slot(false),
    draining: slot<Promise<boolean> | null>(null),
    leaving: slot(false),
    starting: slot<Promise<void> | null>(null),
    errorRef: slot(false),
    capture: slot<MeetAudioCapture | null>(null),
    preparing: slot<MeetAudioCapture | null>(null),
    durationTimer: slot<ReturnType<typeof setTimeout> | null>(null),
    session: slot<string | null>(null),
    queue: slot(Promise.resolve()),
    pending: slot(0),
    pendingBytes: slot(0),
    batches: slot<MeetAudioBatcher | null>(null),
    recovery: slot(new AbortController()),
    sequence: slot(0),
    finishRef: slot<(() => Promise<unknown>) | null>(null),
    autoFinishRequested: slot(false),
  };
}

type CaptureRuntime = ReturnType<typeof createMeetCaptureRuntime>;

export function stopMeetCapture(runtime: CaptureRuntime) {
  if (runtime.durationTimer.current)
    clearTimeout(runtime.durationTimer.current);
  runtime.durationTimer.current = null;
  runtime.errorRef.current ||=
    !!runtime.capture.current || runtime.pending.current > 0;
  runtime.recovery.current.abort();
  runtime.capture.current?.dispose();
  runtime.capture.current = null;
  runtime.batches.current?.dispose();
  runtime.batches.current = null;
  runtime.pending.current = 0;
  runtime.pendingBytes.current = 0;
}

/** A bounded drain for leave. An explicit Stop discards the tail. */
export function drainMeetCapture(
  runtime: CaptureRuntime,
  capturingHere: () => boolean,
  onStopped: () => void
) {
  runtime.draining.current ??= (async () => {
    if (runtime.durationTimer.current)
      clearTimeout(runtime.durationTimer.current);
    runtime.durationTimer.current = null;
    runtime.batches.current?.flush();
    const capture = runtime.capture.current;
    const flushed = !capture || (await capture.stop());
    if (!capturingHere() || runtime.recovery.current.signal.aborted)
      return false;
    runtime.capture.current = null;
    runtime.batches.current?.stop();
    runtime.batches.current = null;
    onStopped();
    await runtime.queue.current;
    return flushed;
  })();
  return runtime.draining.current;
}
