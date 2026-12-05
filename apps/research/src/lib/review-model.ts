import type { ReviewQueue, ReviewQueueItem } from './ports/types';
import { reviewMinutes } from './view-model';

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
    };

export function reviewViewState(input: {
  status: 'pending' | 'error' | 'success';
  queue: ReviewQueue | undefined;
  revisit: ReviewQueueItem | null;
}): ReviewViewState {
  if (input.status === 'pending') return { kind: 'loading' };
  if (input.status === 'error' || !input.queue) return { kind: 'error' };
  const { queue, revisit } = input;
  if (queue.total === 0) return { kind: 'empty' };
  if (revisit)
    return {
      kind: 'reviewing',
      item: revisit,
      position: Math.max(1, queue.answered),
      total: queue.total,
      revisiting: true,
    };
  const item = queue.items[0];
  if (!item) return { kind: 'done', total: queue.total };
  return {
    kind: 'reviewing',
    item,
    position: Math.min(queue.total, queue.answered + 1),
    total: queue.total,
    revisiting: false,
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
