import { DurableObject } from 'cloudflare:workers';
import { reserveRefresh, type Attempt } from './activity-fence';
import {
  GitHubRateLimited,
  observeActivity,
  type RoadmapObservation,
} from './activity-refresh';

export interface RoadmapEnv {
  ROADMAP_ACTIVITY?: DurableObjectNamespace<RoadmapActivity>;
  ROADMAP_REFRESH_ENABLED?: string;
}

export type StoredRoadmapObservation = Omit<RoadmapObservation, 'roadmap'> &
  Partial<Pick<RoadmapObservation, 'roadmap'>>;

export class RoadmapActivity extends DurableObject<RoadmapEnv> {
  async readSnapshot(): Promise<string | null> {
    const snapshot = await this.read();
    return snapshot ? JSON.stringify(snapshot) : null;
  }

  private async read() {
    return this.ctx.storage.get<StoredRoadmapObservation>('snapshot');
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
    const previous = await this.read();
    const owns = () => storage.get<Attempt>('attempt')?.slot === slot;
    let snapshot: RoadmapObservation | null;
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
        storage.put('attempt', { slot, failures: attempt.failures - 1 });
        console.warn(JSON.stringify({ event: 'roadmap.refresh.deferred' }));
        return;
      }
      throw error;
    }
    this.ctx.storage.transactionSync(() => {
      // A delayed attempt cannot replace a newer observation.
      if (!owns()) return;
      // A walk with pages left made progress; the snapshot waits for its end.
      if (snapshot) storage.put('snapshot', snapshot);
      storage.put('attempt', { slot, failures: 0 });
    });
  }
}
