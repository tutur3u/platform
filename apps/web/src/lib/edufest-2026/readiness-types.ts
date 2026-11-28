/**
 * EduFest 2026 demo readiness: types and pure helpers. The data lives in
 * readiness-data.ts and is rendered only behind the staff gate
 * (staff-access.ts); nothing here is part of the public roadmap page.
 */

export const READINESS_STATUSES = [
  'ready',
  'at_risk',
  'pending_fix',
  'new_feature',
] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];

export const SEGMENTS = [
  's0',
  's1',
  's2',
  's3',
  's4',
  's5',
  's6',
  's7',
] as const;
export type Segment = (typeof SEGMENTS)[number];

export const PRODUCTS = [
  'upskii',
  'meet',
  'mira',
  'tasks',
  'booth',
  'platform',
] as const;
export type DemoProduct = (typeof PRODUCTS)[number];

export type Localized = { en: string; vi: string };

/** Only public links: GitHub PRs, issues and runs, or public product URLs. */
export type Evidence = { label: string; url: string };

export type DemoReadiness = {
  id: string;
  /** The run-of-show step that shows it; null for side demos. */
  segment: Segment | null;
  product: DemoProduct;
  feature: Localized;
  status: ReadinessStatus;
  /** A team or lane name, never a person. */
  ownerLane: string;
  /** ISO 8601 with offset, the latest signed-in check on production. */
  lastVerifiedAt: string;
  evidence: readonly Evidence[];
  blocker: Localized | null;
  fallback: Localized;
};

/** A check older than this reads as "Re-check due". */
export const STALE_AFTER_HOURS = 24;

const HOUR_MS = 3_600_000;

export function hoursSince(iso: string, now: number): number {
  return (now - Date.parse(iso)) / HOUR_MS;
}

export function isStale(
  item: Pick<DemoReadiness, 'lastVerifiedAt'>,
  now: number
) {
  return hoursSince(item.lastVerifiedAt, now) >= STALE_AFTER_HOURS;
}

export function countByStatus(items: readonly DemoReadiness[]) {
  const counts = Object.fromEntries(
    READINESS_STATUSES.map((status) => [status, 0])
  ) as Record<ReadinessStatus, number>;
  for (const item of items) counts[item.status] += 1;
  return counts;
}

const SEVERITY: Record<ReadinessStatus, number> = {
  pending_fix: 0,
  at_risk: 1,
  new_feature: 2,
  ready: 3,
};

/** Run-of-show order; within a step the most urgent first; side demos last. */
export function sortReadiness(items: readonly DemoReadiness[]) {
  const segmentRank = (segment: Segment | null) =>
    segment === null ? SEGMENTS.length : SEGMENTS.indexOf(segment);
  return [...items].sort(
    (a, b) =>
      segmentRank(a.segment) - segmentRank(b.segment) ||
      SEVERITY[a.status] - SEVERITY[b.status] ||
      a.id.localeCompare(b.id)
  );
}

/** The newest check across every item, for the board's "updated" line. */
export function latestCheck(items: readonly DemoReadiness[]): string | null {
  let latest: string | null = null;
  for (const item of items)
    if (!latest || Date.parse(item.lastVerifiedAt) > Date.parse(latest))
      latest = item.lastVerifiedAt;
  return latest;
}
