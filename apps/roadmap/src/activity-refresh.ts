import { BUILD_ACTIVITY } from '@tuturuuu/roadmap-core/insights/build-activity.ts';
import { HISTORY_TRACKS } from '@tuturuuu/roadmap-core/content/track-names.ts';
import {
  commitWindow,
  type CommitWindow,
} from '@tuturuuu/roadmap-core/insights/commits.ts';
import {
  assembleLiveData,
  fetchMain,
  fetchPullFacts,
} from '@tuturuuu/roadmap-core/live/github.ts';
import { localDay } from '@tuturuuu/roadmap-core/live/feed.ts';

import {
  advanceLedger,
  LEDGER_PAGE_BUDGET,
  type LedgerContext,
  pruneLedger,
  readLedger,
  windowStart,
} from './activity-ledger.ts';
import { conditionalReads } from './github-conditional.ts';
import { githubRateLimit } from './github-rate-limit.ts';
import {
  buildRoadmapSnapshot,
  DAY_MS as DAY,
  ROADMAP_DAYS,
  type RoadmapSnapshot,
} from './roadmap-snapshot.ts';

/** A GitHub reply that reports an exhausted quota: no fault in the run. */
export class GitHubRateLimited extends Error {}

function rateLimited(response: Response) {
  if (response.status === 429) return true;
  return (
    response.status === 403 &&
    (response.headers.get('x-ratelimit-remaining') === '0' ||
      response.headers.has('retry-after'))
  );
}

/**
 * Advances the commit ledger and, once it reaches main's head, returns one
 * observation for the thirty-day window. Returns null while a resumable walk
 * still has pages left, so the stored snapshot stays as it is.
 */
export async function observeActivity(
  now: number,
  previousDeploys: RoadmapSnapshot['deploys'] | undefined,
  ledger: LedgerContext,
  fetcher: typeof fetch = fetch,
  budget = LEDGER_PAGE_BUDGET
) {
  const reads = conditionalReads(ledger);
  const github = async (url: string, init?: RequestInit) => {
    let response: Response | undefined;
    try {
      response = await fetcher(url, {
        ...init,
        // Workers reject `redirect: 'error'` with a TypeError before sending.
        // A manual redirect stays unfollowed and fails the `ok` check.
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'tuturuuu-roadmap',
          ...reads.headers(url),
        },
      });
      if (rateLimited(response)) throw new GitHubRateLimited('GitHub quota');
      return await reads.settle(url, response);
    } finally {
      const expectedResource = url.startsWith('https://api.github.com/search/')
        ? 'search'
        : 'core';
      console.info(
        JSON.stringify(
          githubRateLimit(expectedResource, response, new Date().toISOString())
        )
      );
    }
  };
  const main = await fetchMain(github);
  if (!main) throw new Error('Main observation unavailable');
  const since = windowStart(now, ROADMAP_DAYS);
  const { complete } = await advanceLedger(
    ledger,
    github,
    main.sha,
    since,
    budget
  );
  if (!complete) {
    console.info(JSON.stringify({ event: 'roadmap.refresh.walk_incomplete' }));
    return null;
  }
  const fromDay = localDay(since);
  pruneLedger(ledger.store, fromDay);
  const { facts, parentsBySha } = readLedger(ledger.store, fromDay);
  let mergedComplete = false;
  const prs = await fetchPullFacts(github, now, {
    days: 8,
    openPages: 1,
    mergedPages: 4,
    onMergedComplete: (value) => {
      mergedComplete = value;
    },
  });
  // Main merges more pull requests in a week than the capped search lists, so
  // a capped list is a lower bound for the per-product counts, not a fault.
  if (!mergedComplete)
    console.warn(JSON.stringify({ event: 'roadmap.refresh.merged_capped' }));
  reads.prune();
  const window = commitWindow(facts, {
    now,
    days: ROADMAP_DAYS,
    trackIds: HISTORY_TRACKS,
    production: null,
  });
  const from = new Date(Date.parse(window.to) - 6 * DAY)
    .toISOString()
    .slice(0, 10);
  const commits: CommitWindow = {
    ...window,
    from,
    days: window.days.filter(([day]) => day >= from),
    products: window.products.filter(([day]) => day >= from),
  };
  return {
    live: assembleLiveData({ now, source: 'live', main, prs, hosts: [] }),
    commits,
    roadmap: buildRoadmapSnapshot({
      now,
      window,
      facts,
      prs,
      // This walk reads GitHub only. The page takes Web's production commit
      // from the hourly stack probe (src/pulse/pulse-production.ts).
      deployed: null,
      previousDeploys: previousDeploys ?? [],
      buildDeploys: BUILD_ACTIVITY.deploys,
      parentsBySha,
    }),
  };
}

export type RoadmapObservation = NonNullable<
  Awaited<ReturnType<typeof observeActivity>>
>;
