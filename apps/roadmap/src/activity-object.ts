import { DurableObject } from 'cloudflare:workers';
import {
  BUILD_EVIDENCE,
  BUILD_EVIDENCE_DELIVERY,
} from '@tuturuuu/roadmap-core/live/build-evidence.ts';
import type { Delivery } from '@tuturuuu/roadmap-core/live/delivery.ts';
import { localDay } from '@tuturuuu/roadmap-core/live/feed.ts';
import { BUILD_STACK_LIVE } from '@tuturuuu/roadmap-core/build-tech-stack.ts';
import type { StackObservation } from '@tuturuuu/roadmap-core/tech-stack.ts';
import { reserveRefresh, type Attempt } from './activity-fence';
import { ledgerMain, readLedger, windowStart } from './activity-ledger';
import {
  GitHubRateLimited,
  observeActivity,
  type RoadmapObservation,
} from './activity-refresh';
import { ROADMAP_DAYS } from './roadmap-snapshot';
import { stackDelivery } from './stack-delivery';
import { newestMain, observeStackLive } from './stack-refresh';

export interface RoadmapEnv {
  ROADMAP_ACTIVITY?: DurableObjectNamespace<RoadmapActivity>;
  ROADMAP_REFRESH_ENABLED?: string;
}

export type StoredRoadmapObservation = Partial<RoadmapObservation> & {
  stack?: StackObservation | null;
  delivery?: Delivery | null;
};

export class RoadmapActivity extends DurableObject<RoadmapEnv> {
  async readSnapshot(): Promise<string | null> {
    const [snapshot, stack, delivery] = await Promise.all([
      this.read(),
      this.readStoredStack(),
      this.ctx.storage.get<Delivery>('delivery'),
    ]);
    if (!snapshot && !stack) return null;
    return JSON.stringify({
      ...(snapshot ?? {}),
      stack: stack ?? null,
      delivery: delivery ?? null,
    });
  }

  async readStack(): Promise<string | null> {
    const stack = await this.readStoredStack();
    return stack ? JSON.stringify(stack) : null;
  }

  private async read() {
    return this.ctx.storage.get<StoredRoadmapObservation>('snapshot');
  }

  private async readStoredStack() {
    return this.ctx.storage.get<StackObservation>('stack');
  }

  async refresh(scheduledTime: number) {
    const now = Date.now();
    const storage = this.ctx.storage.kv;
    // A durable reservation spends the slot even if this invocation restarts.
    const attempt = reserveRefresh(
      this.env.ROADMAP_REFRESH_ENABLED === 'true',
      scheduledTime,
      now,
      storage.get<Attempt>('attempt')
    );
    if (!attempt) return;
    storage.put('attempt', attempt);
    const { slot } = attempt;
    await this.ctx.storage.sync();
    const [previous, previousStack] = await Promise.all([
      this.read(),
      this.readStoredStack(),
    ]);
    const owns = () => storage.get<Attempt>('attempt')?.slot === slot;
    let snapshot: RoadmapObservation | null = null;
    let deferred = false;
    try {
      snapshot = await observeActivity(now, previous?.roadmap?.deploys, {
        store: storage,
        // A delayed attempt cannot write over a newer slot's ledger pages.
        commit: (write) =>
          this.ctx.storage.transactionSync(() => {
            if (!owns()) return false;
            write();
            return true;
          }),
      });
    } catch (error) {
      // An exhausted GitHub quota is not a fault: release the failure this
      // slot reserved so the next hour retries, and keep any stored pages.
      if (error instanceof GitHubRateLimited && owns()) {
        deferred = true;
        console.warn(JSON.stringify({ event: 'roadmap.refresh.deferred' }));
      } else {
        throw error;
      }
    }
    // Probe live app stack endpoints once in this reserved hourly slot (no
    // GitHub API calls; uses the stored 30-day commit ledger + build-info).
    const fromDay = localDay(windowStart(now, ROADMAP_DAYS));
    const { facts } = readLedger(storage, fromDay);
    const reached = ledgerMain(storage, facts);
    const main =
      snapshot?.live.main ??
      newestMain([
        reached,
        previous?.live?.main,
        previousStack?.main,
        BUILD_STACK_LIVE.main,
      ]);
    const stack = await observeStackLive({
      now,
      main,
      ledgerFacts: facts,
      ledgerHead: reached?.sha ?? null,
      previousStack: previousStack ?? null,
    }).catch((error) => {
      console.warn(
        JSON.stringify({
          event: 'roadmap.stack_refresh.failed',
          message: error instanceof Error ? error.message : 'unknown',
        })
      );
      return null;
    });
    const delivery =
      stack &&
      stackDelivery(
        storage,
        stack,
        now,
        BUILD_EVIDENCE_DELIVERY,
        BUILD_EVIDENCE.map((commit) => commit.sha)
      );
    this.ctx.storage.transactionSync(() => {
      // A delayed attempt cannot replace a newer observation.
      if (!owns()) return;
      // A walk with pages left made progress; the snapshot waits for its end.
      if (snapshot) storage.put('snapshot', snapshot);
      if (stack) {
        storage.put('stack', stack);
        storage.put('delivery', delivery);
      }
      storage.put('attempt', {
        slot,
        failures: deferred ? attempt.failures - 1 : 0,
      });
    });
  }
}
