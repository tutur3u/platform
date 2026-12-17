import {
  type Delivery,
  servedCommits,
  walkDelivery,
} from '@tuturuuu/roadmap-core/live/delivery.ts';
import { localDay } from '@tuturuuu/roadmap-core/live/feed.ts';
import type { StackObservation } from '@tuturuuu/roadmap-core/tech-stack.ts';
import { type LedgerStore, readLedger, windowStart } from './activity-ledger';
import { ROADMAP_DAYS } from './roadmap-snapshot';

/**
 * Which cited commits each version in `stack` lacks, for versions released
 * after `build`. It walks the stored 30-day ledger, so it reads nothing from
 * the network. Null without build evidence or when the ledger cannot be read:
 * the page then shows those deploys as unverified. Never throws.
 */
export function stackDelivery(
  store: LedgerStore,
  stack: StackObservation,
  now: number,
  build: Delivery | null,
  cited: readonly string[]
): Delivery | null {
  if (!build) return null;
  try {
    const fromDay = localDay(windowStart(now, ROADMAP_DAYS));
    const { parentsBySha } = readLedger(store, fromDay);
    return walkDelivery(servedCommits(stack), cited, parentsBySha, build);
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'roadmap.stack_delivery.failed',
        message: error instanceof Error ? error.message : 'unknown',
      })
    );
    return null;
  }
}
