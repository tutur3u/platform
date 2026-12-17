import {
  BUILD_STACK_LIVE,
  BUILD_TECH_STACK,
} from '@tuturuuu/roadmap-core/build-tech-stack.ts';
import type {
  AppTechStack,
  StackObservation,
} from '@tuturuuu/roadmap-core/tech-stack.ts';
import type { ProbeFetch } from '@tuturuuu/roadmap-core/live/host-probe.ts';
import {
  type CommitDistance,
  indexCommitLedger,
  probeStack,
} from '@tuturuuu/roadmap-core/live/stack-probe.ts';
import type { CommitFact } from '@tuturuuu/roadmap-core/insights/commits.ts';

const SHA = /^[a-f0-9]{40}$/;

type MainCommit = { sha: string; at: string };

/**
 * The newest main commit among the recorded ones, for a run that reads none
 * from GitHub. Every source can be the stale one: a stored observation ages
 * while GitHub refuses reads, and the build's ages between releases.
 */
export function newestMain(
  candidates: readonly (MainCommit | null | undefined)[]
): MainCommit | null {
  let newest: MainCommit | null = null;
  for (const main of candidates) {
    if (!main || !Number.isFinite(Date.parse(main.at))) continue;
    if (!newest || Date.parse(main.at) > Date.parse(newest.at)) newest = main;
  }
  return newest;
}

export type ObserveStackLiveOptions = {
  now: number;
  main: MainCommit | null;
  ledgerFacts: readonly Pick<CommitFact, 'sha' | 'at'>[];
  /** The head the last complete walk reached; nothing is missing below it. */
  ledgerHead: string | null;
  previousStack?: StackObservation | null;
  buildStack?: StackObservation | null;
  apps?: readonly AppTechStack[];
  selfCommit?: string | null;
  selfBuiltAt?: string | null;
  fetcher?: ProbeFetch;
};

/**
 * Runtime hourly stack probe for RoadmapActivity. Uses the DO's 30-day commit
 * ledger and previously observed immutable commit timestamps so zero extra
 * GitHub API calls are made per cron tick.
 */
export async function observeStackLive({
  now,
  main,
  ledgerFacts,
  ledgerHead,
  previousStack = null,
  buildStack = BUILD_STACK_LIVE,
  apps = BUILD_TECH_STACK,
  selfCommit = typeof __ROADMAP_BUILD_SHA__ === 'undefined'
    ? null
    : __ROADMAP_BUILD_SHA__,
  selfBuiltAt = typeof __ROADMAP_BUILD_TIME__ === 'undefined'
    ? null
    : __ROADMAP_BUILD_TIME__,
  fetcher = (url, init) => fetch(url, init),
}: ObserveStackLiveOptions): Promise<StackObservation> {
  const knownCommits = new Map<string, CommitDistance>();
  // Carry forward immutable commit dates from build and prior runtime snapshots
  // so commits older than the 30-day ledger still measure lag accurately.
  for (const snapshot of [buildStack, previousStack]) {
    if (!snapshot || snapshot.mode !== 'probed') continue;
    for (const entry of snapshot.apps) {
      if (entry.commit && entry.commitAt && !knownCommits.has(entry.commit)) {
        knownCommits.set(entry.commit, {
          commitAt: entry.commitAt,
          behindBy: null,
        });
      }
    }
  }
  // Ledger dates override carried ones. Distances are exact only from the head
  // of a complete walk: an unfinished walk stores newer commits with a gap
  // below them, so counting from any other main could skip that gap.
  const ledgerIndex = indexCommitLedger(
    ledgerFacts,
    main && main.sha === ledgerHead ? main.sha : null
  );
  for (const [sha, distance] of ledgerIndex) {
    knownCommits.set(sha, distance);
  }
  return probeStack(apps, {
    fetcher,
    now,
    source: 'runtime',
    main,
    selfCommit: selfCommit && SHA.test(selfCommit) ? selfCommit : null,
    selfBuiltAt,
    skipSelfFetch: true,
    knownCommits,
  });
}
