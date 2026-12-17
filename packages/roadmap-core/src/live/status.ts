import type { StackObservation } from '../tech-stack.ts';
import {
  type Delivery,
  oldest,
  type Serving,
  servingIndex,
} from './delivery.ts';
import type { CommitEvidence } from './evidence.ts';
import { checkCurrent, type PublicCheck } from './manual-checks.ts';
import type { HostFact, LiveData, PrFact } from './model.ts';

export const statuses = [
  'live',
  'waiting_for_prod_sync',
  'waiting_for_merge',
  'in_progress',
  'planned',
] as const;
export type Status = (typeof statuses)[number];

export type Deliverable = {
  id: string;
  title: string;
  /** The Vietnamese title, where one is curated; English otherwise. */
  titleVi?: string;
  /** Public PRs in tutur3u/platform that deliver this item. */
  prs: number[];
  /**
   * Full SHAs of commits on main that deliver it, for work that landed
   * without a pull request. They prove the merge once the build found every
   * one on main, and the deploy once the app's live version contains them.
   */
  commits?: string[];
  /** Deployed surface whose production build must contain the merge. */
  app: string | null;
  /** More apps that must contain it too, for work shipped across several. */
  alsoIn?: string[];
  /**
   * The gateway family that serves the item, when Web serves it from one
   * alone: cited commits are then looked up in that family's version, not in
   * all six. Set it only for addresses the gateway gives to that family.
   */
  webFamily?: 'public-auth';
  /** Shown only while no PR evidence exists. Never `live`: that needs proof. */
  fallback: 'planned' | 'in_progress';
  /**
   * A move, live only while the app's public probe shows it: served from
   * Workers, or answering at its tuturuuu.com path. The probe is the proof:
   * the gateway makes the move, so the app's own version may not contain it.
   */
  requires?: 'workers' | 'path';
  /** Not switched on for every workspace: never live, and the row says so. */
  access?: 'selected';
  /**
   * Part of the work is not on main yet: a release of the cited commits alone
   * is never live. Cite the rest and drop the mark once it lands.
   */
  partial?: true;
};

export type Milestone = {
  id: string;
  title: string;
  titleVi?: string;
  summary?: string;
  /** The Vietnamese summary; English is shown when it is missing. */
  summaryVi?: string;
  deliverables: Deliverable[];
};

export type Track = {
  id: string;
  name: string;
  summary: string;
  summaryVi?: string;
  milestones: Milestone[];
};

export type DeliverableState = {
  status: Status;
  /** Latest merge time once every delivering PR is merged. */
  shippedAt: string | null;
  /** Merged, but the deploy cannot be observed publicly. */
  unverifiedDeploy: boolean;
  /** Latest merge time of deployed work not every workspace can open. */
  openedAt?: string;
  prs: PrFact[];
};

/** What production serves, and which cited commits each version lacks. */
export type DeliveryFacts = {
  stacks?: readonly (StackObservation | null)[];
  deliveries?: readonly (Delivery | null)[];
  /** Releases checked by hand (live/manual-checks.ts). */
  checks?: readonly PublicCheck[];
  /**
   * The reader's clock, which checks are judged by. Without it none counts:
   * a snapshot's own time never moves, so a check would never expire.
   */
  now?: number;
};

/** Every version any observation names for `app`, even ones that disagree. */
function reported(
  app: string,
  data: LiveData,
  stacks: readonly (StackObservation | null)[]
) {
  const hosts = data.hosts.filter((host) => host.app === app);
  const probed = stacks
    .flatMap((stack) => stack?.apps ?? [])
    .filter((entry) => entry.id === app);
  return [...hosts, ...probed]
    .map(({ commit }) => commit)
    .filter((commit): commit is string => commit !== null);
}

