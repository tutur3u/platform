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
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useRef, useState } from 'react';
import { MiraAdultNotice } from '../../../live-assistant/mira-adult-notice';
import type { PollActionResult } from '../../lib/polls-client';
import type { PollAction } from '../../server/polls';
import { ToolAction, ToolIconAction } from '../tool-ui';

const types = [
  'single_choice',
  'multiple_choice',
  'rating',
  'word_cloud',
  'open_text',
] as const;
export const pollSelectClass =
  'h-9 w-full rounded-full border border-input bg-background px-3.5 text-foreground text-sm focus-visible:outline-2 focus-visible:outline-ring';
const MAX_CHOICES = 10;

type Choice = { key: number; label: string };

export function PollComposer({
  busy,
  locale,
  onSubmit,
  draft,
  onCancel,
}: {
  busy: boolean;
  locale: 'en' | 'vi';
  onSubmit: (action: PollAction) => Promise<PollActionResult>;
  draft?: ProjectedPoll;
  onCancel?: () => void;
}) {
  const t = useTranslations('meet.call.polls');
  const id = useId();
  const draftOptions = draft && 'options' in draft ? draft.options : undefined;
  const nextKey = useRef(draftOptions?.length ?? 2);
  const [mode, setMode] = useState<'manual' | 'mira' | undefined>(
    draft ? 'manual' : undefined
  );
  const [type, setType] = useState<PollDefinition['type']>(
    draft?.type ?? 'single_choice'
  );
  const [question, setQuestion] = useState(draft?.question ?? '');
  const [choices, setChoices] = useState<Choice[]>(
    () =>
      draftOptions?.map(({ label }, key) => ({ key, label })) ?? [
        { key: 0, label: '' },
        { key: 1, label: '' },
      ]
  );
  const [limit, setLimit] = useState(
    draft?.type === 'multiple_choice' ? draft.maxChoices : 2
  );
  const [scale, setScale] = useState(draft?.type === 'rating' ? draft.max : 5);
  const [anonymous, setAnonymous] = useState(draft?.anonymous ?? false);
  const [invalid, setInvalid] = useState(false);
  const withChoices = type === 'single_choice' || type === 'multiple_choice';

  const reset = () => {
    onCancel?.();
    setMode(undefined);
    setQuestion('');
    setChoices([
      { key: 0, label: '' },
      { key: 1, label: '' },
    ]);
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
      <div className="flex flex-wrap gap-2">
        <ToolAction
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
        <MiraAdultNotice id={`${id}-adults`} className="basis-full" />
      </div>
    );

  return (
    <form
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submit(true);
      }}
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 text-sm"
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-type`}>{t('format')}</Label>
        <select
          id={`${id}-type`}
          className={pollSelectClass}
          value={type}
          onChange={(event) => {
            const selected = types.find(
              (value) => value === event.target.value
            );
            if (selected) setType(selected);
          }}
        >
          {types.map((value) => (
            <option key={value} value={value}>
              {t(value)}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-question`}>
          {t(mode === 'manual' ? 'question' : 'mira_topic')}
        </Label>
        <Textarea
          id={`${id}-question`}
          autoFocus
          maxLength={mode === 'manual' ? 240 : 600}
          required
          rows={2}
          placeholder={t(
            mode === 'manual' ? 'placeholder_question' : 'placeholder_topic'
          )}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </div>
      {mode === 'manual' && withChoices && (
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 font-medium">{t('choices')}</legend>
          {choices.map((choice, index) => (
            <div key={choice.key} className="flex items-center gap-2">
              <Input
                aria-label={t('option_label', { number: index + 1 })}
                maxLength={120}
                placeholder={t('placeholder_option', { number: index + 1 })}
                value={choice.label}
                onChange={(event) =>
                  setChoices((current) =>
                    current.map((entry) =>
                      entry.key === choice.key
                        ? { ...entry, label: event.target.value }
                        : entry
                    )
                  )
                }
              />
              {choices.length > 2 && (
                <ToolIconAction
                  icon={X}
                  label={t('remove_option', { number: index + 1 })}
                  onClick={() =>
                    setChoices((current) =>
                      current.filter((entry) => entry.key !== choice.key)
                    )
                  }
                />
              )}
            </div>
          ))}
          {choices.length < MAX_CHOICES && (
            <ToolAction
              icon={Plus}
              label={t('add_option')}
              variant="ghost"
              className="justify-self-start"
              onClick={() =>
                setChoices((current) => [
                  ...current,
                  { key: nextKey.current++, label: '' },
                ])
              }
            />
          )}
        </fieldset>
      )}
      {type === 'multiple_choice' && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-limit`}>{t('max_choices')}</Label>
          <Input
            id={`${id}-limit`}
            type="number"
            min={1}
            max={MAX_CHOICES}
            required
            placeholder={t('placeholder_limit')}
            value={limit || ''}
            onChange={(event) => setLimit(Number(event.target.value))}
          />
        </div>
      )}
      {mode === 'manual' && type === 'rating' && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-scale`}>{t('scale')}</Label>
          <select
            id={`${id}-scale`}
            className={pollSelectClass}
            value={scale}
            onChange={(event) => setScale(event.target.value === '10' ? 10 : 5)}
          >
            <option value={5}>{t('range', { min: 1, max: 5 })}</option>
            <option value={10}>{t('range', { min: 1, max: 10 })}</option>
          </select>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Switch
          id={`${id}-anonymous`}
          checked={anonymous}
          onCheckedChange={setAnonymous}
        />
        <Label htmlFor={`${id}-anonymous`}>{t('anonymous')}</Label>
      </div>
      {invalid && (
        <p role="alert" className="text-destructive">
          {t('invalid')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {mode === 'manual' ? (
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
              disabled={busy}
              onClick={() => void submit(false)}
            />
          </>
        ) : (
          <>
            <MiraAdultNotice id={`${id}-adults`} className="basis-full" />
            <ToolAction
              type="submit"
              variant="default"
              icon={Sparkles}
              label={t('mira_draft')}
              aria-describedby={`${id}-adults`}
              busy={busy}
            />
          </>
        )}
        <ToolAction
          icon={X}
          label={t('cancel')}
          variant="ghost"
          disabled={busy}
          onClick={reset}
        />
      </div>
    </form>
  );
}
