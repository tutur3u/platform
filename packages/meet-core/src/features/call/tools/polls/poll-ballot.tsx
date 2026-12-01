'use client';

import { CircleCheck, Pencil, Send } from '@tuturuuu/icons';
import type {
  PollResponse,
  ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Textarea } from '@tuturuuu/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ToolAction } from '../tool-ui';
import { answerLimit, PollAnswerField } from './poll-answer-field';

const choiceRowClass =
  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
  'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 font-normal leading-snug transition-colors hover:bg-accent has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-disabled:hover:bg-transparent';

export function responseSummary(poll: ProjectedPoll, response: PollResponse) {
  if ('text' in response) return response.text;
  if (response.type === 'rating') return String(response.rating);
  const ids =
    response.type === 'single_choice'
      ? [response.optionId]
      : response.optionIds;
  return 'options' in poll
    ? poll.options
        .filter(({ id }) => ids.includes(id))
        .map(({ label }) => label)
        .join(', ')
    : '';
}

/**
 * The attendee's ballot: a radio list for one choice, a checkbox list with a
 * live "n of max" count for several, a rating scale, or a text answer. Once a
 * response is recorded it collapses to a submitted state until changed.
 */
export function PollBallot({
  poll,
  busy,
  onVote,
}: {
  poll: ProjectedPoll;
  busy: boolean;
  onVote: (response: PollResponse) => void;
}) {
  const t = useTranslations('meet.call.polls');
  const id = useId();
  const draft = poll.status === 'draft';
  const [editing, setEditing] = useState(!poll.myResponse);
  const [response, setResponse] = useState<PollResponse | null>(
    poll.myResponse
  );

  if (poll.myResponse && !editing)
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-xl border px-3 py-2.5"
      >
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{t('submitted')}</p>
          <p className="line-clamp-2 wrap-break-word text-muted-foreground text-xs">
            {responseSummary(poll, poll.myResponse)}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="shrink-0 rounded-full"
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-4" />
          {t('change_response')}
        </Button>
      </div>
    );

  const selected =
    response?.type === 'multiple_choice'
      ? response.optionIds
      : response?.type === 'single_choice'
        ? [response.optionId]
        : [];
  const text = response && 'text' in response ? response.text : '';
  const valid =
    !!response &&
    (response.type === 'multiple_choice'
      ? selected.length > 0
      : 'text' in response
        ? text.trim().length > 0
        : true);
  const atLimit =
    poll.type === 'multiple_choice' && selected.length >= poll.maxChoices;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!draft && response && valid) onVote(response);
      }}
    >
      <fieldset
        disabled={busy || draft}
        className="flex min-w-0 flex-col gap-2"
      >
        <legend className="sr-only">{poll.question}</legend>
        {poll.type === 'multiple_choice' && (
          <div
            id={`${id}-limit`}
            className="flex items-baseline justify-between gap-3 text-xs"
          >
            <span className="text-muted-foreground">
              {t('choose_up_to', { count: poll.maxChoices })}
            </span>
            <span
              aria-live="polite"
              className={cn(
                'tabular-nums',
                atLimit
                  ? 'font-medium text-foreground'
                  : 'text-muted-foreground'
              )}
            >
              {t('selected_count', {
                count: selected.length,
                max: poll.maxChoices,
              })}
            </span>
          </div>
        )}
        {poll.type === 'single_choice' && (
          <RadioGroup
            aria-label={poll.question}
            className="gap-2"
            value={selected[0] ?? ''}
            onValueChange={(optionId) =>
              setResponse({ type: 'single_choice', optionId })
            }
          >
            {poll.options.map((option) => (
              <Label
                key={option.id}
                htmlFor={`${id}-${option.id}`}
                className={choiceRowClass}
              >
                <RadioGroupItem
                  id={`${id}-${option.id}`}
                  value={option.id}
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  className="border-muted-foreground/50"
                />
                <span className="min-w-0 wrap-break-word">{option.label}</span>
              </Label>
            ))}
          </RadioGroup>
        )}
        {poll.type === 'multiple_choice' &&
          poll.options.map((option) => {
            const checked = selected.includes(option.id);
            return (
              <Label
                key={option.id}
                htmlFor={`${id}-${option.id}`}
                className={choiceRowClass}
              >
                <Checkbox
                  id={`${id}-${option.id}`}
                  aria-describedby={`${id}-limit`}
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  className="border-muted-foreground/50"
                  checked={checked}
                  disabled={atLimit && !checked}
                  onCheckedChange={() =>
                    setResponse({
                      type: 'multiple_choice',
                      optionIds: checked
                        ? selected.filter((value) => value !== option.id)
                        : [...selected, option.id],
                    })
                  }
                />
                <span className="min-w-0 wrap-break-word">{option.label}</span>
              </Label>
            );
          })}
        {poll.type === 'rating' && (
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label={poll.question}
            className="w-full"
            value={response?.type === 'rating' ? String(response.rating) : ''}
            onValueChange={(value) =>
              value && setResponse({ type: 'rating', rating: Number(value) })
            }
          >
            {Array.from(
              { length: poll.max - poll.min + 1 },
              (_, index) => index + poll.min
            ).map((rating) => (
              <ToggleGroupItem
                key={rating}
                value={String(rating)}
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="h-10 flex-1 tabular-nums"
              >
                {rating}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        {!draft && answerLimit(poll.type) && (
          <PollAnswerField
            id={`${id}-answer`}
            type={poll.type as 'short_answer' | 'long_answer'}
            value={text}
            onChange={(value) =>
              setResponse({
                type: poll.type as 'short_answer' | 'long_answer',
                text: value,
              })
            }
          />
        )}
        {!draft &&
          (poll.type === 'word_cloud' || poll.type === 'open_text') && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-text`}>{t('your_answer')}</Label>
              {poll.type === 'word_cloud' ? (
                <Input
                  id={`${id}-text`}
                  value={text}
                  maxLength={60}
                  placeholder={t('placeholder_short')}
                  onChange={(event) =>
                    setResponse({
                      type: 'word_cloud',
                      text: event.target.value,
                    })
                  }
                />
              ) : (
                <Textarea
                  id={`${id}-text`}
                  value={text}
                  rows={3}
                  maxLength={500}
                  placeholder={t('placeholder_long')}
                  onChange={(event) =>
                    setResponse({ type: 'open_text', text: event.target.value })
                  }
                />
              )}
            </div>
          )}
        {!draft && (
          <div className="mt-1 flex flex-wrap gap-2">
            <ToolAction
              type="submit"
              variant="default"
              icon={Send}
              label={t(poll.myResponse ? 'update_vote' : 'vote')}
              disabled={!valid}
              busy={busy}
            />
            {poll.myResponse && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="rounded-full"
                onClick={() => {
                  setResponse(poll.myResponse);
                  setEditing(false);
                }}
              >
                {t('cancel')}
              </Button>
            )}
          </div>
        )}
      </fieldset>
    </form>
  );
}
