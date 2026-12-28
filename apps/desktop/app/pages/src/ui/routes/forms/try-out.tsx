import { ArrowLeft, FlaskConical, RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { AnswerField } from './answer-field';
import { type Draft, toDefinition } from './draft';
import { Lines } from './lines';
import {
  answer,
  back,
  begin,
  canGoBack,
  endsHere,
  isUnchecked,
  next,
  progressOf,
  screenOf,
  type Wrong,
} from './tryout';
import { shouldAutoAdvance } from './web/auto-advance';
import { isAnswerableQuestionType } from './web/block-utils';
import type { FormAnswerValue, FormDefinitionQuestion } from './web/types';
import { plain } from './words';

/** The form as people will answer it, under a line that never leaves. Nothing typed here is kept or sent. */
export function TryOutView({ draft }: { draft: Draft }) {
  const { t } = useI18n();
  // While somebody tries it out, the form stands still. The page opens this anew for a changed one.
  const form = useMemo(() => toDefinition(draft), [draft]);
  const [state, setState] = useState(() => begin(form));
  const area = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { settings } = form;
  const place = `${state.stage} ${state.places.length}`;
  const wasAt = useRef(place);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  // The next screen begins at its start, for eyes and for a screen reader.
  useEffect(() => {
    if (wasAt.current !== place) {
      wasAt.current = place;
      area.current?.focus();
    }
  }, [place]);
  const go = () => {
    stop();
    setState((now) => next(form, now));
  };
  const screen = screenOf(form, state);
  const reply = (
    question: FormDefinitionQuestion,
    value: FormAnswerValue,
    answerable: number
  ) => {
    stop();
    setState((now) => answer(now, question.id, value));
    const isOn =
      settings.displayMode === 'one_question' && settings.autoAdvance;
    if (
      shouldAutoAdvance({
        enabled: isOn,
        answerableCount: answerable,
        type: question.type,
        value,
      })
    )
      timer.current = setTimeout(go, 600);
  };
  const progress =
    state.stage === 'questions' && settings.showProgressBar
      ? progressOf(form, state)
      : null;
  return (
    <div className="space-y-6">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3 text-sm">
        <FlaskConical aria-hidden="true" className="size-4 shrink-0" />
        <p className="min-w-0 flex-1">
          <strong>{t('forms.tryOut')}.</strong> {t('forms.tryOutHint')}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            stop();
            setState(begin(form));
          }}
        >
          <RotateCcw aria-hidden="true" />
          {t('forms.again')}
        </Button>
      </div>
      <div
        ref={area}
        tabIndex={-1}
        className="mx-auto max-w-xl space-y-6 outline-none"
      >
        {state.stage === 'welcome' && (
          <>
            <h2 className="font-semibold text-2xl [overflow-wrap:anywhere]">
              {plain(settings.welcomeTitle) ||
                plain(form.title) ||
                t('forms.untitled')}
            </h2>
            <Lines
              text={settings.welcomeDescription || form.description}
              className="text-muted-foreground"
            />
            <Button onClick={go}>
              {settings.welcomeButtonLabel || t('forms.start')}
            </Button>
          </>
        )}
        {state.stage === 'questions' && screen && (
          <form
            className="space-y-6"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              go();
            }}
          >
            {progress && (
              <div className="space-y-1.5">
                <Progress
                  value={progress.progressValue}
                  aria-label={t('forms.progress')}
                />
                <p className="text-muted-foreground text-xs">
                  {t('forms.answered', {
                    count: progress.answeredCount,
                    total: progress.totalQuestions,
                  })}
                </p>
              </div>
            )}
            {screen.isFirstOfSection &&
              (screen.section.title || screen.section.description) && (
                <div className="space-y-1.5">
                  <h2 className="font-semibold text-xl [overflow-wrap:anywhere]">
                    {plain(screen.section.title)}
                  </h2>
                  <Lines
                    text={screen.section.description}
                    className="text-muted-foreground text-sm"
                  />
                </div>
              )}
            {screen.step.questions.map((question) => (
              <Asked
                key={question.id}
                question={question}
                value={state.answers[question.id]}
                wrong={state.wrong[question.id]}
                onChange={(value) =>
                  reply(
                    question,
                    value,
                    screen.step.answerableQuestionIds.length
                  )
                }
              />
            ))}
            <div className="flex gap-2">
              {canGoBack(state) && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    stop();
                    setState(back);
                  }}
                >
                  <ArrowLeft aria-hidden="true" />
                  {t('forms.back')}
                </Button>
              )}
              <Button type="submit" className="ml-auto">
                {t(endsHere(form, state) ? 'forms.finish' : 'forms.next')}
              </Button>
            </div>
          </form>
        )}
        {state.stage === 'done' && (
          <>
            <div role="status" className="space-y-1">
              <h2 className="font-semibold text-xl">{t('forms.tried')}</h2>
              <p className="text-muted-foreground text-sm">
                {t('forms.triedHint')}
              </p>
            </div>
            <div className="space-y-2 rounded-lg border border-dashed p-4">
              <p className="text-muted-foreground text-xs">
                {t('forms.theyWillSee')}
              </p>
              <p className="font-semibold">{settings.confirmationTitle}</p>
              <Lines text={settings.confirmationMessage} className="text-sm" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Asked({
  question,
  value,
  wrong,
  onChange,
}: {
  question: FormDefinitionQuestion;
  value: FormAnswerValue | undefined;
  wrong?: Wrong;
  onChange: (value: FormAnswerValue) => void;
}) {
  const { t } = useI18n();
  const title = plain(question.title);
  if (question.type === 'divider') return <hr />;
  if (question.type === 'image' || question.type === 'youtube')
    return (
      <p className="rounded-lg border border-dashed p-4 text-muted-foreground text-sm">
        {title && <strong className="block text-foreground">{title}</strong>}
        {t('forms.onlyOnline')}
      </p>
    );
  if (!isAnswerableQuestionType(question.type))
    return (
      <div className="space-y-1.5">
        <h3 className="font-semibold [overflow-wrap:anywhere]">{title}</h3>
        <Lines text={question.description} className="text-sm" />
      </div>
    );
  const id = `asked-${question.id}`;
  const about =
    [question.description && `${id}-help`, wrong && `${id}-wrong`]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <div className="space-y-2">
      <h3 id={id} className="font-medium [overflow-wrap:anywhere]">
        {title || t('forms.untitledQuestion')}
        {question.required && (
          <>
            <span aria-hidden="true" className="text-destructive">
              {' '}
              *
            </span>
            <span className="sr-only"> ({t('forms.required')})</span>
          </>
        )}
      </h3>
      {question.description && (
        <div id={`${id}-help`}>
          <Lines
            text={question.description}
            className="text-muted-foreground text-sm"
          />
        </div>
      )}
      <AnswerField
        question={question}
        value={value}
        labels={{ title: id, about, isWrong: Boolean(wrong) }}
        onChange={onChange}
      />
      {isUnchecked(question, value) && (
        <p className="text-muted-foreground text-xs">{t('forms.unchecked')}</p>
      )}
      {wrong && (
        <p id={`${id}-wrong`} role="alert" className="text-destructive text-sm">
          {wrong === 'required'
            ? t('forms.wrong.required')
            : wrong === 'long'
              ? t('forms.wrong.long')
              : question.settings.validationMessage?.trim() ||
                t('forms.wrong.value')}
        </p>
      )}
    </div>
  );
}
