'use client';

import {
  UPSKII_NATIVE_REQUEST_LIMIT,
  upskiiNativeAction,
  type UpskiiNativeAction,
  type UpskiiNativeAnswer,
  type UpskiiNativeQuestion,
  type UpskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import type { UpskiiLiveView } from '@tuturuuu/realtime/meet/upskii-live-schema';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useFormatter, useTranslations } from 'next-intl';
import { type RefObject, useState } from 'react';
import { useMeetingTimeZone } from '../../components/meeting-local-time';

type Assessment = Extract<UpskiiNativeState['content'], { kind: 'assessment' }>;
type Attempt = Extract<Assessment['attempt'], { status: 'in_progress' }>;
type Submit = Extract<UpskiiNativeAction, { action: 'submit' }>;

export type LiveAssessmentDraft = {
  attemptId: string;
  answers: Record<string, UpskiiNativeAnswer>;
  leaderboardOptIn: boolean;
};

type LiveAssessment = {
  run: UpskiiLiveView;
  draft: RefObject<LiveAssessmentDraft | null>;
};

function AnswerInput({
  question,
  value,
  change,
}: {
  question: UpskiiNativeQuestion;
  value: UpskiiNativeAnswer | undefined;
  change: (value: UpskiiNativeAnswer) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  if (question.kind === 'choice')
    return (
      <RadioGroup
        value={typeof value === 'string' ? value : ''}
        onValueChange={change}
        aria-label={question.prompt}
      >
        {question.choices.map((choice) => (
          <label key={choice.id} className="flex items-start gap-2 text-sm">
            <RadioGroupItem value={choice.id} />
            {choice.label}
          </label>
        ))}
      </RadioGroup>
    );
  if (question.kind === 'multiple') {
    const checked = Array.isArray(value) ? value : [];
    return question.choices.map((choice) => (
      <label key={choice.id} className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={checked.includes(choice.id)}
          onCheckedChange={(next) =>
            change(
              next === true
                ? [...checked, choice.id]
                : checked.filter((id) => id !== choice.id)
            )
          }
        />
        {choice.label}
      </label>
    ));
  }
  if (question.kind === 'number')
    return (
      <Input
        aria-label={question.prompt}
        placeholder={t('answer_placeholder')}
        type="number"
        min={question.min}
        max={question.max}
        step={question.step}
        value={typeof value === 'number' ? value : ''}
        onChange={(event) => {
          const value = event.currentTarget.valueAsNumber;
          change(Number.isFinite(value) ? value : '');
        }}
      />
    );
  const text = typeof value === 'string' ? value : '';
  return question.kind === 'short' ? (
    <Input
      aria-label={question.prompt}
      placeholder={t('answer_placeholder')}
      maxLength={2000}
      value={text}
      onChange={(event) => change(event.target.value)}
    />
  ) : (
    <Textarea
      aria-label={question.prompt}
      placeholder={t('answer_placeholder')}
      maxLength={2000}
      rows={4}
      value={text}
      onChange={(event) => change(event.target.value)}
    />
  );
}

function AttemptForm({
  attempt,
  busy,
  canSubmit,
  run,
  live,
}: {
  attempt: Attempt;
  busy: boolean;
  canSubmit: boolean;
  live?: LiveAssessment;
  run: (operation: UpskiiNativeAction) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  const liveText = useTranslations('meet.call.upskii.live');
  const hostPaced = live?.run.mode === 'host-paced';
  const finalQuestion =
    !hostPaced || live.run.questionIndex + 1 === live.run.questionCount;
  const [draft, setDraft] = useState<LiveAssessmentDraft>(() => {
    const local = live?.draft.current;
    const saved = local && local.attemptId === attempt.id ? local : undefined;
    return {
      attemptId: attempt.id,
      answers: { ...attempt.answers, ...saved?.answers },
      leaderboardOptIn: saved?.leaderboardOptIn ?? false,
    };
  });
  const updateDraft = (next: LiveAssessmentDraft) => {
    setDraft(next);
    if (live) live.draft.current = next;
  };
  const [error, setError] = useState<
    'invalid_answers' | 'answers_too_long' | null
  >(null);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !canSubmit || !finalQuestion) return;
        const operation: Submit = {
          action: 'submit',
          attemptId: attempt.id,
          ...(live?.run.leaderboard && draft.leaderboardOptIn
            ? { leaderboardOptIn: true }
            : {}),
          answers: (hostPaced
            ? Object.keys(draft.answers)
            : attempt.questions.map(({ id }) => id)
          ).flatMap((id) => {
            const value = Object.hasOwn(draft.answers, id)
              ? draft.answers[id]
              : undefined;
            return value === undefined ||
              value === '' ||
              (Array.isArray(value) && !value.length)
              ? []
              : [{ questionId: id, value }];
          }),
        };
        if (!upskiiNativeAction.safeParse(operation).success) {
          setError('invalid_answers');
          return;
        }
        if (
          new TextEncoder().encode(JSON.stringify(operation)).byteLength >
          UPSKII_NATIVE_REQUEST_LIMIT - 512
        ) {
          setError('answers_too_long');
          return;
        }
        setError(null);
        run(operation);
      }}
    >
      {!live && attempt.deadlineAt && (
        <p className="text-muted-foreground text-sm">
          {t('deadline', {
            deadline: format.dateTime(new Date(attempt.deadlineAt), {
              timeZone,
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          })}
        </p>
      )}
      <ol className="space-y-3">
        {attempt.questions.map((question, index) => (
          <li key={question.id}>
            <fieldset
              disabled={busy || !canSubmit}
              className="space-y-2 rounded-xl border p-3"
            >
              <legend className="wrap-break-word px-1 font-medium text-sm">
                {(hostPaced ? live.run.questionIndex : index) + 1}.{' '}
                {question.prompt}
              </legend>
              <AnswerInput
                question={question}
                value={
                  Object.hasOwn(draft.answers, question.id)
                    ? draft.answers[question.id]
                    : undefined
                }
                change={(value) =>
                  updateDraft({
                    ...draft,
                    answers: { ...draft.answers, [question.id]: value },
                  })
                }
              />
            </fieldset>
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {t(error)}
        </p>
      )}
      {canSubmit && finalQuestion && live?.run.leaderboard && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={draft.leaderboardOptIn}
            disabled={busy}
            onCheckedChange={(value) =>
              updateDraft({ ...draft, leaderboardOptIn: value === true })
            }
          />
          {liveText('leaderboard_opt_in')}
        </label>
      )}
      {canSubmit && finalQuestion && (
        <Button type="submit" disabled={busy}>
          {t('submit')}
        </Button>
      )}
    </form>
  );
}

