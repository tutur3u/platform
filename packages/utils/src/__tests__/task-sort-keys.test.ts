import type { Task } from '@tuturuuu/types/primitives/Task';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateBottomSortKey,
  calculateSortKey,
  calculateTopSortKey,
  getSortKeyConfig,
  hasSortKeyCollisions,
  normalizeSortKeys,
  resetSortKeySequence,
  SortKeyGapExhaustedError,
} from '../task-helper';

describe('task sort key helpers', () => {
  beforeEach(() => {
    resetSortKeySequence();
  });

  it('places a new task before the current first task', () => {
    const nextSortKey = 5_000_000;
    const sortKey = calculateTopSortKey(nextSortKey);

    expect(sortKey).toBeGreaterThan(0);
    expect(sortKey).toBeLessThan(nextSortKey);
  });

  it('uses the default sort key when inserting into an empty list', () => {
    const { DEFAULT } = getSortKeyConfig();

    expect(calculateTopSortKey(null)).toBe(DEFAULT + 1);
  });

  it('places a new task after the current last task', () => {
    const previousSortKey = 5_000_000;
    const { BASE_UNIT } = getSortKeyConfig();

    expect(calculateBottomSortKey(previousSortKey)).toBe(
      previousSortKey + BASE_UNIT + 1
    );
  });
});

const { BASE_UNIT, DEFAULT, MIN_GAP } = getSortKeyConfig();

function expectStrictlyBetween(
  key: number,
  prev: number | null,
  next: number | null
) {
  expect(Number.isSafeInteger(key)).toBe(true);
  expect(key).toBeGreaterThan(prev ?? 0);
  if (next !== null) expect(key).toBeLessThan(next);
}

describe('calculateSortKey', () => {
  beforeEach(() => {
    resetSortKeySequence();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('stays strictly between neighbours for every gap size and sequence offset', () => {
    const neighbours: [number | null, number | null][] = [
      [null, null],
      [BASE_UNIT, null],
      [null, 2],
      [null, MIN_GAP],
      [null, MIN_GAP + 1],
      [null, BASE_UNIT],
      [null, DEFAULT],
      [10, 12],
      [10, 13],
      [BASE_UNIT, BASE_UNIT + MIN_GAP],
      [BASE_UNIT, BASE_UNIT + MIN_GAP + 1],
      [BASE_UNIT, BASE_UNIT + 1500],
      [BASE_UNIT, 2 * BASE_UNIT],
    ];

    // 1,000 calls walk the shared sequence offset through its full 1..999 wrap.
    for (let call = 0; call < 1000; call += 1) {
      for (const [prev, next] of neighbours) {
        expectStrictlyBetween(calculateSortKey(prev, next), prev, next);
      }
    }
  });

  it('keeps repeated inserts at one position or at the top ordered until exhausted, then asks for normalization', () => {
    const prev = BASE_UNIT;
    let next = 2 * BASE_UNIT;
    const issued = new Set<number>();
    let exhausted: unknown = null;

    for (let insert = 0; insert < 64 && !exhausted; insert += 1) {
      try {
        const key = calculateSortKey(prev, next);
        expectStrictlyBetween(key, prev, next);
        expect(issued.has(key)).toBe(false);
        issued.add(key);
        next = key;
      } catch (error) {
        exhausted = error;
      }
    }

    expect(exhausted).toBeInstanceOf(SortKeyGapExhaustedError);
    expect(next - prev).toBeLessThanOrEqual(1);
    expect(issued.size).toBeGreaterThanOrEqual(15);

    let top = 2 * BASE_UNIT;
    exhausted = null;

    // Above MIN_GAP a top insert steps down by about MIN_GAP, so a 1M key
    // allows roughly a thousand top inserts before halving takes over.
    for (let insert = 0; insert < 5000 && !exhausted; insert += 1) {
      try {
        const key = calculateTopSortKey(top);
        expectStrictlyBetween(key, 0, top);
        top = key;
      } catch (error) {
        exhausted = error;
      }
    }

    expect(exhausted).toBeInstanceOf(SortKeyGapExhaustedError);
    expect(top).toBe(1);
  });

  it('refuses inverted, equal and adjacent neighbours left by a concurrent reorder', () => {
    for (const [prev, next] of [
      [2 * BASE_UNIT, BASE_UNIT],
      [BASE_UNIT, BASE_UNIT],
      [BASE_UNIT, BASE_UNIT + 1],
      [null, 1],
      [null, 0],
    ] as const) {
      expect(() => calculateSortKey(prev, next)).toThrow(
        SortKeyGapExhaustedError
      );
    }
  });
});

describe('normalizeSortKeys', () => {
  const task = (id: string, sort_key: number | null, created_at: string) =>
    ({ id, sort_key, created_at }) as Task;

  it('respaces colliding keys by persisted order, breaking ties by creation and placing unkeyed tasks last', () => {
    const colliding = [
      task('unkeyed', null, '2026-01-01T00:00:00.000Z'),
      task('later-tie', 5, '2026-01-03T00:00:00.000Z'),
      task('earlier-tie', 5, '2026-01-02T00:00:00.000Z'),
      task('first', 4, '2026-01-04T00:00:00.000Z'),
    ];

    expect(hasSortKeyCollisions(colliding)).toBe(true);

    const normalized = normalizeSortKeys(colliding);

    expect(normalized.map(({ id, sort_key }) => [id, sort_key])).toEqual([
      ['first', BASE_UNIT],
      ['earlier-tie', 2 * BASE_UNIT],
      ['later-tie', 3 * BASE_UNIT],
      ['unkeyed', 4 * BASE_UNIT],
    ]);
    expect(hasSortKeyCollisions(normalized)).toBe(false);
    expect(colliding[0]?.sort_key).toBeNull();
    expect(
      hasSortKeyCollisions([
        { sort_key: BASE_UNIT },
        { sort_key: BASE_UNIT + MIN_GAP },
        { sort_key: null },
      ])
    ).toBe(false);
    expect(
      hasSortKeyCollisions([
        { sort_key: BASE_UNIT + MIN_GAP - 1 },
        { sort_key: BASE_UNIT },
      ])
    ).toBe(true);
  });
});
