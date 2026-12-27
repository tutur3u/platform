import type { Instead } from './microphones';
import { openMicrophone, whenHidden } from './voice-audio';

const CHECK_MS = 10_000;
/** Louder than the hum of a quiet room. */
const HEARD = 0.05;

/**
 * Listens for ten seconds and says whether anything was heard. Only the level is looked at:
 * the samples are dropped as they come. Returns what ends it at once.
 */
export function checkMicrophone({ onInstead, onLevel, onHeard, onEnd, time = CHECK_MS }: {
  /** Another microphone than the chosen one is tested. */
  onInstead: (instead: Instead) => void;
  onLevel: (level: number) => void;
  onHeard: () => void;
  /** Once, however it ends. `heard` is missing when it was ended from outside or failed. */
  onEnd: (result: { heard?: boolean; error?: unknown }) => void;
  time?: number;
}) {
  const controller = new AbortController();
  const context = new AudioContext();
  let heard = false;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = (result: { heard?: boolean; error?: unknown }) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    unwatch();
    controller.abort();
    void context.close().catch(() => {});
    onLevel(0);
    onEnd(result);
  };
  const unwatch = whenHidden(() => end({}));
  openMicrophone(context, controller.signal, {
    onAudio: (_samples, level) => {
      onLevel(level);
      if (level <= HEARD || heard) return;
      heard = true;
      onHeard();
    },
    onLost: () => end({ heard }),
    onInstead: (instead) => { if (!done) onInstead(instead); },
  }).then(() => { if (!done) timer = setTimeout(() => end({ heard }), time); }, (error) => end({ error }));
  return () => end({});
}
