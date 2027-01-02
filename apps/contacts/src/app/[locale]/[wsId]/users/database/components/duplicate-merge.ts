import type {
  CollisionDetail,
  DuplicateCluster,
  DuplicateUser,
  MergeResult,
} from '@tuturuuu/types/primitives';

export interface MergePair {
  clusterId: number;
  source: DuplicateUser;
  target: DuplicateUser;
}

/** The person to keep: the chosen one while still in the group. */
export function clusterTargetId(
  cluster: DuplicateCluster,
  selectedTargets: Map<number, string>
) {
  const selected = selectedTargets.get(cluster.clusterId);
  return cluster.users.some((user) => user.id === selected)
    ? (selected as string)
    : cluster.suggestedTargetId;
}

/** Both people are linked, each to a different platform account. */
export function areLinkedApart(source?: DuplicateUser, target?: DuplicateUser) {
  return Boolean(
    source?.isLinked &&
    target?.isLinked &&
    source.linkedPlatformUserId !== target.linkedPlatformUserId
  );
}

/**
 * The merges that "Merge all" may run: only groups of exactly two people who
 * are in no other group. Every other group needs a decision per person.
 */
export function mergeAllPairs(
  clusters: DuplicateCluster[],
  selectedTargets: Map<number, string>,
  allClusters: DuplicateCluster[] = clusters
) {
  const groupsPerUser = new Map<string, number>();
  for (const user of allClusters.flatMap((cluster) => cluster.users)) {
    groupsPerUser.set(user.id, (groupsPerUser.get(user.id) ?? 0) + 1);
  }

  const pairs: MergePair[] = [];
  for (const cluster of clusters) {
    const targetId = clusterTargetId(cluster, selectedTargets);
    const target = cluster.users.find((user) => user.id === targetId);
    const source = cluster.users.find((user) => user.id !== targetId);
    if (
      target &&
      source &&
      cluster.users.length === 2 &&
      cluster.users.every((user) => groupsPerUser.get(user.id) === 1)
    ) {
      pairs.push({ clusterId: cluster.clusterId, source, target });
    }
  }
  return { pairs, skipped: clusters.length - pairs.length };
}

/**
 * The groups after one merge. The merged person leaves every group, and a group
 * stays while it still has two or more people.
 */
export function clustersAfterMerge(
  clusters: DuplicateCluster[],
  source: DuplicateUser,
  targetId: string
): DuplicateCluster[] {
  return clusters
    .map((cluster) => {
      const users = cluster.users
        .filter((user) => user.id !== source.id)
        .map((user) =>
          // The merge moves the platform account along.
          user.id === targetId && source.isLinked && !user.isLinked
            ? {
                ...user,
                isLinked: true,
                linkedPlatformUserId: source.linkedPlatformUserId,
              }
            : user
        );
      const suggested = users.some((u) => u.id === cluster.suggestedTargetId)
        ? cluster.suggestedTargetId
        : (users[0]?.id ?? '');
      return { ...cluster, users, suggestedTargetId: suggested };
    })
    .filter((cluster) => cluster.users.length > 1);
}

/** Removed records of one or more merges, added up per table. */
export function removedRecords(
  results: Pick<MergeResult, 'collisionDetails'>[]
): Pick<CollisionDetail, 'table' | 'deleted_count'>[] {
  const counts = new Map<string, number>();
  for (const detail of results.flatMap((r) => r.collisionDetails ?? [])) {
    counts.set(
      detail.table,
      (counts.get(detail.table) ?? 0) + detail.deleted_count
    );
  }
  return [...counts].map(([table, deleted_count]) => ({
    table,
    deleted_count,
  }));
}
