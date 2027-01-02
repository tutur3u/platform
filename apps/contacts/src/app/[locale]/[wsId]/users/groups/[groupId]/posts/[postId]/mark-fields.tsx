'use client';

import type {
  HomeworkReview,
  UserGroupPostHomeworkItem,
} from '@tuturuuu/internal-api/posts';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Textarea } from '@tuturuuu/ui/textarea';
import { HOMEWORK_COMMENT_LIMIT } from '@tuturuuu/users-core/lib/homework-hand-in';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

/** The marks of one question while staff type them. */
export type DraftMark = {
  /** Null until staff decide. */
  passed: boolean | null;
  score: string;
  comment: string;
};
type Question = UserGroupPostHomeworkItem & { number: number };

/**
 * Starts from the marks of this work. Work that was handed in again keeps the
 * marks of questions that had passed; the others are marked anew.
 */
export const draftMarks = (
  questions: Question[],
  given: HomeworkReview | null | undefined,
  before: HomeworkReview | null | undefined
): Record<string, DraftMark> =>
  Object.fromEntries(
    questions.map(({ id }) => {
      const mark = given ? given[id] : before?.[id]?.passed && before[id];
      return [
        id,
        mark
          ? {
              passed: mark.passed,
              score: mark.score === null ? '' : `${mark.score}`,
              comment: mark.comment ?? '',
            }
          : { passed: null, score: '', comment: '' },
      ];
    })
  );

/** The marks to return, and the numbers of questions that hold them back. */
export function reviewOf(
  questions: Question[],
  marks: Record<string, DraftMark>
) {
  const review: HomeworkReview = {};
  const unmarked: number[] = [];
  const outOfRange: number[] = [];
  for (const { id, max_score, number } of questions) {
    const mark = marks[id];
    if (!mark || mark.passed === null) {
      unmarked.push(number);
      continue;
    }
    const score =
      max_score === null || mark.score === '' ? null : Number(mark.score);
    if (score !== null && !(score >= 0 && score <= (max_score ?? 0))) {
      outOfRange.push(number);
    }
    review[id] = {
      passed: mark.passed,
      score,
      comment: mark.comment.trim() || null,
    };
  }
  return { outOfRange, review, unmarked };
}

export function MarkFields({
  disabled,
  mark,
  maxScore,
  number,
  onChange,
}: {
  disabled: boolean;
  mark: DraftMark;
  maxScore: number | null;
  number: number;
  onChange: (mark: DraftMark) => void;
}) {
  const t = useTranslations('homework_hand_in');
  const id = useId();
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <RadioGroup
          aria-label={t('verdict', { number })}
          className="flex flex-wrap gap-x-6 gap-y-2"
          disabled={disabled}
          onValueChange={(value) =>
            onChange({ ...mark, passed: value === 'passed' })
          }
          value={mark.passed === null ? '' : mark.passed ? 'passed' : 'redo'}
        >
          {(['passed', 'redo'] as const).map((value) => (
            <div className="flex min-h-9 items-center gap-2" key={value}>
              <RadioGroupItem id={`${id}-${value}`} value={value} />
              <Label htmlFor={`${id}-${value}`}>{t(value)}</Label>
            </div>
          ))}
        </RadioGroup>
        {maxScore !== null && (
          <div className="flex items-center gap-2 text-sm">
            <Input
              aria-label={t('score', { number })}
              className="h-9 w-20 text-right"
              max={maxScore}
              min={0}
              onChange={(event) =>
                onChange({ ...mark, score: event.target.value })
              }
              step="any"
              type="number"
              value={mark.score}
            />
            <span className="text-muted-foreground tabular-nums">
              / {maxScore}
            </span>
          </div>
        )}
      </div>
      <Textarea
        aria-label={t('comment', { number })}
        maxLength={HOMEWORK_COMMENT_LIMIT}
        onChange={(event) => onChange({ ...mark, comment: event.target.value })}
        placeholder={t('comment_label')}
        rows={2}
        value={mark.comment}
      />
    </fieldset>
  );
}

/** Marks that are only read. */
export function MarkSummary({
  mark,
  maxScore,
}: {
  mark: HomeworkReview[string] | undefined;
  maxScore: number | null;
}) {
  const t = useTranslations('homework_hand_in');
  if (!mark) return null;
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">
        {t(mark.passed ? 'passed' : 'redo')}
        {mark.score !== null && maxScore !== null && (
          <span className="tabular-nums">
            {' · '}
            {mark.score} / {maxScore}
          </span>
        )}
      </p>
      {mark.comment && (
        <p className="whitespace-pre-wrap wrap-anywhere">{mark.comment}</p>
      )}
    </div>
  );
}
