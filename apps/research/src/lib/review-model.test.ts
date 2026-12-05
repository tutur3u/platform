import { describe, expect, it } from 'vitest';
import { fixtureFacts } from './ports/fixture-review';
import {
  type AnsweredEntry,
  canGoBack,
  confidencePercent,
  EMPTY_VISIT,
  recordAnswer,
  reviewProgress,
  reviewViewState,
  revisitedEntry,
  visitBack,
  visitForward,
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
        revisit: { item: items[7]!, decision: { status: 'wrong' } },
      })
    ).toMatchObject({
      kind: 'reviewing',
      item: items[7],
      revisiting: true,
      prior: { status: 'wrong' },
    });
  });
});

describe('review visit', () => {
  const entry = (
    index: number,
    status: 'correct' | 'wrong'
  ): AnsweredEntry => ({
    item: items[index]!,
    decision: { status },
  });
  const answered = [
    entry(0, 'correct'),
    entry(1, 'wrong'),
    entry(2, 'correct'),
  ].reduce(recordAnswer, EMPTY_VISIT);

  it('walks back and forward without touching any answer', () => {
    const back = visitBack(answered);
    expect(revisitedEntry(back)).toEqual(entry(2, 'correct'));
    const first = visitBack(visitBack(back));
    expect(revisitedEntry(first)).toEqual(entry(0, 'correct'));
    expect(canGoBack(first)).toBe(false);
    expect(visitBack(first)).toBe(first);
    const out = visitForward(visitForward(visitForward(first)));
    expect(out.cursor).toBeNull();
    expect(out.history).toEqual(answered.history);
  });

  it('replaces an earlier answer only when it is changed, then moves on', () => {
    const revisit = visitBack(visitBack(answered));
    expect(revisitedEntry(revisit)).toEqual(entry(1, 'wrong'));
    const changed = recordAnswer(revisit, entry(1, 'correct'));
    expect(changed.history.map(({ decision }) => decision.status)).toEqual([
      'correct',
      'correct',
      'correct',
    ]);
    expect(revisitedEntry(changed)).toEqual(entry(2, 'correct'));
    expect(changed.history).toHaveLength(3);
  });

  it('cannot go back before anything is answered', () => {
    expect(canGoBack(EMPTY_VISIT)).toBe(false);
    expect(visitBack(EMPTY_VISIT)).toBe(EMPTY_VISIT);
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