export function indexLiveData(
  data: LiveData,
  evidence: readonly CommitEvidence[] = [],
  { stacks = [], deliveries = [], checks = [], now }: DeliveryFacts = {}
) {
  const behind = new Map(
    deliveries.flatMap((delivery) =>
      Object.entries(delivery?.behind ?? {}).map(
        ([sha, commits]) => [sha, new Set(commits)] as const
      )
    )
  );
  const serving = new Map<string, Serving>(
    data.hosts.map((host) => [
      host.app,
      {
        platform: host.platform,
        commits: host.commit ? [host.commit] : [],
        commitAt: host.commitAt,
        atPath: false,
        checkedAt: data.generatedAt,
      },
    ])
  );
  // The stack probes cover every app and read dates from git, so they win
  // over the GitHub compares, which a rate limit can leave without a date.
  for (const [app, observed] of servingIndex(stacks)) {
    const host = serving.get(app);
    const [compared] = host?.commits ?? [];
    // A compare read after the probe may have seen a later release or a
    // rollback, so the app must satisfy both versions until the next probe.
    // One build stamps both reads with one time, so a tie counts as later.
    // The compare reads Web's api-core family, so it says nothing about
    // `publicAuth`, which stays as probed.
    if (
      compared &&
      !observed.commits.includes(compared) &&
      Date.parse(data.generatedAt) >= Date.parse(observed.checkedAt)
    ) {
      const dates = [observed.commitAt, host?.commitAt ?? null];
      serving.set(app, {
        ...observed,
        commits: observed.commits.length ? [...observed.commits, compared] : [],
        commitAt: oldest(dates),
      });
      continue;
    }
    // A date belongs to one commit: the compare's holds only for its own.
    const same =
      observed.commits.length === 1 && host?.commits[0] === observed.commits[0];
    serving.set(app, {
      ...observed,
      commitAt: observed.commitAt ?? (same ? (host?.commitAt ?? null) : null),
    });
  }
  return {
    prs: new Map(data.prs.map((pr) => [pr.number, pr])),
    serving,
    commits: new Map(evidence.map((commit) => [commit.sha, commit])),
    behind,
    checks: checks.filter(
      (check) =>
        now !== undefined &&
        checkCurrent(check, reported(check.app, data, stacks), now)
    ),
  };
}
export type LiveIndex = ReturnType<typeof indexLiveData>;

export function deployIncludes(
  host: Pick<HostFact, 'commitAt'> | undefined,
  mergedAt: string
) {
  if (!host?.commitAt) return null;
  return Date.parse(host.commitAt) >= Date.parse(mergedAt);
}

/** The versions of `app` that must contain the item; empty if unknown. */
function servingVersions(
  index: LiveIndex,
  app: string,
  webFamily: Deliverable['webFamily']
) {
  const serving = index.serving.get(app);
  if (app !== 'web' || !webFamily) return serving?.commits ?? [];
  return serving?.publicAuth ? [serving.publicAuth] : [];
}

/** Whether every one of `versions` contains `commits`; null if unknown. */
function allContain(index: LiveIndex, versions: string[], commits: string[]) {
  const missing = versions.map((sha) => index.behind.get(sha));
  if (!missing.length || missing.includes(undefined)) return null;
  return missing.every((set) => commits.every((sha) => !set?.has(sha)));
}

/** Whether someone checked the item by hand on the release `app` serves. */
function checkedByHand(
  index: LiveIndex,
  app: string,
  { id, prs, commits = [] }: Deliverable
) {
  // Only a cited commit ties the work to a release: a pull request's merge
  // time cannot show that the release contains it.
  if (prs.length || !commits.length) return false;
  return index.checks.some((check) => {
    // A release this build could not find, or one without the work, proves
    // nothing.
    const behind = index.behind.get(check.release);
    return (
      check.item === id &&
      check.app === app &&
      behind !== undefined &&
      commits.every((sha) => !behind.has(sha))
    );
  });
}

/** Whether production has the merged work; null while nothing can tell. */
function deployed(
  deliverable: Deliverable,
  index: LiveIndex,
  mergedAt: string | null
): boolean | null {
  const { app, alsoIn = [], requires, commits = [], webFamily } = deliverable;
  // A merged pull request with no deploy target has nothing left to ship. A
  // commit must name the app that serves it.
  if (!app) return commits.length ? null : true;
  const answers = [app, ...alsoIn].map((name) => {
    const serving = index.serving.get(name);
    if (requires) {
      if (!serving || serving.platform === 'unknown') return null;
      if (requires === 'path') return serving.atPath;
      // Web names Workers once one gateway family answers from there; the
      // move is done when every family reports its build.
      if (name === 'web' && !serving.commits.length) return null;
      return serving.platform === 'workers';
    }
    const prs = mergedAt ? deployIncludes(serving, mergedAt) : true;
    const cited = commits.length
      ? allContain(index, servingVersions(index, name, webFamily), commits)
      : true;
    if (prs === false || cited === false) return false;
    if (prs && cited) return true;
    return checkedByHand(index, name, deliverable) ? true : null;
  });
  if (answers.includes(false)) return false;
  return answers.includes(null) ? null : true;
}

