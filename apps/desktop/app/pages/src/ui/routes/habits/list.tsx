import { ChevronDown, ChevronRight } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useId, useRef, useState } from 'react';
import { type Book, type Habit, localDay, totals } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { readPreference, writePreference } from '../../preferences';
import { nameOf, wordsFor } from './amounts';
import type { Send } from './log-dialog';
import { isDoneOn, useDoneLast } from './order';
import { HabitIcon, HabitRow, columns, week } from './row';

const OPEN = 'lumen.habitsCompletedOpen';
/** More pictures than this say no more. */
const PICTURES = 8;

/** What is still open, and below it, behind one line, what reached its goal on this day. */
export function HabitList({
  book,
  habits,
  day,
  dates,
  of,
  send,
}: {
  book: Book;
  habits: readonly Habit[];
  day: string;
  /** The seven days up to `day`. */
  dates: string[];
  /** Whose habits these are. */
  of: string;
  send: Send;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const id = useId();
  const [isOpen, setOpen] = useState(() => readPreference(OPEN) === 'true');
  const shown = `${day} ${of}`;
  const { rows, done, ref } = useDoneLast(habits, (habit) => isDoneOn(book, habit, day), shown);
  const left = rows.length - done.size;
  const title = day === localDay(new Date()) ? t.completedToday : t.completed;
  const [moved, tell] = useState('');
  const before = useRef({ shown, done });
  // Said once for those that just moved, not for those that were there.
  useEffect(() => {
    const last = before.current;
    before.current = { shown, done };
    if (last.shown !== shown) return tell('');
    const names = rows.filter((one) => done.has(one.id) && !last.done.has(one.id)).map((one) => nameOf(one, language));
    if (names.length) tell(t.movedTo.replace('{name}', names.join(', ')).replace('{title}', title));
    else if ([...last.done].some((one) => !done.has(one))) tell('');
  });
  const row = (habit: Habit) => (
    <HabitRow book={book} habit={habit} day={day} send={send} calendar={dates} />
  );
  const Arrow = isOpen ? ChevronDown : ChevronRight;
  return (
    <div className="relative">
      <p aria-live="polite" className="sr-only">
        {moved}
      </p>
      {(left > 0 || isOpen) && (
        <div
          className={cn(
            columns,
            'border-x border-transparent py-2 font-medium text-muted-foreground text-xs',
            left > 0 && 'rounded-t-2xl border-t border-border bg-card',
          )}
        >
          <span className="hidden @3xl:block">{t.habit}</span>
          <div className={`${week} col-span-full @3xl:col-auto`} aria-hidden="true">
            {dates.map((date) => (
              <span key={date} className={date === day ? 'font-bold text-foreground' : ''}>
                {new Date(`${date}T12:00:00`).toLocaleDateString(language, { weekday: 'short' })}
              </span>
            ))}
          </div>
          <span className="hidden text-right @3xl:block">{t.log}</span>
        </div>
      )}
      {left === 0 && rows.length > 0 && (
        <p className="rounded-2xl border bg-card px-4 py-3 text-muted-foreground text-sm">{t.nothingLeft}</p>
      )}
      {/* All rows have one parent, so that a row that moves keeps its dialog. */}
      <div ref={ref} id={id}>
        {[
          ...rows.slice(0, left).map((habit, index) => (
            <div key={habit.id} className={cn('border bg-card', index < left - 1 ? 'border-b-0' : 'rounded-b-2xl')}>
              {row(habit)}
            </div>
          )),
          done.size > 0 && (
            <h2 key="completed" className="mt-2">
              <button
                type="button"
                data-habits-completed=""
                aria-expanded={isOpen}
                aria-controls={id}
                className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left font-semibold text-muted-foreground text-sm outline-none hover:bg-muted hover:text-foreground"
                onClick={() => {
                  writePreference(OPEN, String(!isOpen));
                  setOpen(!isOpen);
                }}
              >
                <Arrow aria-hidden="true" className="size-4" />
                <span className="mr-auto tabular-nums">
                  {title} · {done.size.toLocaleString(language)}
                </span>
                {!isOpen && (
                  <span aria-hidden="true" className="hidden gap-1 @sm:flex">
                    {rows.slice(left, left + PICTURES).map((habit) => (
                      <HabitIcon key={habit.id} habit={habit} value={totals(book, habit.id).get(day) ?? 0} />
                    ))}
                  </span>
                )}
              </button>
            </h2>
          ),
          ...rows.slice(left).map((habit, index) => (
            <div
              key={habit.id}
              hidden={!isOpen}
              className={cn('border-x border-transparent', index > 0 && 'border-t border-t-border/60')}
            >
              {row(habit)}
            </div>
          )),
        ]}
      </div>
    </div>
  );
}