export function UpskiiNativeAssessment({
  attempt,
  busy,
  allowedActions,
  run,
  live,
}: Pick<Assessment, 'attempt'> & {
  busy: boolean;
  allowedActions: UpskiiNativeState['allowedActions'];
  live?: LiveAssessment;
  run: (operation: UpskiiNativeAction) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  switch (attempt.status) {
    case 'ready':
      if (!allowedActions?.includes('start'))
        return <p>{t('consent_required')}</p>;
      return (
        <Button disabled={busy} onClick={() => run({ action: 'start' })}>
          {t('start')}
        </Button>
      );
    case 'unavailable':
      return (
        <p className="text-muted-foreground text-sm">
          {t('attempt_unavailable')}
        </p>
      );
    case 'submitted':
      return (
        <div role="status" className="space-y-1">
          <p className="font-medium">{t('submitted')}</p>
          {attempt.score !== null && attempt.maxScore !== null && (
            <p>
              {t('score', { score: attempt.score, total: attempt.maxScore })}
            </p>
          )}
        </div>
      );
    case 'in_progress':
      return (
        <div className="space-y-3">
          {!allowedActions?.includes('submit') && (
            <p>{t('consent_required')}</p>
          )}
          <AttemptForm
            key={JSON.stringify([attempt.id, live?.run.questionIndex])}
            live={live}
            attempt={attempt}
            busy={busy}
            canSubmit={allowedActions?.includes('submit') ?? false}
            run={run}
          />
        </div>
      );
  }
}
