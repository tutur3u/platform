import type { ReviewDecision } from '@tuturuuu/research-core';
import type { ReviewQueue, ReviewQueueItem } from './ports/types';
import { reviewMinutes } from './view-model';

/** One card answered during this visit, with the answer it holds. */
export interface AnsweredEntry {
  item: ReviewQueueItem;
  decision: ReviewDecision;
}

/**
 * Cards answered during this visit, oldest first, and which one is open for
 * a second look (`cursor`), or null while the queue's next card is shown.
 * Moving back or forward never changes an answer; only `recordAnswer` does.
 */
export interface ReviewVisit {
  history: AnsweredEntry[];
  cursor: number | null;
}

export const EMPTY_VISIT: ReviewVisit = { history: [], cursor: null };

export function canGoBack(visit: ReviewVisit): boolean {
  return visit.history.length > 0 && visit.cursor !== 0;
}

export function visitBack(visit: ReviewVisit): ReviewVisit {
  if (!canGoBack(visit)) return visit;
  const cursor =
    visit.cursor === null ? visit.history.length - 1 : visit.cursor - 1;
  return { ...visit, cursor };
}

export function visitForward(visit: ReviewVisit): ReviewVisit {
  if (visit.cursor === null) return visit;
  const next = visit.cursor + 1;
  return { ...visit, cursor: next < visit.history.length ? next : null };
}

/** The card open for a second look, if any. */
export function revisitedEntry(visit: ReviewVisit): AnsweredEntry | null {
  return visit.cursor === null ? null : (visit.history[visit.cursor] ?? null);
}

const sameTarget = (a: ReviewQueueItem, b: ReviewQueueItem) =>
  a.target.kind === b.target.kind && a.target.id === b.target.id;

/**
 * Records a saved answer. A changed earlier answer replaces that entry in
 * place and moves on to the card after it; a new answer joins the end.
 */
export function recordAnswer(
  visit: ReviewVisit,
  entry: AnsweredEntry
): ReviewVisit {
  const index = visit.history.findIndex((previous) =>
    sameTarget(previous.item, entry.item)
  );
  if (index < 0) return { history: [...visit.history, entry], cursor: null };
  const history = visit.history.map((previous, position) =>
    position === index ? entry : previous
  );
  const revising = visit.cursor === index;
  return visitForward({ history, cursor: revising ? index : null });
}

/** What the Review page shows: exactly one of these at a time. */
export type ReviewViewState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'done'; total: number }
  | {
      kind: 'reviewing';
      item: ReviewQueueItem;
      /** One-based position of the card in the lane. */
      position: number;
      total: number;
      revisiting: boolean;
      /** The earlier answer on a revisited card, shown read-only. */
      prior: ReviewDecision | null;
    };

export function reviewViewState(input: {
  status: 'pending' | 'error' | 'success';
  queue: ReviewQueue | undefined;
  revisit: AnsweredEntry | null;
}): ReviewViewState {
  if (input.status === 'pending') return { kind: 'loading' };
  if (input.status === 'error' || !input.queue) return { kind: 'error' };
  const { queue, revisit } = input;
  if (queue.total === 0) return { kind: 'empty' };
  if (revisit)
    return {
      kind: 'reviewing',
      item: revisit.item,
      position: Math.max(1, queue.answered),
      total: queue.total,
      revisiting: true,
      prior: revisit.decision,
    };
  const item = queue.items[0];
  if (!item) return { kind: 'done', total: queue.total };
  return {
    kind: 'reviewing',
    item,
    position: Math.min(queue.total, queue.answered + 1),
    total: queue.total,
    revisiting: false,
    prior: null,
  };
}

export interface ReviewProgress {
  answered: number;
  total: number;
  remaining: number;
  /** Whole minutes left at the house pace; null when nothing is left. */
  minutesLeft: number | null;
}

export function reviewProgress(queue: ReviewQueue | undefined): ReviewProgress {
  const total = Math.max(0, queue?.total ?? 0);
  const answered = Math.min(total, Math.max(0, queue?.answered ?? 0));
  const remaining = total - answered;
  return {
    answered,
    total,
    remaining,
    minutesLeft: remaining > 0 ? reviewMinutes(remaining) : null,
  };
}

/** Confidence as a whole percent, 0 to 100. */
export function confidencePercent(confidence: number): number {
  return Number.isFinite(confidence)
    ? Math.min(100, Math.max(0, Math.round(confidence * 100)))
    : 0;
}
