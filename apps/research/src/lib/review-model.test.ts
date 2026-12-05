import { describe, expect, it } from 'vitest';
import { fixtureFacts } from './ports/fixture-review';
import {
  confidencePercent,
  reviewProgress,
  reviewViewState,
} from './review-model';

const items = fixtureFacts();
const queue = (answered: number, total = items.length) => ({
  lane: 'facts' as const,
  items: items.slice(answered, total),
  answered,
  total,
});

describe('reviewViewState', () => {
  it('covers loading, error, empty, done and reviewing', () => {
    expect(
      reviewViewState({ status: 'pending', queue: undefined, revisit: null })
        .kind
    ).toBe('loading');
    expect(
      reviewViewState({ status: 'error', queue: undefined, revisit: null }).kind
    ).toBe('error');
    expect(
      reviewViewState({ status: 'success', queue: queue(0, 0), revisit: null })
        .kind
    ).toBe('empty');
    expect(
      reviewViewState({ status: 'success', queue: queue(8), revisit: null })
    ).toEqual({
      kind: 'done',
      total: 8,
    });
    expect(
      reviewViewState({ status: 'success', queue: queue(2), revisit: null })
    ).toMatchObject({
      kind: 'reviewing',
      position: 3,
      total: 8,
      revisiting: false,
      item: items[2],
    });
  });

  it('shows an earlier item when going back', () => {
    expect(
      reviewViewState({
        status: 'success',
        queue: queue(8),
        revisit: items[7]!,
      })
    ).toMatchObject({ kind: 'reviewing', item: items[7], revisiting: true });
  });
});

describe('reviewProgress', () => {
  it('estimates whole minutes left and none when finished', () => {
    expect(reviewProgress(queue(15, 312))).toEqual({
      answered: 15,
      total: 312,
      remaining: 297,
      minutesLeft: 20,
    });
    expect(reviewProgress(queue(8)).minutesLeft).toBeNull();
    expect(reviewProgress(undefined)).toMatchObject({
      total: 0,
      minutesLeft: null,
    });
  });

  it('rounds confidence into 0 to 100', () => {
    expect(confidencePercent(0.644)).toBe(64);
    expect(confidencePercent(1.4)).toBe(100);
    expect(confidencePercent(Number.NaN)).toBe(0);
  });
});
