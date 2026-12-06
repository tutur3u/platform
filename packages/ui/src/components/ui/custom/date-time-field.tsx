'use client';

import { CalendarIcon, Clock } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { enUS, vi } from 'date-fns/locale';
import { useMemo, useState } from 'react';
import { Button } from '../button';
import { Calendar } from '../calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../select';
import {
  timeOfDay,
  timeOptionsForDay,
  withDay,
  withTime,
} from './date-time-field-values';

export interface DateTimeFieldLabels {
  /** Placeholder for the date trigger when no day is chosen. */
  datePlaceholder: string;
  /** Placeholder for the time select when no time is chosen. */
  timePlaceholder: string;
  /** Accessible name of the time select. */
  timeLabel: string;
}

/**
 * A date and wall-clock time in the viewer's timezone: a calendar popover for
 * the day and a select of evenly spaced times. Labels come from the caller so
 * every app localizes them.
 */
export function DateTimeField({
  className,
  disabled,
  id,
  labels,
  locale,
  minDate,
  onChange,
  stepMinutes = 15,
  value,
}: {
  className?: string;
  disabled?: boolean;
  /** Id of the date trigger, for an associated form label. */
  id?: string;
  labels: DateTimeFieldLabels;
  /** BCP 47 locale for the date and time text and the calendar's months. */
  locale?: string;
  /** Earliest selectable moment; earlier days and times are disabled. */
  minDate?: Date;
  onChange: (value: Date) => void;
  stepMinutes?: number;
  value?: Date;
}) {
  const [open, setOpen] = useState(false);
  const dateText = useMemo(
    () =>
      value
        ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(value)
        : null,
    [locale, value]
  );
  const options = useMemo(
    () => timeOptionsForDay({ day: value, locale, minDate, stepMinutes }),
    [locale, minDate, stepMinutes, value]
  );
  const calendarLocale = locale?.toLowerCase().startsWith('vi') ? vi : enUS;
  // The outline Button's own hover colour and colour motion, kept on the
  // placeholder's parts. The named group keeps an outer `group` from
  // triggering it.
  const placeholderTone =
    !dateText &&
    'text-muted-foreground transition-colors duration-(--control-duration) ease-(--control-ease) group-hover/date-trigger:text-accent-foreground';
  const minDay = minDate
    ? new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate())
    : undefined;

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-2 sm:grid-cols-[1fr_8rem]',
        className
      )}
    >
      <Popover onOpenChange={setOpen} open={open}>
        <PopoverTrigger asChild>
          <Button
            className="group/date-trigger w-full justify-start"
            disabled={disabled}
            id={id}
            type="button"
            variant="outline"
          >
            <CalendarIcon
              className={cn('size-4 shrink-0 opacity-70', placeholderTone)}
            />
            <span className={cn('truncate font-normal', placeholderTone)}>
              {dateText ?? labels.datePlaceholder}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar
            disabled={minDay ? { before: minDay } : undefined}
            locale={calendarLocale}
            minDate={minDay}
            mode="single"
            onSelect={(day) => {
              // Picking the chosen day again keeps it and closes the popover.
              if (day) onChange(withDay(day, value, minDate, stepMinutes));
              setOpen(false);
            }}
            selected={value}
          />
        </PopoverContent>
      </Popover>
      <Select
        disabled={disabled || !value}
        onValueChange={(time) => {
          if (value) onChange(withTime(value, time));
        }}
        value={value ? timeOfDay(value) : undefined}
      >
        <SelectTrigger aria-label={labels.timeLabel} className="w-full">
          <Clock className="me-2 size-4 shrink-0 opacity-70" />
          <SelectValue className="me-2" placeholder={labels.timePlaceholder} />
        </SelectTrigger>
        <SelectContent className="max-h-64">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
