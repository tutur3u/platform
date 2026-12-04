/** A resume still pending when a gesture arrives this much later has failed. */
export const CUE_RESUME_STALL_MS = 2000;

export function createBrowserAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  return AudioCtor ? new AudioCtor() : null;
}

/**
 * Browsers start audio only from events that carry user activation: a touch or
 * pen press grants it on release, and Escape never does.
 */
export function carriesActivation(event: Event) {
  const { type, key, pointerType } = event as Event & {
    key?: string;
    pointerType?: string;
  };
  if (type === 'keydown') return key !== 'Escape';
  return (
    type === 'pointerup' || (pointerType !== 'touch' && pointerType !== 'pen')
  );
}

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

/**
 * Owns the one audio context cues play on. Only user gestures create or
 * resume it, with one resume in flight at a time. A context that is closed,
 * or whose resume failed or stalled, is replaced on the next gesture. It
 * plays on the chosen speaker where the browser lets audio pick its output
 * (`setSinkId`), and on the system default otherwise.
 */
export function createCueOutput(createContext: () => AudioContext | null) {
  let context: AudioContext | null = null;
  /** When the resume in flight on `context` started, or null. */
  let resumingSince: number | null = null;
  let failed = false;
  /** The chosen speaker; empty is the system default. */
  let sinkId = '';
  /** The speaker the context confirmed; a new context starts on default. */
  let applied: { context: AudioContext; id: string } | null = null;
  let requested: { context: AudioContext; id: string } | null = null;

  const applySink = () => {
    const target = context as SinkContext | null;
    if (!target || target.state === 'closed') return;
    const current = applied?.context === target ? applied.id : '';
    if (current === sinkId) return;
    if (requested?.context === target && requested.id === sinkId) return;
    if (typeof target.setSinkId !== 'function') return;
    const id = sinkId;
    requested = { context: target, id };
    const settle = (ok: boolean) => {
      if (requested?.context === target && requested.id === id)
        requested = null;
      // Recorded only once the browser confirms, so a refusal retries later.
      if (ok && context === target) applied = { context: target, id };
    };
    try {
      void target.setSinkId(id).then(
        () => settle(true),
        () => settle(false)
      );
    } catch {
      settle(false);
    }
  };

  const resume = (target: AudioContext) => {
    const settle = () => {
      // A replaced context no longer speaks for the output.
      if (context !== target) return;
      resumingSince = null;
      failed = target.state !== 'running';
    };
    resumingSince = Date.now();
    try {
      void target.resume().then(settle, settle);
    } catch {
      settle();
    }
  };

  const discard = () => {
    const previous = context;
    context = null;
    resumingSince = null;
    failed = false;
    try {
      void previous?.close().catch(() => undefined);
    } catch {
      /* The context is already unusable. */
    }
  };

  return {
    /** Call from a user gesture. */
    unlock() {
      if (context?.state === 'running') {
        failed = false;
        return;
      }
      if (context && context.state !== 'closed') {
        if (resumingSince !== null) {
          if (Date.now() - resumingSince < CUE_RESUME_STALL_MS) return;
        } else if (!failed) {
          resume(context);
          return;
        }
      }
      discard();
      try {
        context = createContext();
      } catch {
        return;
      }
      if (context && context.state !== 'running') resume(context);
      applySink();
    },
    /** Chooses the speaker; empty for the system default. */
    setSink(id: string) {
      sinkId = id;
      applySink();
    },
    /** The context a cue can play on now, or null to drop the cue. */
    playable() {
      if (context?.state !== 'running') return null;
      applySink();
      return context;
    },
    dispose: discard,
  };
}
