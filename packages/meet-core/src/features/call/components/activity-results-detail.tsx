'use client';

import { MessageSquare, Sparkles } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  type MeetManagerResult,
  type MeetManagerResults,
  type MeetResultsParticipantSummary,
  resultMark,
} from '../lib/activity-results';
import {
  useActivityResultAction,
  useActivityResultAiDraft,
} from './activity-results-release';

export function ResultAnswer({
  result,
  children,
}: {
  result: Pick<
    MeetManagerResult,
    'item_prompt' | 'answer' | 'choice' | 'score' | 'correct'
  >;
  children?: React.ReactNode;
}) {
  const t = useTranslations('meet.activity_results');
  const mark = resultMark(result);
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <span className="font-medium text-sm">{result.item_prompt}</span>
        <span className="font-semibold text-sm tabular-nums">
          {mark === null ? '—' : `${mark}%`}
        </span>
      </div>
      <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
        {result.answer ??
          (result.choice !== null
            ? t('choice', { option: result.choice + 1 })
            : t('no_answer'))}
      </p>
      {children}
    </div>
  );
}

export function ResultFeedback({ ai, text }: { ai?: boolean; text: string }) {
  const t = useTranslations('meet.activity_results');
  return (
    <div
      className={
        ai
          ? 'grid gap-1 rounded-md border border-dashed p-2.5 text-sm'
          : 'grid gap-1 rounded-md bg-muted p-2.5 text-sm'
      }
    >
      <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
        {ai ? (
          <Sparkles className="size-3.5" />
        ) : (
          <MessageSquare className="size-3.5" />
        )}
        {ai ? t('ai_draft') : t('teacher_feedback')}
      </span>
      <p className="whitespace-pre-wrap break-words">{text}</p>
    </div>
  );
}

function MarkForm({
  result,
  meetingId,
}: {
  result: MeetManagerResult;
  meetingId: string;
}) {
  const t = useTranslations('meet.activity_results');
  const id = useId();
  const action = useActivityResultAction(meetingId);
  const draft = useActivityResultAiDraft(meetingId);
  const [score, setScore] = useState(
    result.score === null ? '' : String(result.score)
  );
  const [feedback, setFeedback] = useState(result.feedback ?? '');
  const parsed = score.trim() === '' ? null : Number(score);
  const valid =
    parsed === null ||
    (Number.isFinite(parsed) &&
      parsed >= 0 &&
      parsed <= 100 &&
      Math.round(parsed * 100) === parsed * 100);
  const aiDraft =
    result.ai_feedback && result.ai_feedback_revision === result.revision
      ? result.ai_feedback
      : null;

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || (parsed === null && feedback.trim())) return;
        action.mutate({
          action: 'grade',
          resultId: result.id,
          revision: result.revision,
          score: parsed,
          feedback: parsed === null ? null : feedback.trim() || null,
        });
      }}
    >
      {aiDraft && <ResultFeedback ai text={aiDraft} />}
      <label className="sr-only" htmlFor={`${id}-feedback`}>
        {t('feedback')}
      </label>
      <Textarea
        id={`${id}-feedback`}
        maxLength={400}
        onChange={(event) => setFeedback(event.target.value)}
        placeholder={t('feedback')}
        rows={2}
        value={feedback}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`${id}-score`}>
          {t('score')}
        </label>
        <Input
          aria-invalid={!valid}
          className="w-24"
          id={`${id}-score`}
          inputMode="decimal"
          onChange={(event) => setScore(event.target.value)}
          placeholder="0–100"
          value={score}
        />
        {aiDraft ? (
          <Button
            onClick={() => setFeedback(aiDraft.slice(0, 400))}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('use_ai_draft')}
          </Button>
        ) : (
          <Button
            disabled={draft.isPending}
            onClick={() => draft.mutate(result.id)}
            size="sm"
            type="button"
            variant="outline"
          >
            <Sparkles className="size-4" />
            {t('draft_with_ai')}
          </Button>
        )}
        <Button
          disabled={
            action.isPending || !valid || (parsed === null && !!feedback.trim())
          }
          size="sm"
          type="submit"
        >
          {parsed === null && result.score !== null
            ? t('clear_mark')
            : t('save_mark')}
        </Button>
      </div>
    </form>
  );
}

export function ActivityResultsDetail({
  data,
  learner,
  meetingId,
  onClose,
}: {
  data: MeetManagerResults;
  learner: MeetResultsParticipantSummary | null;
  meetingId: string;
  onClose: () => void;
}) {
  const t = useTranslations('meet.activity_results');
  const rows = learner
    ? data.results.filter((row) => row.participant_alias === learner.alias)
    : [];
  const sealed = new Set(
    data.attempts.filter((row) => row.finalized_at).map((row) => row.id)
  );

  return (
    <Sheet onOpenChange={(open) => !open && onClose()} open={learner !== null}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{learner?.name ?? t('guest')}</SheetTitle>
          <SheetDescription>
            {learner?.average == null ? '—' : `${learner.average}%`} ·{' '}
            {t('answered', { count: learner?.answered ?? 0 })}
          </SheetDescription>
        </SheetHeader>
        <div className="grid gap-4 px-4 pb-6">
          {data.attempts.map((attempt) => {
            const items = rows.filter((row) => row.attempt_ref === attempt.id);
            if (!items.length) return null;
            return (
              <section className="grid gap-2" key={attempt.id}>
                <h4 className="font-medium text-muted-foreground text-xs">
                  {attempt.title}
                </h4>
                {items.map((result) => (
                  <ResultAnswer key={result.id} result={result}>
                    {result.item_kind === 'short' ||
                    result.item_kind === 'long' ? (
                      sealed.has(attempt.id) ? (
                        <MarkForm
                          key={`${result.id}:${result.revision}`}
                          meetingId={meetingId}
                          result={result}
                        />
                      ) : null
                    ) : (
                      result.feedback && (
                        <ResultFeedback text={result.feedback} />
                      )
                    )}
                  </ResultAnswer>
                ))}
              </section>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
