/**
 * Weekly delivery analytics for the staff roadmap: live deliverables per
 * week of their last merge (throughput) and the median pull request cycle time (opened to
 * merged) for the PRs merged that week. Weeks start Monday 00:00 UTC. Pure.
 */
import type { PullFact } from './github-facts';
import type { RoadmapRow } from './roadmap-admin';

export const ANALYTICS_WEEKS = 12;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export interface WeekPoint {
  /** Monday 00:00 UTC, ISO. */
  weekStart: string;
  shipped: number;
  merged: number;
  /** Median days from opened to merged; null when nothing merged. */
  medianCycleDays: number | null;
}

export interface RoadmapAnalytics {
  weeks: WeekPoint[];
  shipped: number;
  merged: number;
  medianCycleDays: number | null;
}

export function weekStart(time: number): number {
  const date = new Date(time);
  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  return (
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
    day * DAY_MS
  );
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2
      ? (sorted[middle] as number)
      : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  return Math.round(value * 10) / 10;
}

export function buildRoadmapAnalytics(
  rows: readonly RoadmapRow[],
  now: Date,
  weeks = ANALYTICS_WEEKS
): RoadmapAnalytics {
  const current = weekStart(now.getTime());
  const first = current - (weeks - 1) * WEEK_MS;
  const indexOf = (iso: string | null) => {
    if (!iso) return -1;
    const time = Date.parse(iso);
    if (!Number.isFinite(time) || time > now.getTime()) return -1;
    const index = Math.floor((weekStart(time) - first) / WEEK_MS);
    return index >= 0 && index < weeks ? index : -1;
  };

  const shipped = Array.from({ length: weeks }, () => 0);
  for (const row of rows) {
    // Merged work that is not released has a merge time too.
    if (row.status !== 'live') continue;
    const index = indexOf(row.shippedAt);
    if (index >= 0) shipped[index] = (shipped[index] ?? 0) + 1;
  }

  // A pull request can deliver several deliverables; count it once.
  const pulls = new Map<number, PullFact>();
  for (const row of rows) for (const pr of row.prs) pulls.set(pr.number, pr);
  const cycles: number[][] = Array.from({ length: weeks }, () => []);
  for (const pr of pulls.values()) {
    if (pr.state !== 'merged' || !pr.createdAt || !pr.mergedAt) continue;
    const index = indexOf(pr.mergedAt);
    const days = (Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / DAY_MS;
    if (index >= 0 && Number.isFinite(days) && days >= 0)
      cycles[index]?.push(days);
  }

  const points = shipped.map((count, index) => ({
    weekStart: new Date(first + index * WEEK_MS).toISOString(),
    shipped: count,
    merged: cycles[index]?.length ?? 0,
    medianCycleDays: median(cycles[index] ?? []),
  }));
  return {
    weeks: points,
    shipped: points.reduce((sum, point) => sum + point.shipped, 0),
    merged: points.reduce((sum, point) => sum + point.merged, 0),
    medianCycleDays: median(cycles.flat()),
  };
}
