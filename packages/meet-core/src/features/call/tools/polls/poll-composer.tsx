'use client';

import { Play, Plus, Save, Sparkles, X } from '@tuturuuu/icons';
import {
  type PollDefinition,
  type ProjectedPoll,
  pollDefinitionSchema,
} from '@tuturuuu/realtime/meet/room-polls';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { MiraAdultNotice } from '../../../live-assistant/mira-adult-notice';
import type { PollActionResult } from '../../lib/polls-client';
import type { PollAction } from '../../server/polls';
import { ToolAction, ToolIconAction } from '../tool-ui';
import { PollFormatPicker } from './poll-format-picker';
import {
  blankChoices,
  type Choice,
  MAX_CHOICES,
  PollOptionsEditor,
} from './poll-options-editor';

/**
 * A host's poll composer. Closed, it offers New poll and Draft with Mira with
 * the one 18+ notice; open, it edits the format, question, choices,
 * selection limit and anonymity, then starts the poll or saves a draft.
 */
export function PollComposer({
  busy,
  locale,
  onSubmit,
  draft,
  onCancel,
  trailing,
}: {
  busy: boolean;
  locale: 'en' | 'vi';
  onSubmit: (action: PollAction) => Promise<PollActionResult>;
  draft?: ProjectedPoll;
  onCancel?: () => void;
  /** A toolbar control kept at the end of the row, such as a preview toggle. */
  trailing?: ReactNode;
}) {
  const t = useTranslations('meet.call.polls');
  const id = useId();
  const draftOptions = draft && 'options' in draft ? draft.options : undefined;
  const [mode, setMode] = useState<'manual' | 'mira' | undefined>(
    draft ? 'manual' : undefined
  );
  const [type, setType] = useState<PollDefinition['type']>(
    draft?.type ?? 'single_choice'
  );
  const [question, setQuestion] = useState(draft?.question ?? '');
  const [choices, setChoices] = useState<Choice[]>(
    () =>
      draftOptions?.map(({ label }, key) => ({ key, label })) ?? blankChoices()
  );
  const [limit, setLimit] = useState(
    draft?.type === 'multiple_choice' ? draft.maxChoices : 2
  );
  const [scale, setScale] = useState(draft?.type === 'rating' ? draft.max : 5);
  const [anonymous, setAnonymous] = useState(draft?.anonymous ?? false);
  const [modelAnswer, setModelAnswer] = useState(
    draft && 'modelAnswer' in draft ? (draft.modelAnswer ?? '') : ''
  );
  const answerType = type === 'short_answer' || type === 'long_answer';
  const [invalid, setInvalid] = useState(false);
  const withChoices = type === 'single_choice' || type === 'multiple_choice';

  const reset = () => {
    onCancel?.();
    setMode(undefined);
    setQuestion('');
    setChoices(blankChoices());
    setInvalid(false);
  };
  const definition = () => {
    const options = choices
      .map((choice) => choice.label.trim())
      .filter(Boolean);
    return pollDefinitionSchema.safeParse({
      type,
      question,
      ...(type === 'single_choice'
        ? { options }
        : type === 'multiple_choice'
          ? { options, maxChoices: limit }
          : type === 'rating'
            ? { min: 1, max: scale }
            : answerType && modelAnswer.trim()
              ? { modelAnswer }
              : {}),
    });
  };
  const submit = async (start: boolean) => {
    if (mode === 'mira') {
      if (
        !question.trim() ||
        (type === 'multiple_choice' &&
          (!Number.isInteger(limit) || limit < 1 || limit > MAX_CHOICES))
      )
        return setInvalid(true);
      setInvalid(false);
      try {
        const result = await onSubmit({
          action: 'mira_draft',
          prompt: question,
          format:
            type === 'multiple_choice' ? { type, maxChoices: limit } : { type },
          anonymous,
          locale,
        });
        if (result.pollId) reset();
      } catch {
        // The mutation keeps the error; the form keeps the inputs.
      }
      return;
    }
    const parsed = definition();
    if (!parsed.success) return setInvalid(true);
    setInvalid(false);
    try {
      if (draft) {
        await onSubmit({
          action: 'edit',
          pollId: draft.id,
          definition: parsed.data,
          anonymous,
        });
        reset();
        return;
      }
      const created = await onSubmit({
        action: 'create',
        definition: parsed.data,
        anonymous,
      });
      reset();
      if (start && created.pollId)
        await onSubmit({ action: 'launch', pollId: created.pollId });
    } catch {
      // The mutation keeps the error; the form keeps the inputs.
    }
  };

  if (!mode)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex flex-wrap gap-2">
          <ToolAction
            variant="default"
            icon={Plus}
            label={t('new_poll')}
            disabled={busy}
            onClick={() => setMode('manual')}
          />
          <ToolAction
            icon={Sparkles}
            label={t('mira_draft')}
            aria-describedby={`${id}-adults`}
            disabled={busy}
            onClick={() => setMode('mira')}
          />
        </div>
        <MiraAdultNotice
          id={`${id}-adults`}
          className="min-w-0 grow basis-48 @3xl:grow-0 @3xl:basis-auto"
        />
        {trailing && <div className="ms-auto">{trailing}</div>}
      </div>
    );

  const manual = mode === 'manual';
  return (
    <form
      aria-labelledby={`${id}-title`}
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submit(true);
      }}
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4 text-sm"
    >
      <div className="flex items-center gap-2">
        <h3
          id={`${id}-title`}
          className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-base"
        >
          {!manual && <Sparkles aria-hidden className="size-4" />}
          {t(draft ? 'edit_draft' : manual ? 'new_poll' : 'mira_draft')}
        </h3>
        {trailing}
        <ToolIconAction
          icon={X}
          label={t('cancel')}
          disabled={busy}
          onClick={reset}
        />
      </div>
      <div className="grid gap-1.5">
        <Label id={`${id}-type`}>{t('format')}</Label>
        <PollFormatPicker
          value={type}
          onChange={setType}
          labelledBy={`${id}-type`}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-question`}>
          {t(manual ? 'question' : 'mira_topic')}
        </Label>
        <Textarea
          id={`${id}-question`}
          autoFocus
          maxLength={manual ? 240 : 600}
          required
          rows={2}
          placeholder={t(manual ? 'placeholder_question' : 'placeholder_topic')}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </div>
      {manual && withChoices && (
        <PollOptionsEditor
          choices={choices}
          onChange={setChoices}
          multiple={type === 'multiple_choice'}
        />
      )}
      {type === 'multiple_choice' && (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-limit`}>{t('max_choices')}</Label>
          <Input
            id={`${id}-limit`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_CHOICES}
            required
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="w-20 text-center tabular-nums"
            placeholder={t('placeholder_limit')}
            value={limit || ''}
            onChange={(event) => setLimit(Number(event.target.value))}
          />
        </div>
      )}
      {manual && answerType && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-model`}>{t('model_answer')}</Label>
          <Textarea
            id={`${id}-model`}
            rows={2}
            maxLength={1000}
            placeholder={t('placeholder_model_answer')}
            value={modelAnswer}
            onChange={(event) => setModelAnswer(event.target.value)}
          />
        </div>
      )}
      {manual && type === 'rating' && (
        <div className="flex items-center justify-between gap-3">
          <Label id={`${id}-scale`}>{t('scale')}</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-labelledby={`${id}-scale`}
            value={String(scale)}
            onValueChange={(next) => next && setScale(next === '10' ? 10 : 5)}
          >
            {[5, 10].map((max) => (
              <ToggleGroupItem
                key={max}
                value={String(max)}
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="px-3 tabular-nums"
              >
                {t('range', { min: 1, max })}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-anonymous`}>{t('anonymous')}</Label>
        <Switch
          id={`${id}-anonymous`}
          checked={anonymous}
          onCheckedChange={setAnonymous}
        />
      </div>
      {invalid && (
        <p role="alert" className="text-destructive">
          {t('invalid')}
        </p>
      )}
      {!manual && <MiraAdultNotice id={`${id}-adults`} />}
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {manual ? (
          <>
            {!draft && (
              <ToolAction
                type="submit"
                variant="default"
                icon={Play}
                label={t('start')}
                busy={busy}
              />
            )}
            <ToolAction
              icon={Save}
              label={t('save_draft')}
              variant={draft ? 'default' : 'outline'}
              disabled={busy}
              onClick={() => void submit(false)}
            />
          </>
        ) : (
          <ToolAction
            type="submit"
            variant="default"
            icon={Sparkles}
            label={t('mira_draft')}
            aria-describedby={`${id}-adults`}
            busy={busy}
          />
        )}
      </div>
    </form>
  );
}
