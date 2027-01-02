import { isLocked, onLockNews, whenOpen } from '../lock/state.ts';
import { isQuiet } from '../offline/gate.ts';
import type { LumenService } from './service.ts';

/** The window draws first. The engine never holds up the start of the app. */
const FIRST_MS = 1_000;
const LOOK_MS = 5_000;
/** An engine that ends by itself comes back, but not again and again. */
const AGAIN = { times: 3, within: 10 * 60_000 };
/** After a failed start. What passes by itself does so within minutes; the last try ends it. */
const RETRY_MS = [10_000, 60_000, 5 * 60_000];

/**
 * Keeps the one engine of the app ready while there is a window, so that no page
 * has to wait for its start. It starts nothing in Offline mode or while the app
 * is locked. A start that failed is tried again a few times, because a busy
 * computer or a file that was just touched is no lasting fault. After that, the
 * page that needs the engine asks for it again.
 */
export function keepReady(
  service: LumenService,
  isWanted: () => boolean,
  /** Pages that opened before it ask again. */
  opened: () => void,
  now: () => number = Date.now
): () => void {
  let isStopped = false;
  let isStarting = false;
  let failed = 0;
  let failedAt = 0;
  let had: unknown = null;
  const ended: number[] = [];
  const isHere = () => !isStopped && isWanted();
  const look = async () => {
    if (isStarting || isLocked() || isQuiet() || !isHere()) return;
    if (service.disabled) return;
    if (service.session) {
      had = service.session;
      failed = 0;
      return;
    }
    if (failed) {
      const wait = RETRY_MS[failed - 1];
      if (wait === undefined || now() - failedAt < wait) return;
    }
    if (had) {
      had = null;
      ended.push(now());
    }
    const recent = ended.filter((at) => now() - at < AGAIN.within);
    if (recent.length > AGAIN.times) return;
    isStarting = true;
    try {
      const turn = isTurn;
      const isOpen = await service.open(isHere, true);
      // Locked or offline meanwhile is no fault of the engine.
      if (isOpen) {
        had = service.session;
        opened();
      } else if (turn === isTurn && isHere() && !isQuiet()) {
        failed += 1;
        failedAt = now();
      }
    } finally {
      isStarting = false;
    }
  };
  let isTurn = 0;
  const run = () => void look().catch(() => {});
  const first = setTimeout(() => void whenOpen().then(run), FIRST_MS);
  const timer = setInterval(run, LOOK_MS);
  first.unref();
  timer.unref();
  const stopLock = onLockNews(() => {
    isTurn += 1;
    if (!isLocked()) {
      failed = 0;
      run();
    }
  });
  return () => {
    isStopped = true;
    clearTimeout(first);
    clearInterval(timer);
    stopLock();
  };
}
