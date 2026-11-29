'use client';

import {
  UPSKII_NATIVE_REQUEST_LIMIT,
  upskiiNativeAction,
  type UpskiiNativeAction,
  type UpskiiNativeAnswer,
  type UpskiiNativeQuestion,
  type UpskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';

type Assessment = Extract<UpskiiNativeState['content'], { kind: 'assessment' }>;
type Attempt = Extract<Assessment['attempt'], { status: 'in_progress' }>;
type Submit = Extract<UpskiiNativeAction, { action: 'submit' }>;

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
}: {
  attempt: Attempt;
  busy: boolean;
  canSubmit: boolean;
  run: (operation: UpskiiNativeAction) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  const format = useFormatter();
  const [answers, setAnswers] = useState(attempt.answers ?? {});
  const [error, setError] = useState<
    'invalid_answers' | 'answers_too_long' | null
  >(null);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !canSubmit) return;
        const operation: Submit = {
          action: 'submit',
          attemptId: attempt.id,
          answers: attempt.questions.flatMap(({ id }) => {
            const value = answers[id];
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
      {attempt.deadlineAt && (
        <p className="text-muted-foreground text-sm">
          {t('deadline', {
            deadline: format.dateTime(new Date(attempt.deadlineAt), {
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
                {index + 1}. {question.prompt}
              </legend>
              <AnswerInput
                question={question}
                value={answers[question.id]}
                change={(value) =>
                  setAnswers((prev) => ({ ...prev, [question.id]: value }))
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
      {canSubmit && (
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
}: Pick<Assessment, 'attempt'> & {
  busy: boolean;
  allowedActions: UpskiiNativeState['allowedActions'];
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
            key={attempt.id}
            attempt={attempt}
            busy={busy}
            canSubmit={allowedActions?.includes('submit') ?? false}
            run={run}
          />
        </div>
      );
  }
}
