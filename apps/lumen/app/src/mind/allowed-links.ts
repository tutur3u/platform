import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import type { ReviewService } from '../review/service';
import type { Timeline } from './events';
import type { MindSettings } from './types';

/** Links records that belong together, as far as the user lets Lumen do it without asking. */
export class AllowedLinks {
  constructor(
    private readonly store: Store, private readonly review: ReviewService, private readonly timeline: Timeline,
    private readonly settings: () => MindSettings, private readonly logger?: Logger
  ) {}

  /** What the links are worked out from. While it stays the same, there is nothing new to link. */
  version() {
    const row = this.store.db.query(`SELECT (SELECT coalesce(max(updated_at), 0) || ':' || count(*) FROM records) || '|' ||
      (SELECT coalesce(max(updated_at), 0) || ':' || count(*) FROM record_relationships) || '|' ||
      (SELECT coalesce(max(created_at), 0) || ':' || count(*) FROM mind_ideas WHERE state = 'open') AS value`).get() as { value: string };
    return `${row.value}|${this.settings().autonomy}`;
  }

  /** Makes the links the user lets it make without asking. Each one is on the timeline and can be undone. */
  connect(run: string) {
    const { autonomy } = this.settings();
    if (autonomy === 'ask') return 0;
    const items = this.review.report().items.filter((item) => item.kind === 'connect' && (autonomy === 'all' || item.confidence === 'clear') && !this.review.unsure(item));
    // A link nobody can find on the timeline could not be undone from it, so both are saved or neither is.
    return this.store.db.transaction(() => {
      const made = this.review.link(items, 'autopilot');
      for (const link of made) this.timeline.add({ kind: 'linked', sourceId: run, recordId: link.sourceId, otherId: link.targetId, relationshipId: link.id, detail: link.label });
      return made.length;
    })();
  }

  /** The same for a run the user started, whose suggestions are saved whether or not linking works. */
  settle(run: string) {
    if (!this.settings().running) return;
    try { this.connect(run); } catch (error) {
      const code = error instanceof LumenError ? error.code : 'internal_error';
      this.logger?.log('error', 'app', 'autopilot', 'Could not link suggestions', { code });
      this.timeline.add({ kind: 'error', sourceId: run, detail: code });
    }
  }
}
