import { CalendarDays } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import {
  type ComponentProps,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useI18n } from '../i18n';
import { readDay, readTime, unfinished, writeDay } from '../lib/date-input';
import { showDate } from '../lib/dates';
import type { FirstDay } from './date-calendar';
import { Loading } from './loading';

const DateCalendar = lazy(() => import('./date-calendar'));

type Shared = Pick<
  ComponentProps<'input'>,
  | 'id'
  | 'required'
  | 'disabled'
  | 'autoFocus'
  | 'aria-label'
  | 'aria-describedby'
  | 'onKeyDown'
>;
interface FieldProps extends Shared {
  /** What is stored: YYYY-MM-DD, or HH:MM. Empty for nothing. */
  value: string;
  /** Called with a complete value, or an empty string once the field is cleared. Never for half a date. */
  onChange: (value: string) => void;
  className?: string;
}

/** Keeps what is being typed until it means something. A value set from outside replaces it. */
function useTyped(
  value: string,
  limit: number,
  show: (value: string) => string,
  read: (text: string) => string | null,
  onChange: (value: string) => void
) {
  const [draft, setDraft] = useState<{ text: string; values: string[] }>();
  const [left, setLeft] = useState(false);
  const text = draft?.values.includes(value) ? draft.text : show(value);
  // Keep the full paste visible. A valid prefix is never an answer.
  const found = text.length > limit ? null : read(text);
  return {
    text,
    wrong: found === null,
    /** Shown only once the field is left, not while it is being typed. */
    marked: found === null && left,
    type: (next: string) => {
      const typed = next.length > limit || unfinished(next) ? null : read(next);
      // Where nothing is not allowed, the old value stays while the field is emptied to write another.
      setDraft({
        text: next,
        values: typed ? [typed] : typed === null ? [value] : ['', value],
      });
      setLeft(false);
      if (typed !== null && typed !== value) onChange(typed);
    },
    /** Reads what was left unfinished, before anything else uses the value. */
    settle: () =>
      flushSync(() => {
        setLeft(true);
        if (found === null) return;
        setDraft(undefined);
        if (found !== value && !(found === '' && draft)) onChange(found);
      }),
  };
}

/** The newest version of a handler, for calling it after `settle`. */
function useLatest<Value>(value: Value) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Says why a form cannot be saved, in Lumen's language. */
function useProblem(problem: string) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.setCustomValidity(problem), [problem]);
  return ref;
}

/** A day, typed or picked from a calendar. Alt and the down arrow open the calendar. */
export function DateInput({
  value,
  onChange,
  min,
  max,
  firstDay,
  className,
  onBlur,
  onKeyDown,
  ...input
}: FieldProps & {
  min?: string;
  max?: string;
  firstDay?: FirstDay;
  /** The field and its calendar were both left. */
  onBlur?: () => void;
}) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const after = useLatest({ onBlur, onKeyDown });
  const typed = useTyped(value, 20, writeDay, readDay, onChange);
  const problem = typed.wrong
    ? t('date.wrong')
    : value && min && value < min
      ? t('date.early', { date: showDate(min, language) })
      : value && max && value > max
        ? t('date.late', { date: showDate(max, language) })
        : '';
  const marked = typed.marked || (!typed.wrong && Boolean(problem));
  const ref = useProblem(problem);
  return (
    <div
      ref={frame}
      className={cn('relative h-9 w-full min-w-36', className)}
      onBlur={(event) => {
        if (open || frame.current?.contains(event.relatedTarget)) return;
        typed.settle();
        after.current.onBlur?.();
      }}
    >
      <Input
        {...input}
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className="h-full pr-9 tabular-nums"
        placeholder={t('date.hint')}
        value={typed.text}
        aria-invalid={marked || undefined}
        title={marked ? problem : undefined}
        onChange={(event) => typed.type(event.target.value)}
        onKeyDown={(event) => {
          if (event.altKey && event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            return;
          }
          if (event.key === 'Enter') typed.settle();
          after.current.onKeyDown?.(event);
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={input.disabled}
            aria-label={t('date.open')}
            title={t('date.open')}
            onMouseDown={(event) => event.preventDefault()}
            className="absolute inset-y-0 right-0 grid w-9 place-items-center rounded-r-md text-muted-foreground outline-none hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <CalendarDays aria-hidden="true" className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label={t('date.calendar')}
          className="w-72 max-w-[calc(100vw-1rem)] p-3"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            ref.current?.focus();
          }}
        >
          <Suspense fallback={<Loading className="h-72" />}>
            <DateCalendar
              value={value}
              min={min}
              max={max}
              firstDay={firstDay}
              onPick={(day) => {
                setOpen(false);
                if (day !== value) onChange(day);
              }}
            />
          </Suspense>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** A time of day, typed in any usual way and shown on a 24-hour clock. */
export function TimeInput({
  value,
  onChange,
  className,
  onKeyDown,
  ...input
}: FieldProps) {
  const after = useLatest(onKeyDown);
  const { t } = useI18n();
  const typed = useTyped(value, 10, (time) => time, readTime, onChange);
  const problem = typed.wrong ? t('date.wrongTime') : '';
  const ref = useProblem(problem);
  return (
    <Input
      {...input}
      ref={ref}
      type="text"
      autoComplete="off"
      className={cn('tabular-nums', className)}
      placeholder={t('date.timeHint')}
      value={typed.text}
      aria-invalid={typed.marked || undefined}
      title={typed.marked ? problem : undefined}
      onChange={(event) => typed.type(event.target.value)}
      onBlur={typed.settle}
      onKeyDown={(event) => {
        if (event.key === 'Enter') typed.settle();
        after.current?.(event);
      }}
    />
  );
}

/** A day and a time as one value, YYYY-MM-DDTHH:MM. It is empty when the day is. */
export function DateTimeInput({
  value,
  onChange,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [day = '', time = ''] = value.split('T');
  return (
    <div role="group" aria-label={label} className="flex min-w-0 gap-1.5">
      <DateInput
        aria-label={`${label}, ${t('date.day')}`}
        className={className}
        value={day}
        onChange={(next) => onChange(next && `${next}T${time || '00:00'}`)}
      />
      <TimeInput
        aria-label={`${label}, ${t('date.time')}`}
        className={cn('w-20 shrink-0', className)}
        value={time}
        disabled={!day}
        onChange={(next) => onChange(`${day}T${next || '00:00'}`)}
      />
    </div>
  );
}
