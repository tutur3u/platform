import { ArrowRight, PenLine } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Kbd } from '@tuturuuu/ui/kbd';
import { REVIEW_SHORTCUT_KEYS } from './shortcuts';

export interface ReviewPriorLabels {
  /** The earlier answer in words, for example "You answered: Correct". */
  answer: string;
  /** Button that unlocks the answers, for example "Change answer". */
  change: string;
  /** Button that moves on without answering again, for example "Next". */
  forward: string;
}

/**
 * The earlier answer on a revisited card, read-only. The answers stay hidden
 * until the reviewer chooses to change it, so looking back never records a
 * new decision.
 */
export function ReviewPriorAnswer({
  labels,
  pending,
  onChange,
  onForward,
}: {
  labels: ReviewPriorLabels;
  pending: boolean;
  onChange: () => void;
  onForward?: () => void;
}) {
  return (
    <div
      data-slot="review-prior"
      className="flex flex-col gap-3 rounded-xl border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="m-0 font-medium text-sm">{labels.answer}</p>
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={onChange}
        >
          <PenLine aria-hidden />
          {labels.change}
        </Button>
        {onForward ? (
          <Button
            type="button"
            size="sm"
            disabled={pending}
            aria-keyshortcuts={REVIEW_SHORTCUT_KEYS.forward}
            onClick={onForward}
          >
            {labels.forward}
            <ArrowRight aria-hidden />
            <Kbd aria-hidden className="hidden md:inline-flex">
              →
            </Kbd>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
