import type {
  DeploymentFeed,
  DeploymentSourceState,
} from '@tuturuuu/internal-api/infrastructure';

const degraded = (state: DeploymentSourceState) =>
  state === 'partial' || state === 'unavailable';

/** True when any provider read of this scan was incomplete. */
export const isDegraded = (feed: DeploymentFeed) =>
  Object.values(feed.sources).some(degraded);

/**
 * Apply only within one viewer's snapshots. Every row the new scan read wins,
 * so status changes and new deployments always show. Rows from a provider
 * that the new scan read only partly are kept from the previous complete
 * snapshot when the new scan lacks them, so paging does not shrink silently.
 * The caller decides how long the previous snapshot may lend rows.
 */
export function retainFuller(
  previous: DeploymentFeed | undefined,
  next: DeploymentFeed
): DeploymentFeed {
  if (!previous?.rows.length || !isDegraded(next)) return next;
  const missing = new Set(
    Object.entries(next.sources).flatMap(([source, state]) =>
      degraded(state) ? [source] : []
    )
  );
  const seen = new Set(next.rows.map((row) => row.id));
  const kept = previous.rows.filter(
    (row) => missing.has(row.source) && !seen.has(row.id)
  );
  if (!kept.length) return next;
  return {
    ...next,
    rows: [...next.rows, ...kept].sort((a, b) => b.createdAt - a.createdAt),
  };
}
