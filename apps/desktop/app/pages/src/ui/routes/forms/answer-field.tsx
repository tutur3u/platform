import { ArrowDown, ArrowUp, Star } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { DateInput, TimeInput } from '../../components/date-input';
import { useI18n } from '../../i18n';
import { move } from './draft';
import { NPS_SCORES } from './scores';
import type { FormAnswerValue, FormDefinitionQuestion } from './web/types';
import { plain } from './words';

const INPUTS = {
  email: 'email',
  phone: 'tel',
  number: 'decimal',
  url: 'url',
  short_text: 'text',
} as const;

/** Where somebody answers one question while trying the form out. `labels` names the question and what is wrong with the answer. */
export function AnswerField({
  question,
  value,
  labels,
  onChange,
}: {
  question: FormDefinitionQuestion;
  value: FormAnswerValue | undefined;
  labels: { title: string; about?: string; isWrong: boolean };
  onChange: (value: FormAnswerValue) => void;
}) {
  const { t } = useI18n();
  const { type, options, settings } = question;
  const text = typeof value === 'string' ? value : '';
  const several = Array.isArray(value) ? value : [];
  const named = {
    'aria-labelledby': labels.title,
    'aria-describedby': labels.about,
    'aria-invalid': labels.isWrong || undefined,
  };
  const row =
    'flex w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm has-checked:border-primary has-checked:bg-accent hover:bg-accent';
  const typed = {
    ...named,
    autoComplete: 'off',
    placeholder: settings.placeholder ?? '',
    value: text,
  };
  switch (type) {
    case 'short_text':
    case 'email':
    case 'phone':
    case 'number':
    case 'url':
      return (
        <Input
          {...typed}
          inputMode={INPUTS[type]}
          spellCheck={type === 'short_text'}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'long_text':
      return (
        <Textarea
          {...typed}
          rows={4}
          className="field-sizing-content min-h-24"
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'single_choice':
    case 'multiple_choice': {
      const isOne = type === 'single_choice';
      return (
        <div
          role={isOne ? 'radiogroup' : 'group'}
          {...named}
          className={
            settings.optionLayout === 'grid'
              ? 'grid gap-2 sm:grid-cols-2'
              : 'space-y-2'
          }
        >
          {options.map((option) => (
            <label key={option.id} className={row} data-focus-frame="">
              <input
                type={isOne ? 'radio' : 'checkbox'}
                name={question.id}
                className="size-4 shrink-0 accent-primary"
                checked={
                  isOne ? text === option.value : several.includes(option.value)
                }
                onChange={(event) =>
                  onChange(
                    isOne
                      ? option.value
                      : event.target.checked
                        ? [...several, option.value]
                        : several.filter((one) => one !== option.value)
                  )
                }
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {plain(option.label) || t('forms.choice')}
              </span>
            </label>
          ))}
        </div>
      );
    }
    case 'dropdown':
      return (
        <Select value={text} onValueChange={onChange}>
          <SelectTrigger {...named} className="w-full">
            <SelectValue placeholder={t('forms.choose')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.value}>
                {plain(option.label) || t('forms.choice')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'ranking': {
      const ranked = (
        several.length
          ? several.flatMap(
              (one) => options.find((option) => option.value === one) ?? []
            )
          : options
      ).map((option) => ({ ...option, id: option.value }));
      return (
        <div role="group" {...named} className="space-y-2">
          <ol className="space-y-2">
            {ranked.map((option, index) => {
              const label = plain(option.label) || t('forms.choice');
              const go = (by: -1 | 1) =>
                onChange(move(ranked, option.id, by).map((one) => one.value));
              return (
                <li
                  key={option.id}
                  className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
                >
                  <span className="w-5 text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {label}
                  </span>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={!index}
                    aria-label={`${label}: ${t('forms.up')}`}
                    title={t('forms.up')}
                    onClick={() => go(-1)}
                  >
                    <ArrowUp aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={index === ranked.length - 1}
                    aria-label={`${label}: ${t('forms.down')}`}
                    title={t('forms.down')}
                    onClick={() => go(1)}
                  >
                    <ArrowDown aria-hidden="true" className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ol>
          {!several.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChange(ranked.map((one) => one.value))}
            >
              {t('forms.keepOrder')}
            </Button>
          )}
        </div>
      );
    }
    case 'linear_scale':
    case 'rating':
    case 'nps': {
      const low = type === 'linear_scale' ? (settings.scaleMin ?? 1) : 1;
      const high =
        type === 'rating'
          ? (settings.ratingMax ?? 5)
          : (settings.scaleMax ?? 5);
      const scores =
        type === 'nps'
          ? NPS_SCORES
          : options.length
            ? options
                .map((option) => Number(option.value))
                .filter(Number.isFinite)
            : Array.from(
                { length: Math.max(0, high - low + 1) },
                (_, index) => low + index
              );
      return (
        <div className="w-fit max-w-full space-y-1.5">
          <div role="radiogroup" {...named} className="flex flex-wrap gap-1.5">
            {scores.map((score) => (
              <label
                key={score}
                data-focus-frame=""
                className={cn(
                  'flex size-10 cursor-pointer items-center justify-center rounded-lg border text-sm tabular-nums hover:bg-accent',
                  text === String(score) &&
                    'border-primary bg-accent font-semibold'
                )}
              >
                <input
                  type="radio"
                  name={question.id}
                  className="sr-only"
                  aria-label={String(score)}
                  checked={text === String(score)}
                  onChange={() => onChange(String(score))}
                />
                {type === 'rating' ? (
                  <Star
                    aria-hidden="true"
                    className={cn(
                      'size-5',
                      text && score <= Number(text) && 'fill-current'
                    )}
                  />
                ) : (
                  score
                )}
              </label>
            ))}
          </div>
          {(settings.minLabel || settings.maxLabel) && (
            <div className="flex justify-between gap-4 text-muted-foreground text-xs">
              <span>{settings.minLabel}</span>
              <span className="text-right">{settings.maxLabel}</span>
            </div>
          )}
        </div>
      );
    }
    case 'date':
      return (
        <DateInput
          aria-label={plain(question.title)}
          aria-describedby={labels.about}
          value={text}
          onChange={onChange}
        />
      );
    case 'time':
      return (
        <TimeInput
          aria-label={plain(question.title)}
          aria-describedby={labels.about}
          value={text}
          onChange={onChange}
        />
      );
    default:
      return null;
  }
}