/**
 * Status comes only from evidence:
 * - live: everything merged and production has it. A pull request is in an
 *   app whose deployed commit is at or after the merge; a cited commit is in
 *   one whose deployed commit contains it (live/delivery.ts). An app whose
 *   version cannot be read needs a manual check (live/manual-checks.ts);
 * - waiting_for_prod_sync: merged, deploy not observed yet;
 * - waiting_for_merge: every unmerged PR is open, ready and approved;
 * - in_progress: any other open PR, or deployed work that not every
 *   workspace can open;
 * - otherwise the curated fallback (planned or in progress), never live.
 *
 * A cited commit the build did not find on main, or a cited pull request that
 * closed unmerged or could not be read, is missing evidence and the item keeps
 * its fallback.
 */
export function deriveDeliverable(
  deliverable: Deliverable,
  index: LiveIndex
): DeliverableState {
  const prs = deliverable.prs
    .map((number) => index.prs.get(number))
    .filter((pr): pr is PrFact => Boolean(pr));
  const cited = deliverable.commits ?? [];
  const commits = cited
    .map((sha) => index.commits.get(sha))
    .filter((commit): commit is CommitEvidence => Boolean(commit));
  const fallback = {
    status: deliverable.fallback,
    shippedAt: null,
    unverifiedDeploy: false,
    prs,
  };
  const open = prs.filter((pr) => pr.state === 'open');
  if (open.length) {
    const ready = open.every((pr) => !pr.draft && pr.approved);
    return { ...fallback, status: ready ? 'waiting_for_merge' : 'in_progress' };
  }
  const merged = prs.filter((pr) => pr.state === 'merged');
  if (merged.length < deliverable.prs.length) return fallback;
  if (commits.length < cited.length) return fallback;
  if (!merged.length && !commits.length) return fallback;
  const latest = (times: string[]) => times.sort().at(-1) ?? null;
  const mergedAt = latest(merged.map((pr) => pr.mergedAt as string));
  const shippedAt = latest([
    ...(mergedAt ? [mergedAt] : []),
    ...commits.map((commit) => commit.at),
  ]) as string;
  const delivered = deployed(deliverable, index, mergedAt);
  const included = deliverable.partial && delivered ? false : delivered;
  if (included && deliverable.access === 'selected')
    return { ...fallback, status: 'in_progress', openedAt: shippedAt };
  return {
    status: included ? 'live' : 'waiting_for_prod_sync',
    shippedAt,
    unverifiedDeploy: included === null,
    prs,
  };
}

export type NoteKind =
  | 'live'
  | 'selected'
  | 'unverified'
  | 'nextRelease'
  | 'notOnWorkers'
  | 'notAtPath'
  | 'awaitingDeploy';

/** Which note a merged deliverable shows; null before any merge. */
export function noteKind(
  deliverable: Pick<Deliverable, 'app' | 'requires'>,
  state: Pick<
    DeliverableState,
    'status' | 'shippedAt' | 'unverifiedDeploy' | 'openedAt'
  >
): NoteKind | null {
  if (state.openedAt) return 'selected';
  if (!state.shippedAt) return null;
  if (state.status === 'live') return 'live';
  if (deliverable.app === 'mobile') return 'nextRelease';
  if (state.unverifiedDeploy) return 'unverified';
  if (deliverable.requires === 'workers') return 'notOnWorkers';
  if (deliverable.requires === 'path') return 'notAtPath';
  return 'awaitingDeploy';
}

export function deriveTracks(tracks: readonly Track[], index: LiveIndex) {
  return tracks.map((track) => {
    const milestones = track.milestones.map((milestone) => {
      const deliverables = milestone.deliverables.map((deliverable) => ({
        ...deliverable,
        state: deriveDeliverable(deliverable, index),
      }));
      return {
        ...milestone,
        deliverables,
        counts: countStatuses(deliverables),
      };
    });
    const all = milestones.flatMap((milestone) => milestone.deliverables);
    return {
      ...track,
      milestones,
      counts: countStatuses(all),
      total: all.length,
    };
  });
}
export type DerivedTrack = ReturnType<typeof deriveTracks>[number];

export function countStatuses(
  items: readonly { state: DeliverableState }[]
): Record<Status, number> {
  const counts = Object.fromEntries(statuses.map((s) => [s, 0])) as Record<
    Status,
    number
  >;
  for (const item of items) counts[item.state.status] += 1;
  return counts;
}

/** Share of deliverables shipped. Only live work counts as shipped. */
export function shippedShare(counts: Record<Status, number>) {
  const total = statuses.reduce((sum, s) => sum + counts[s], 0);
  if (!total) return 0;
  return counts.live / total;
}
