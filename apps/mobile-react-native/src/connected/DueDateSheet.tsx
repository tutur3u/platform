import React, { useMemo, useState } from 'react';
import {
  buildMonthStripMonthGrid,
  CalendarMonthStrip,
} from '../features/calendar/CalendarMonthStrip';
import { getMessages, type Locale } from '../l10n';
import {
  addCalendarMonths,
  type CalendarDate,
  formatDateKey,
  parseDateKey,
} from '../logic/shared/zonedTime';
import { Sheet } from '../ui';

export interface DueDateSheetProps {
  readonly value: CalendarDate | null;
  readonly today: CalendarDate;
  readonly locale: Locale;
  readonly title?: string;
  readonly onSelect: (day: CalendarDate) => void;
  readonly onClose: () => void;
}

const utc = ({ year, month, day }: CalendarDate) =>
  new Date(Date.UTC(year, month - 1, day));

/** Weeks start on Monday, as elsewhere in the app without a setting. */
const MONDAY = 1;

/** A month to choose one day from. Rendered only while it is open. */
export function DueDateSheet({
  value,
  today,
  locale,
  title,
  onSelect,
  onClose,
}: DueDateSheetProps) {
  const m = getMessages(locale);
  const [shown, setShown] = useState<CalendarDate>(value ?? today);
  const text = useMemo(() => {
    const format = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    const weekday = format({ weekday: 'short' });
    return {
      month: format({ month: 'long', year: 'numeric' }),
      day: format({ dateStyle: 'full' }),
      // 5 January 2026 is a Monday.
      weekdays: Array.from({ length: 7 }, (_, index) =>
        weekday.format(utc({ year: 2026, month: 1, day: 5 + index }))
      ),
    };
  }, [locale]);
  const selectedDateKey = value && formatDateKey(value);
  const days = useMemo(
    () =>
      buildMonthStripMonthGrid({
        year: shown.year,
        month: shown.month,
        firstDayOfWeek: MONDAY,
        todayDateKey: formatDateKey(today),
        selectedDateKey,
      }).map((day) => {
        const date = day && parseDateKey(day.dateKey);
        return day && date
          ? { ...day, fullDateLabel: text.day.format(utc(date)) }
          : null;
      }),
    [shown, today, selectedDateKey, text]
  );
  const step = (months: number) =>
    setShown((old) => addCalendarMonths({ ...old, day: 1 }, months));

  return (
    <Sheet
      testID="due-date-sheet"
      visible
      title={title ?? m.taskBoardDetailSetDueDate}
      closeLabel={m.commonClose}
      onClose={onClose}
    >
      <CalendarMonthStrip
        scopeKey="due-date"
        locale={locale}
        monthLabel={text.month.format(utc(shown))}
        weekdayHeaders={text.weekdays}
        weekDays={[]}
        monthDays={days}
        selectedDateKey={selectedDateKey}
        defaultExpanded
        collapsible={false}
        onPrevious={() => step(-1)}
        onNext={() => step(1)}
        onSelectDate={(key) => {
          const day = parseDateKey(key);
          if (day) onSelect(day);
        }}
      />
    </Sheet>
  );
}
