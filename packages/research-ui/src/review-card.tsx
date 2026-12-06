import type { ReviewDecision } from '@tuturuuu/research-core';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Kbd } from '@tuturuuu/ui/kbd';
import { useState } from 'react';
import { type ReviewFixLabels, ReviewFixForm } from './review-fix-form';
import {
  type ReviewPriorLabels,
  ReviewPriorAnswer,
} from './review-prior-answer';
import {
  ANSWER_STATUS,
  REVIEW_ANSWERS,
  REVIEW_SHORTCUT_KEYS,
  type ReviewAnswer,
} from './shortcuts';
import {
  type ReviewSource,
  SourceSnippet,
  type SourceSnippetLabels,
} from './source-snippet';
import { useReviewShortcuts } from './use-review-shortcuts';

export interface ReviewCardItem {
  id: string;
  /** The claim to judge, as one plain sentence. */
  claim: string;
  /** Model confidence, 0 to 1. */
  confidence: number;
  source: ReviewSource;
}

export interface ReviewCardLabels {
  /** For example "Fact 16 of 312". */
  position: string;
  /** For example "Lumen is 64% sure". */
  confidence: string;
  /** For example "Why unsure: the date could be read two ways."; null hides it. */
  whyUnsure: string | null;
  source: SourceSnippetLabels;
  answers: Record<ReviewAnswer, string>;
  /** Accessible name of the answer group. */
  answerGroup: string;
  fix: ReviewFixLabels;
  /** Words for a revisited card's earlier answer; set together with `prior`. */
  prior?: ReviewPriorLabels;
}

/** Confidence under this shows as a warning. */
export const LOW_CONFIDENCE = 0.75;

const ANSWER_VARIANT: Record<ReviewAnswer, 'outline' | 'default'> = {
  wrong: 'outline',
  unsure: 'outline',
  fix: 'outline',
  correct: 'default',
};

/**
 * One fact or idea at a time: the claim, its highlighted source, why the
 * model is unsure, and four answers with keyboard shortcuts. Render it with
 * `key={item.id}` so a new item starts with a closed correction form.
 *
 * With `prior`, the card is a revisited one: it shows the earlier answer
 * read-only, and the answers (buttons and keys) stay off until the reviewer
 * chooses Change answer. Back and forward never record a decision.
 */
export function ReviewCard({
  item,
  labels,
  pending = false,
  shortcuts = true,
  prior = false,
  onDecide,
  onBack,
  onForward,
}: {
  item: ReviewCardItem;
  labels: ReviewCardLabels;
  pending?: boolean;
  /** Off when another surface owns the keyboard, such as a shared session. */
  shortcuts?: boolean;
  /** True when this card was answered before; see `labels.prior`. */
  prior?: boolean;
  onDecide: (decision: ReviewDecision) => void;
  onBack?: () => void;
  /** Leaves a revisited card without answering it again. */
  onForward?: () => void;
}) {
  const [fixing, setFixing] = useState(false);
  const [changing, setChanging] = useState(false);
  const locked = prior && !changing;
  const answer = (choice: ReviewAnswer) => {
    if (pending || locked) return;
    if (choice === 'fix') setFixing(true);
    else onDecide({ status: ANSWER_STATUS[choice] });
  };

  useReviewShortcuts(shortcuts && !pending && !fixing, (shortcut) => {
    if (shortcut === 'back') onBack?.();
    else if (shortcut === 'forward') {
      if (locked) onForward?.();
    } else answer(shortcut);
  });

  return (
    <Card
      data-slot="review-card"
      aria-busy={pending || undefined}
      className="flex flex-col gap-4 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          {labels.position}
        </p>
        <Badge
          variant={item.confidence < LOW_CONFIDENCE ? 'warning' : 'secondary'}
        >
          {labels.confidence}
        </Badge>
      </div>
      <p className="m-0 font-bold text-xl leading-8 tracking-tight md:text-2xl">
        {item.claim}
      </p>
      <SourceSnippet source={item.source} labels={labels.source} />
      {labels.whyUnsure ? (
        <p className="m-0 text-muted-foreground text-sm">{labels.whyUnsure}</p>
      ) : null}
      {locked ? (
        labels.prior ? (
          <ReviewPriorAnswer
            labels={labels.prior}
            pending={pending}
            onChange={() => setChanging(true)}
            onForward={onForward}
          />
        ) : null
      ) : fixing ? (
        <ReviewFixForm
          initialValue={item.claim}
          labels={labels.fix}
          pending={pending}
          onCancel={() => setFixing(false)}
          onSave={(correctedValue) =>
            onDecide({ status: 'corrected', correctedValue })
          }
        />
      ) : (
        <div
          role="group"
          aria-label={labels.answerGroup}
          className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end"
        >
          {REVIEW_ANSWERS.map((choice) => (
            <Button
              key={choice}
              type="button"
              variant={ANSWER_VARIANT[choice]}
              disabled={pending}
              aria-keyshortcuts={REVIEW_SHORTCUT_KEYS[choice]}
              data-answer={choice}
              onClick={() => answer(choice)}
            >
              <span
                className={choice === 'wrong' ? 'text-destructive' : undefined}
              >
                {labels.answers[choice]}
              </span>
              <Kbd aria-hidden className="hidden md:inline-flex">
                {REVIEW_SHORTCUT_KEYS[choice]}
              </Kbd>
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
