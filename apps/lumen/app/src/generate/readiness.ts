import { LumenError } from '../errors';
import { GENERATION_LIMITS, withinBound } from './limits';
import type { Generator } from './types';

export interface ReadinessLimits { readinessMs?: number; readyCheckMs?: number }
interface ReadyState { ready: boolean; checking: boolean }

/** Asks generators whether they are ready, each within a bound. */
export class Readiness {
  readonly limits: Required<ReadinessLimits>;
  /**
   * The bounded answer of the readiness check running for each generator, until the
   * check settles. A check that outlives its bound is joined by later callers, never
   * started again, so polling does not pile up checks. It cannot be cancelled and keeps every reaction attached to it
   * until it settles, so it gets one bounded wait and one cleanup, however often the
   * list is polled: later callers share that wait, or its expired answer.
   */
  private readonly checks = new Map<string, Promise<ReadyState>>();

  constructor(limits: ReadinessLimits) {
    this.limits = {
      readinessMs: limits.readinessMs ?? GENERATION_LIMITS.readinessMs,
      readyCheckMs: limits.readyCheckMs ?? GENERATION_LIMITS.readyCheckMs,
    };
  }

  of(generator: Generator): Promise<ReadyState> {
    const running = this.checks.get(generator.id);
    if (running) return running;
    const check = generator.ready();
    const state = withinBound(check, this.limits.readyCheckMs).then(
      (ready) => ({ ready, checking: false }),
      (error) => ({ ready: false, checking: error instanceof LumenError && error.code === 'key_unavailable' })
    );
    this.checks.set(generator.id, state);
    const settled = () => {
      if (this.checks.get(generator.id) === state) this.checks.delete(generator.id);
    };
    check.then(settled, settled);
    return state;
  }
}
