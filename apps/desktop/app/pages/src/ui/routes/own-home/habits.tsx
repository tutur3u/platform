import { Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type Book, type Habit, totals } from '../../../../../src/shared/habits';
import type { HomeHere } from '../../../../../src/shared/home';
import type { Layout } from '../../../../../src/shared/home-layout';
import { useI18n } from '../../i18n';
import { AppLogo } from '../apps/app-logo';
import { nameOf, standing, wordsFor } from '../habits/amounts';
import type { Send } from '../habits/log-dialog';
import { DONE, isDoneOn, useDoneLast } from '../habits/order';
import { Press, Ring, useHabitDialogs } from '../habits/row';
import { Quiet, Section } from './section';

/** So many habits have room on Home. The others are one press away. */
export const MOST = 6;

const valueOf = (book: Book, { id }: Habit, day: string) => totals(book, id).get(day) ?? 0;

function Line({ book, habit, day, send }: { book: Book; habit: Habit; day: string; send: Send }) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const { see, dialog, send: act } = useHabitDialogs(book, habit, day, send, true);
  const { id, kind } = habit;
  const value = valueOf(book, habit, day);
  const name = nameOf(habit, language);
  const isRunning = id === 'focus' && book.started !== null;
  // Home says that somebody checked in, not how they feel.
  const said =
    kind === 'rating' && value ? t.checkedIn : isRunning ? t.running : standing(habit, value, language);
  return (
    <li
      aria-label={name}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg p-2 text-sm',
        isDoneOn(book, habit, day) && DONE,
      )}
    >
      <Ring habit={habit} value={value} />
      <p className="min-w-0 flex-1 basis-24">
        <span className="block font-medium wrap-anywhere" dir="auto">
          {name}
        </span>
        <span aria-live="polite" className="block text-muted-foreground text-xs tabular-nums">
          {said}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <Press book={book} habit={habit} day={day} send={act} see={see} calm />
        {/* The button of a habit that is done or not takes that back itself. */}
        {kind !== 'check' && !!value && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`${t.undo}: ${name}`}
            title={t.undo}
            onClick={() => act({ type: 'undo', habit: id, day })}
          >
            <Undo2 aria-hidden="true" />
          </Button>
        )}
      </div>
      {dialog}
    </li>
  );
}

/** The habits of today on Home, by name, each with the press that logs it. */
export function HomeHabits({
  book,
  day,
  send,
  open,
  layout,
  here,
}: {
  book: Book;
  day: string;
  send: Send;
  open: () => void;
  layout: Layout;
  /** Null while an account is chosen. */
  here?: HomeHere | undefined;
}) {
  const { language, t: text } = useI18n();
  const t = wordsFor(language);
  const isReached = (habit: Habit) => valueOf(book, habit, day) >= habit.goal;
  // On a day off, a habit is here only if something was logged anyway.
  const due = book.habits.filter(
    ({ id }) => book.marks?.[id]?.[day] !== 'off' || totals(book, id).has(day),
  );
  // Water and Focus may have a card of their own beside this one.
  const mine = due.filter(({ id }) => !layout.some((card) => card.id === id));
  const { rows, ref } = useDoneLast(mine, (habit) => isDoneOn(book, habit, day), day);
  const more = rows.length - MOST;
  return (
    <Section
      icon={<AppLogo app="habits" className="size-5" />}
      title={t.title}
      note={due.length ? `${due.filter(isReached).length} / ${due.length} ${t.doneToday}` : undefined}
      action={t.openHabits}
      onAction={open}
    >
      {rows.length === 0 ? (
        <Quiet>{book.habits.length === 0 ? t.noHabits : due.length === 0 ? t.allOff : t.ownCards}</Quiet>
      ) : (
        <div className="@container -mx-2">
          <ul className="grid gap-x-6 @2xl:grid-cols-2" ref={ref}>
            {rows.slice(0, MOST).map((habit) => (
              <Line key={habit.id} book={book} habit={habit} day={day} send={send} />
            ))}
          </ul>
        </div>
      )}
      {more > 0 && (
        <Button variant="ghost" size="sm" className="-ml-2" onClick={open}>
          {(more === 1 ? t.oneMore : t.someMore).replace('{n}', String(more))}
        </Button>
      )}
      {!here && <Quiet>{text('ownHome.habitsNotSynced')}</Quiet>}
    </Section>
  );
}
