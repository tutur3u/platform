import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import { mergeFeedRows } from './model';

const PREVIEW_ROWS = 12;
const WAIT_MS = 800;
/** Stays below the Worker request extension limit, including queued reads. */
export const SCAN_BUDGET_MS = 22_000;
const MAX_TIMING_HEADER = 6000;

export type FeedProgress = (
  source: 'coordinator' | 'cloudflare',
  rows: DeploymentRow[]
) => void;

const preview = (feed: DeploymentFeed): DeploymentFeed => ({
  ...feed,
  rows: feed.rows.slice(0, PREVIEW_ROWS),
});

/**
 * A presentation hint for the unfiltered first page only. It never feeds
 * cursors, filters, counts, the timeline, release actions or the snapshot
 * cache. Callers authorize the viewer first and pass only that viewer's
 * snapshot.
 */
export async function initialFeed(
  cached: DeploymentFeed | undefined,
  load: (progress: FeedProgress) => Promise<DeploymentFeed>,
  defer: (work: Promise<unknown>) => void
): Promise<DeploymentFeed | undefined> {
  if (cached?.rows.length) return preview(cached);
  const arrived = {
    coordinator: [] as DeploymentRow[],
    cloudflare: [] as DeploymentRow[],
  };
  let waiting = true;
  let enough!: () => void;
  const ready = new Promise<void>((resolve) => {
    enough = resolve;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WAIT_MS);
  });
  try {
    const work = load((source, rows) => {
      if (!waiting || !rows.length) return;
      arrived[source].push(...rows);
      if (
        arrived.coordinator.length + arrived.cloudflare.length >=
        PREVIEW_ROWS
      )
        enough();
    }).catch(() => undefined);
    const result = await Promise.race([work, ready, timeout]);
    if (result) return result.rows.length ? preview(result) : undefined;
    defer(work);
    // The same merge as the full feed, so a recorded deployment and its
    // Worker version appear once.
    const rows = mergeFeedRows({ ...arrived, runs: [] })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, PREVIEW_ROWS);
    if (!rows.length) return undefined;
    return {
      generatedAt: new Date().toISOString(),
      rows,
      sources: {
        coordinator: 'partial',
        cloudflare: 'partial',
        github: 'partial',
      },
      unrecorded: 0,
      commitsPending: 0,
      sourceErrors: {},
    };
  } finally {
    waiting = false;
    clearTimeout(timer);
  }
}

type Provider = 'coordinator' | 'cloudflare' | 'github';
const timingByFeed = new WeakMap<DeploymentFeed, string>();

/** The Server-Timing value recorded for a feed snapshot, if any. */
export function feedTiming(feed: DeploymentFeed) {
  return timingByFeed.get(feed);
}

/**
 * Measures upstream response latency only: provider name and milliseconds,
 * never a URL, identifier, actor or error text. With a finite budget, every
 * read of one scan shares a single deadline.
 */
export function providerTimings(budgetMs = Number.POSITIVE_INFINITY) {
  const until = Date.now() + budgetMs;
  const deadline = Number.isFinite(budgetMs)
    ? AbortSignal.timeout(budgetMs)
    : undefined;
  const values: string[] = [];
  let length = 0;
  async function measure<T>(
    provider: Provider,
    read: () => Promise<T>
  ): Promise<T> {
    const start = Date.now();
    try {
      return await read();
    } finally {
      const value = `${provider};dur=${Math.max(0, Date.now() - start)}`;
      if (length + value.length + 2 <= MAX_TIMING_HEADER) {
        values.push(value);
        length += value.length + 2;
      }
    }
  }
  const header = () => values.join(', ');
  return {
    measure,
    header,
    record(feed: DeploymentFeed) {
      timingByFeed.set(feed, header());
    },
    fetcher: (provider: Provider) =>
      ((input: RequestInfo | URL, init?: RequestInit) => {
        if (deadline?.aborted || Date.now() >= until)
          return Promise.reject(new Error('Deployment scan expired'));
        const signal =
          deadline && init?.signal
            ? AbortSignal.any([deadline, init.signal])
            : (deadline ?? init?.signal);
        return measure(provider, () => fetch(input, { ...init, signal }));
      }) as typeof fetch,
  };
}
