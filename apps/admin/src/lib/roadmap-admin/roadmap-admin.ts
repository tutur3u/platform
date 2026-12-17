/**
 * The staff view of the public roadmap: every curated deliverable with its
 * evidence-derived status (the roadmap's own rules in
 * @tuturuuu/roadmap-core/live/status.ts), the pull requests and authors
 * behind it, what its app serves in production, and why merged work is not
 * live yet. Framework-free and pure: GitHub facts and the production status
 * snapshot are passed in.
 */
import {
  type Deliverable,
  deriveTracks,
  indexLiveData,
  type Status,
  statuses,
  type Track,
} from '@tuturuuu/roadmap-core/live/status.ts';
import {
  DEPLOY_PATHS,
  type DeployPath,
} from '../production-status/deploy-paths';
import type {
  ProductionStatusSnapshot,
  ProjectStatus,
} from '../production-status/aggregate';
import type { GitHubFacts, PullFact } from './github-facts';

/** Roadmap app keys whose production project has another id. */
const APP_PROJECT: Readonly<Record<string, string>> = {
  web: 'web-dashboard',
};

export type RoadmapFilter = 'attention' | 'all' | Status;

export const ROADMAP_FILTERS: readonly RoadmapFilter[] = [
  'attention',
  'all',
  ...statuses,
];

/** Statuses that need someone: merged-but-not-live and open work. */
const ATTENTION: ReadonlySet<Status> = new Set([
  'waiting_for_prod_sync',
  'waiting_for_merge',
  'in_progress',
]);

export function parseRoadmapFilter(value: unknown): RoadmapFilter {
  const raw = Array.isArray(value) ? value[0] : value;
  return ROADMAP_FILTERS.includes(raw as RoadmapFilter)
    ? (raw as RoadmapFilter)
    : 'attention';
}

export type Blocker =
  /** Merged, and the app's publisher is held, manual, missing or unproven. */
  | { kind: 'deploy_path'; path: DeployPath }
  /** Merged, and the app's production build predates the merge. */
  | { kind: 'not_deployed' }
  /** Merged, and nothing public proves the deploy (commit-cited, mobile). */
  | { kind: 'deploy_unverified' }
  | { kind: 'draft' }
  | { kind: 'awaiting_review' };

export interface RoadmapRow {
  id: string;
  title: string;
  titleVi: string | null;
  trackId: string;
  trackName: string;
  milestoneTitle: string;
  status: Status;
  shippedAt: string | null;
  prs: PullFact[];
  commits: string[];
  app: string | null;
  project: ProjectStatus | null;
  blocker: Blocker | null;
}

export interface RoadmapTrackView {
  id: string;
  name: string;
  counts: Record<Status, number>;
  total: number;
  rows: RoadmapRow[];
}

export interface RoadmapAdminView {
  facts: GitHubFacts['state'];
  factsReason: 'no_token' | 'request_failed' | null;
  totals: Record<Status, number>;
  total: number;
  attention: number;
  blocked: number;
  /** Live rows whose last merge is in the last 7 days. */
  shippedLast7Days: number;
  tracks: RoadmapTrackView[];
}

const DAY_MS = 86_400_000;
/** Publishers that ship merged work without anyone acting. */
const AUTOMATIC: ReadonlySet<string> = new Set(['planner', 'wave1']);

const ORDER: Record<Status, number> = {
  waiting_for_prod_sync: 0,
  waiting_for_merge: 1,
  in_progress: 2,
  planned: 3,
  live: 4,
};

function commitAt(
  project: ProjectStatus,
  snapshot: ProductionStatusSnapshot
): string | null {
  switch (project.drift.kind) {
    case 'current':
      return snapshot.main?.at ?? null;
    case 'on_pin':
      return snapshot.pin?.at ?? null;
    case 'behind':
      return project.drift.commitAt;
    default:
      return null;
  }
}

export function blockerFor(
  deliverable: Pick<Deliverable, 'app' | 'commits'>,
  status: Status,
  prs: readonly PullFact[],
  project: ProjectStatus | null
): Blocker | null {
  if (status === 'waiting_for_prod_sync') {
    if (deliverable.commits?.length || !deliverable.app || !project)
      return { kind: 'deploy_unverified' };
    const path = DEPLOY_PATHS[project.id];
    if (path && !AUTOMATIC.has(path.category))
      return { kind: 'deploy_path', path };
    return project.probe.state === 'live'
      ? { kind: 'not_deployed' }
      : { kind: 'deploy_unverified' };
  }
  if (status === 'in_progress') {
    const open = prs.filter((pr) => pr.state === 'open');
    if (open.some((pr) => pr.draft)) return { kind: 'draft' };
    if (open.length) return { kind: 'awaiting_review' };
  }
  return null;
}

