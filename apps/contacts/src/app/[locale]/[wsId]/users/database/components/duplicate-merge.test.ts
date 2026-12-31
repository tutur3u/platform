import type { DuplicateUser } from '@tuturuuu/types/primitives';
import { describe, expect, it } from 'vitest';
import {
  clustersAfterMerge,
  clusterTargetId,
  mergeAllPairs,
} from './duplicate-merge';

const person = (id: string, account: string | null = null): DuplicateUser => ({
  id,
  fullName: id,
  email: null,
  phone: null,
  isLinked: account !== null,
  linkedPlatformUserId: account,
  createdAt: '2026-01-01T00:00:00Z',
});
const group = (clusterId: number, users: DuplicateUser[]) => ({
  clusterId,
  matchReason: 'phone' as const,
  users,
  suggestedTargetId: users[0]!.id,
});
const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => person(id)) as [
  DuplicateUser,
  DuplicateUser,
  DuplicateUser,
  DuplicateUser,
];

describe('groups of duplicates', () => {
  it('leaves out a person who is in two groups', () => {
    const clusters = [group(1, [a, b]), group(2, [b, c])];
    expect(mergeAllPairs(clusters, new Map())).toEqual({
      pairs: [],
      skipped: 2,
    });
    // The other group counts even when the filter hides it.
    expect(
      mergeAllPairs([clusters[0]!], new Map(), clusters).pairs
    ).toHaveLength(0);
  });

  it('merges into the chosen person', () => {
    const { pairs } = mergeAllPairs([group(1, [a, b])], new Map([[1, 'b']]));
    expect(pairs).toEqual([{ clusterId: 1, source: a, target: b }]);
  });

  it('takes the merged person out of every group', () => {
    const clusters = [
      group(1, [a, b, c]),
      group(2, [b, c, d]),
      group(3, [b, d]),
    ];
    const left = clustersAfterMerge(clusters, b, 'a');
    expect(left.map(({ users }) => users.map(({ id }) => id))).toEqual([
      ['a', 'c'],
      ['c', 'd'],
    ]);
    expect(clusterTargetId(left[1]!, new Map([[2, 'b']]))).toBe('c');
  });

  it('moves the account to the person who stays', () => {
    const [left] = clustersAfterMerge(
      [group(1, [person('x', 'account'), a, b])],
      person('x', 'account'),
      'a'
    );
    expect(left?.users[0]).toMatchObject({
      id: 'a',
      isLinked: true,
      linkedPlatformUserId: 'account',
    });
  });
});
