import { Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useLayoutEffect, useRef } from 'react';
import { isArchived, isOff, isReached, onDay } from '../../../../../src/shared/habit-plan';
import { type Book, type Habit, localDay, totals } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { amount, nameOf, wordsFor } from './amounts';
import type { Send } from './log-dialog';
import { Press, Ring, useHabitDialogs } from './row';

/** How long a press is ignored after the next habit took the place of a finished one. */
const SETTLE = 600;

/** The running timer first, then what is closest to its goal, then the first one not begun. */
export function nextOf(book: Book, day: string): Habit | undefined {
  if (book.started !== null) {
    const focus = book.habits.find(({ id }) => id === 'focus');
    if (focus) return focus;
  }
  let best: { habit: Habit; part: number } | undefined;
  for (const habit of book.habits) {
    if (habit.damaged || isArchived(habit) || isOff(habit, day)) continue;
    const part = (totals(book, habit.id).get(day) ?? 0) / onDay(habit, day).goal;
    if (part < 1 && (!best || part > best.part)) best = { habit, part };
  }
  return best?.habit;
}

function Next({ book, habit: now, day, send }: { book: Book; habit: Habit; day: string; send: Send }) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const { see, dialog } = useHabitDialogs(book, now, day, send);
  const habit = onDay(now, day);
  const value = totals(book, habit.id).get(day) ?? 0;
  const timing = habit.id === 'focus';
  const left =
    habit.kind === 'rating'
      ? t.moodNext
      : habit.kind === 'check'
        ? t.notDone
        : timing && book.started !== null
          ? isArchived(now)
            ? t.runningArchived
            : t.running
          : `${amount(habit, habit.goal - value, language)} ${t.left}`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <Ring habit={habit} value={value} />
      <p className="min-w-0 flex-1 basis-32" aria-live="polite">
        <span className="block font-semibold wrap-anywhere">
          {t.nextUp}: {nameOf(habit, language)}
        </span>
        <span className="block text-muted-foreground">{left}</span>
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <Press book={book} habit={habit} day={day} send={send} see={see} />
      </div>
      {dialog}
    </div>
  );
}

/** Where the day stands and the one thing to do next. */
export function Today({
  book,
  day,
  send,
  back,
  choose,
}: {
  book: Book;
  day: string;
  send: Send;
  back: () => void;
  /** Opens the dialog for another day. */
  choose: () => void;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const reached = (habit: Habit) => isReached(habit, day, totals(book, habit.id).get(day) ?? 0);
  // A day off counts only when the goal was reached anyway, a damaged habit never.
  const due = book.habits.filter(
    (habit) => !habit.damaged && !isArchived(habit) && (reached(habit) || !isOff(habit, day)),
  );
  const count = due.filter(reached).length;
  const all = due.length;
  const isToday = day === localDay(new Date());
  const next = isToday ? nextOf(book, day) : undefined;
  const card = useRef<HTMLElement>(null);
  const inside = useRef(false);
  const shown = useRef({ id: next?.id, day, at: 0 });
  if (shown.current.id !== next?.id || shown.current.day !== day)
    shown.current = { id: next?.id, day, at: shown.current.day === day ? Date.now() : 0 };
  // The pressed button can go away with the habit it finished. The keyboard goes on with the next one.
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body)
      card.current?.querySelector('button')?.focus();
  }, [next?.id, isToday]);
  return (
    <section
      ref={card}
      onFocus={() => (inside.current = true)}
      onBlur={() => (inside.current = false)}
      // A second quick press was meant for the habit that stood here before.
      onClickCapture={(event) => {
        const isHere = event.currentTarget.contains(event.target as Node);
        if (isHere && Date.now() - shown.current.at < SETTLE) event.stopPropagation();
      }}
      aria-label={isToday ? t.today : showDate(day, language)}
      className="grid items-center gap-4 rounded-2xl border bg-card p-4 text-sm @3xl:grid-cols-2"
    >
      <div className="grid gap-2">
        <p>
          <strong className="font-semibold text-2xl tabular-nums">
            {count} / {all}
          </strong>{' '}
          {isToday ? t.doneToday : t.completed}
        </p>
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-dynamic-green"
            style={{ width: `${all ? (count / all) * 100 : 0}%` }}
          />
        </div>
      </div>
      {next ? (
        <Next book={book} habit={next} day={day} send={send} />
      ) : isToday && !all ? (
        <p role="status">
          {book.habits.every(isArchived)
            ? t.noHabits
            : book.habits.some((habit) => habit.damaged)
              ? t.damaged
              : t.allOff}
        </p>
      ) : isToday ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-semibold" role="status">
            <Sparkles aria-hidden="true" className="size-5 text-dynamic-green" />
            {t.allDone}
          </p>
          <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={choose}>
            {t.fillEarlier}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{t.filling}</p>
          <Button size="sm" variant="outline" onClick={back}>
            {t.backToday}
          </Button>
        </div>
      )}
    </section>
  );
}
