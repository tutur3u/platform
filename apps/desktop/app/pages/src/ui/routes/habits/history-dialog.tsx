import { ChevronLeft, ChevronRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { isReached, markOf } from '../../../../../src/shared/habit-plan';
import {
  type Book,
  type Habit,
  localDay,
  shiftDay,
  totals,
} from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { dateLocale, showDate } from '../../lib/dates';
import { dayText, nameOf, wordsFor } from './amounts';
import { HabitDialog } from './dialog';
import { LogDialog, type Send } from './log-dialog';
import { Mark } from './mark';

/** The weeks of a month, from Monday. Days of the months around it are left empty. */
export function weeksOf(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const offset = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: offset }, () => null);
  for (let day = first; day.startsWith(month); day = shiftDay(day, 1)) cells.push(day);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

const steps: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** Every earlier day of a habit, a month at a time. A day opens the log for it. */
export function HistoryDialog({
  book,
  habit,
  day,
  send,
  close,
  from,
}: {
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
  close: () => void;
  from?: Element | null;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [current, move] = useState(day);
  const [editing, edit] = useState<string>();
  const grid = useRef<HTMLTableElement>(null);
  const keyed = useRef(false);
  const today = localDay(new Date());
  const month = current.slice(0, 7);
  const weeks = weeksOf(month);
  const days = totals(book, habit.id);
  const reached = [...days].filter(
    ([date, value]) => date.startsWith(month) && isReached(habit, date, value)
  ).length;
  const go = (next: string) => move(next > today ? today : next < '1900-01-01' ? '1900-01-01' : next);
  /** The same day of the month before or after, or its last one. */
  const turn = (by: -1 | 1) => {
    const next = by < 0 ? shiftDay(`${month}-01`, -1) : shiftDay(`${month}-01`, 32);
    const days = weeksOf(next.slice(0, 7)).flat().filter((date) => date !== null);
    go(days[Number(current.slice(8)) - 1] ?? days.at(-1) ?? next);
  };
  useEffect(() => {
    if (keyed.current) grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    keyed.current = false;
  }, [current]);
  function press(event: KeyboardEvent) {
    const by = steps[event.key];
    if (by === undefined && event.key !== 'PageUp' && event.key !== 'PageDown') return;
    event.preventDefault();
    keyed.current = true;
    if (by === undefined) turn(event.key === 'PageUp' ? -1 : 1);
    else go(shiftDay(current, by));
  }
  const name = nameOf(habit, language);
  return (
    <HabitDialog title={`${t.history}: ${name}`} description={t.historyHint} close={close} from={from}>
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t.earlier}
          disabled={month === '1900-01'}
          onClick={() => turn(-1)}
        >
          <ChevronLeft />
        </Button>
        <div aria-live="polite" className="text-center">
          <div className="font-semibold">
            {new Date(`${month}-01T12:00:00`).toLocaleDateString(dateLocale(language), {
              month: 'long',
              year: 'numeric',
            })}
          </div>
          <div className="text-muted-foreground text-xs">
            {t.reached}: {reached}
          </div>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t.later}
          disabled={month >= today.slice(0, 7)}
          onClick={() => turn(1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <table ref={grid} aria-label={name} className="w-full table-fixed">
        <thead>
          <tr>
            {Array.from({ length: 7 }, (_, index) => (
              <th key={index} scope="col" className="pb-1 font-medium text-muted-foreground text-xs">
                {new Date(2026, 5, 1 + index).toLocaleDateString(language, { weekday: 'short' })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, index) => (
            <tr key={index}>
              {week.map((date, column) => {
                if (!date) return <td key={column} />;
                const mark = markOf(habit, date, days.get(date));
                return (
                  <td key={column} className="p-0.5 text-center">
                    <button
                      type="button"
                      data-first={date === current ? '' : undefined}
                      tabIndex={date === current ? 0 : -1}
                      disabled={date > today}
                      aria-label={`${showDate(date, language)}, ${dayText(habit, days.get(date), mark, language)}`}
                      aria-current={date === today ? 'date' : undefined}
                      className="mx-auto grid w-full max-w-12 justify-items-center gap-1 rounded-lg py-1.5 outline-none hover:bg-muted disabled:opacity-40 aria-[current=date]:font-bold"
                      onKeyDown={press}
                      onClick={() => {
                        move(date);
                        edit(date);
                      }}
                    >
                      <span className="text-xs tabular-nums">{Number(date.slice(8))}</span>
                      <Mark mark={mark} />
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <LogDialog
          correct={days.has(editing)}
          book={book}
          habit={habit}
          day={editing}
          send={send}
          close={() => edit(undefined)}
        />
      )}
    </HabitDialog>
  );
}
