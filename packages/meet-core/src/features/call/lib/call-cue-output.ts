/** A switch or resume that takes longer than this counts as failed. */
export const CUE_OUTPUT_TIMEOUT_MS = 3000;

type RoutableContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export function createBrowserAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  return AudioCtor ? new AudioCtor() : null;
}

/** False when the operation throws, rejects or outlives the time limit. */
function succeeds(operation: () => Promise<unknown>) {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), CUE_OUTPUT_TIMEOUT_MS);
    const settle = (succeeded: boolean) => {
      clearTimeout(timer);
      resolve(succeeded);
    };
    new Promise((start) => start(operation())).then(
      () => settle(true),
      () => settle(false)
    );
  });
}

/**
 * Owns the audio context cues play on and keeps it on the call's speaker.
 *
 * Every change of context or speaker starts a new generation, and work from an
 * older one stops at its next step. A failed switch returns to the default
 * speaker; if that fails too, a new context replaces this one, which is on the
 * default speaker by construction.
 */
export function createCueOutput(createContext: () => AudioContext | null) {
  let context: AudioContext | null = null;
  let speaker = '';
  let generation = 0;
  let settled = true;

  const construct = () => {
    try {
      return createContext();
    } catch {
      return null;
    }
  };
  const close = (target: AudioContext) => void succeeds(() => target.close());
  const resume = (target: AudioContext) => void succeeds(() => target.resume());

  const route = async (active: AudioContext) => {
    const request = ++generation;
    const stale = () => request !== generation;
    const routable = active as RoutableContext;
    if (!routable.setSinkId) {
      // Without speaker selection the context is already on the default one.
      settled = true;
      if (active.state === 'suspended') resume(active);
      return;
    }
    settled = false;
    // WebKit suspends while switching and its reported state can lag, so
    // every switch is followed by a resume.
    const moveTo = async (sinkId: string) =>
      (await succeeds(() => routable.setSinkId!(sinkId))) &&
      !stale() &&
      (await succeeds(() => active.resume()));
    const sinkId = speaker;
    let moved = await moveTo(sinkId);
    if (!moved && sinkId && !stale()) moved = await moveTo('');
    if (stale()) return;
    if (!moved) {
      close(active);
      // A failed construction leaves no context; the next gesture retries.
      context = construct();
      if (context) resume(context);
    }
    settled = true;
  };

  return {
    /** Call from a user gesture: creates or resumes the context. */
    unlock() {
      if (!context || context.state === 'closed') {
        generation += 1;
        settled = true;
        context = construct();
        if (context && speaker) void route(context);
      }
      if (context?.state === 'suspended') resume(context);
    },
    /** Moves to a speaker; empty selects the system default. */
    select(sinkId: string) {
      if (sinkId === speaker) return;
      speaker = sinkId;
      if (context) void route(context);
    },
    /** The context a cue can play on now, or null to drop the cue. */
    playable() {
      return settled && context?.state === 'running' ? context : null;
    },
    /** Abandons pending work and closes the context. */
    dispose() {
      generation += 1;
      settled = true;
      if (context) close(context);
      context = null;
    },
  };
}
