import type {
  DeploymentFeed,
  DeploymentRow,
  DeploymentSourceState,
} from '@tuturuuu/internal-api/infrastructure';

const degraded = (state: DeploymentSourceState) =>
  state === 'partial' || state === 'unavailable';

/** True when any provider read of this scan was incomplete. */
export const isDegraded = (feed: DeploymentFeed) =>
  Object.values(feed.sources).some(degraded);

/** Sources whose own reads list deployments. GitHub is partial whenever a
 * commit lookup fails, which says nothing about missing rows. */
const LENDING = new Set<DeploymentRow['source']>(['coordinator', 'cloudflare']);

/**
 * Apply only within one viewer's snapshots. Every row the new scan read wins,
 * so status changes and new deployments always show. Rows from a listing
 * provider that the new scan read only partly are kept from the previous
 * snapshot when the new scan has no row for the same run or Worker version,
 * so paging does not shrink silently and merged rows never come back twice.
 * The caller decides how long the previous snapshot may lend rows.
 */
export function retainFuller(
  previous: DeploymentFeed | undefined,
  next: DeploymentFeed
): DeploymentFeed {
  if (!previous?.rows.length || !isDegraded(next)) return next;
  const missing = new Set(
    Object.entries(next.sources).flatMap(([source, state]) =>
      degraded(state) && LENDING.has(source as DeploymentRow['source'])
        ? [source]
        : []
    )
  );
  if (!missing.size) return next;
  const ids = new Set(next.rows.map((row) => row.id));
  const runs = new Set(
    next.rows.flatMap((row) => (row.runId == null ? [] : [row.runId]))
  );
  const versions = new Set(
    next.rows.flatMap((row) =>
      row.versionId ? [`${row.app}:${row.versionId}`] : []
    )
  );
  const kept = previous.rows.filter(
    (row) =>
      missing.has(row.source) &&
      !ids.has(row.id) &&
      (row.runId == null || !runs.has(row.runId)) &&
      (!row.versionId || !versions.has(`${row.app}:${row.versionId}`))
  );
  if (!kept.length) return next;
  return {
    ...next,
    rows: [...next.rows, ...kept].sort((a, b) => b.createdAt - a.createdAt),
  };
}
