/// <reference path="../env.d.ts" />
import { BUILD_STACK_LIVE } from '../build-tech-stack.ts';
import type { StackObservation } from '../tech-stack.ts';
import { type Delivery, parseDelivery } from './delivery.ts';
import { type CommitEvidence, parseEvidence } from './evidence.ts';
import type { DeliveryFacts } from './status.ts';

const build = parseEvidence(
  typeof __ROADMAP_EVIDENCE__ === 'undefined' ? null : __ROADMAP_EVIDENCE__
);

/**
 * The cited commits this build found on main, embedded by Vite from
 * .generated/evidence.json (scripts/generate-roadmap-data.mjs). Outside a
 * build there is none, and every commit-cited deliverable keeps its fallback.
 */
export const BUILD_EVIDENCE: readonly CommitEvidence[] = build?.commits ?? [];

/** What this build checked, the base of every later walk. */
export const BUILD_EVIDENCE_DELIVERY: Delivery | null = build?.delivery ?? null;

/** Which cited commits each version this build observed lacks. */
export const BUILD_DELIVERY: DeliveryFacts = {
  stacks: [BUILD_STACK_LIVE],
  deliveries: [build?.delivery ?? null],
  checks: build?.checks ?? [],
};

/**
 * The build's observation together with the Worker's later one. The newer
 * probe says what each app serves; a stored answer from another build cited
 * other commits, so it is ignored.
 */
export function deliveryFacts(observation: {
  stack?: StackObservation | null;
  delivery?: unknown;
}): DeliveryFacts {
  return {
    stacks: [observation.stack ?? null, BUILD_STACK_LIVE],
    deliveries: [
      build?.delivery ?? null,
      parseDelivery(
        observation.delivery,
        build?.head ?? null,
        new Set(BUILD_EVIDENCE.map((commit) => commit.sha))
      ),
    ],
    checks: build?.checks ?? [],
  };
}
