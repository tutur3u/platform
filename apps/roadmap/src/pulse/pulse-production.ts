import { BUILD_STACK_LIVE } from '@tuturuuu/roadmap-core/build-tech-stack.ts';
import {
  selectStackObservation,
  type StackObservation,
} from '@tuturuuu/roadmap-core/tech-stack.ts';

export type ProductionVersion = {
  sha: string;
  checkedAt: string;
  ageMs: number;
  /** The newest probe read this commit within the stack freshness window. */
  fresh: boolean;
};

const webCommit = (stack: StackObservation | null) =>
  stack?.apps.find(({ id }) => id === 'web')?.commit ?? null;

/**
 * Web's production commit from the probes behind the Tech stack tab: the newer
 * of the Worker's hourly probe and this build's probe. When the newer probe
 * missed Web, the other one's commit is returned with its own age and is not
 * fresh, as Web may have moved since. Null when neither probe read one.
 */
export function productionVersion(
  runtimeStack: StackObservation | null,
  now: number,
  buildStack: StackObservation | null = BUILD_STACK_LIVE
): ProductionVersion | null {
  const state = selectStackObservation(
    webCommit(buildStack) ? buildStack : null,
    webCommit(runtimeStack) ? runtimeStack : null,
    now
  );
  if (state.kind === 'unverified') return null;
  const sha = webCommit(state.observation);
  const { checkedAt } = state.observation;
  if (!sha || !checkedAt) return null;
  const newest = selectStackObservation(buildStack, runtimeStack, now);
  return {
    sha,
    checkedAt,
    ageMs: state.ageMs,
    fresh: state.kind === 'fresh' && newest.observation === state.observation,
  };
}