export function buildRoadmapAdminView(input: {
  tracks: readonly Track[];
  facts: GitHubFacts;
  production: ProductionStatusSnapshot;
  now: Date;
}): RoadmapAdminView {
  const { facts, production } = input;
  const pulls = facts.state === 'ok' ? facts.pulls : [];
  const projects = new Map(production.projects.map((p) => [p.id, p]));
  const projectFor = (app: string | null) =>
    app ? (projects.get(APP_PROJECT[app] ?? app) ?? null) : null;

  const appKeys = new Set(
    input.tracks.flatMap((track) =>
      track.milestones.flatMap((m) => m.deliverables.map((d) => d.app))
    )
  );
  const hosts = [...appKeys].flatMap((app) => {
    const project = projectFor(app);
    if (!app || !project || project.probe.state !== 'live') return [];
    return [
      {
        app,
        platform: 'workers' as const,
        commit: project.probe.sha,
        commitAt: commitAt(project, production),
        behindBy: project.drift.kind === 'behind' ? project.drift.commits : 0,
      },
    ];
  });
  const index = indexLiveData(
    {
      schema: 1,
      generatedAt: input.now.toISOString(),
      source: 'live',
      main: production.main
        ? { sha: production.main.sha, at: production.main.at ?? '' }
        : null,
      prs: pulls.map((pull) => ({
        number: pull.number,
        title: pull.title,
        state: pull.state,
        draft: pull.draft,
        approved: pull.approved,
        mergedAt: pull.mergedAt,
      })),
      hosts,
    },
    facts.state === 'ok' ? facts.commits : []
  );
  const pullByNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  const derived = deriveTracks(input.tracks, index);
  const since = input.now.getTime() - 7 * DAY_MS;

  const tracks: RoadmapTrackView[] = derived.map((track) => {
    const rows: RoadmapRow[] = track.milestones.flatMap((milestone) =>
      milestone.deliverables.map((deliverable) => {
        const prs = deliverable.prs.flatMap((number) => {
          const pull = pullByNumber.get(number);
          return pull ? [pull] : [];
        });
        const project = projectFor(deliverable.app);
        return {
          id: deliverable.id,
          title: deliverable.title,
          titleVi: deliverable.titleVi ?? null,
          trackId: track.id,
          trackName: track.name,
          milestoneTitle: milestone.title,
          status: deliverable.state.status,
          shippedAt: deliverable.state.shippedAt,
          prs,
          commits: deliverable.commits ?? [],
          app: deliverable.app,
          project,
          blocker: blockerFor(
            deliverable,
            deliverable.state.status,
            prs,
            project
          ),
        };
      })
    );
    rows.sort(
      (a, b) =>
        ORDER[a.status] - ORDER[b.status] ||
        (b.shippedAt ?? '').localeCompare(a.shippedAt ?? '')
    );
    const counts = Object.fromEntries(
      statuses.map((status) => [
        status,
        rows.filter((row) => row.status === status).length,
      ])
    ) as Record<Status, number>;
    return { id: track.id, name: track.name, counts, total: rows.length, rows };
  });

  const rows = tracks.flatMap((track) => track.rows);
  const totals = Object.fromEntries(
    statuses.map((status) => [
      status,
      rows.filter((row) => row.status === status).length,
    ])
  ) as Record<Status, number>;
  return {
    facts: facts.state,
    factsReason: facts.state === 'unavailable' ? facts.reason : null,
    totals,
    total: rows.length,
    attention: rows.filter((row) => ATTENTION.has(row.status)).length,
    blocked: rows.filter(
      (row) =>
        row.blocker?.kind === 'deploy_path' ||
        row.blocker?.kind === 'not_deployed'
    ).length,
    shippedLast7Days: rows.filter(
      (row) =>
        row.status === 'live' &&
        row.shippedAt &&
        Date.parse(row.shippedAt) >= since
    ).length,
    tracks,
  };
}

export function filterRows(
  rows: readonly RoadmapRow[],
  filter: RoadmapFilter
): RoadmapRow[] {
  if (filter === 'all') return [...rows];
  if (filter === 'attention')
    return rows.filter((row) => ATTENTION.has(row.status));
  return rows.filter((row) => row.status === filter);
}
