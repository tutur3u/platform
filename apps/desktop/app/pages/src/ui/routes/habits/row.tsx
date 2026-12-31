import {
  Archive,
  CalendarDays,
  Check,
  CircleCheck,
  Droplet,
  Dumbbell,
  Ellipsis,
  Moon,
  Pencil,
  Smile,
  Timer as Clock,
  Undo2,
  Utensils,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { type ReactNode, useRef, useState } from 'react';
import { markOf, onDay, streak, weekStart, weeklyGoal, weeks } from '../../../../../src/shared/habit-plan';
import {
  type Book,
  type Habit,
  type Preset,
  change,
  changesOnly,
  localDay,
  shiftDay,
  totals,
} from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { amount, dayText, nameOf, standing, wordsFor } from './amounts';
import { ArchiveDialog } from './archive-dialogs';
import { HabitDialog } from './dialog';
import { DiscardDialog } from './discard-dialog';
import { HistoryDialog } from './history-dialog';
import { LogDialog, type Send } from './log-dialog';
import { Mark } from './mark';
import { isDoneOn } from './order';
import { MoodTile } from './pixels/faces';
import { MoodOn, MoodPress } from './pixels/week';
import { PlanDialog } from './plan-dialog';
import { Timer, elapsedOf } from './timer';

const visuals = {
  water: [Droplet, 'bg-dynamic-blue/10 text-dynamic-blue'],
  meals: [Utensils, 'bg-dynamic-orange/10 text-dynamic-orange'],
  pushups: [Dumbbell, 'bg-dynamic-green/10 text-dynamic-green'],
  focus: [Clock, 'bg-dynamic-purple/10 text-dynamic-purple'],
  sleep: [Moon, 'bg-dynamic-indigo/10 text-dynamic-indigo'],
  mood: [Smile, 'bg-dynamic-pink/10 text-dynamic-pink'],
} as const;
const visualOf = (id: string) =>
  Object.hasOwn(visuals, id)
    ? visuals[id as Preset]
    : ([CircleCheck, 'bg-muted text-muted-foreground'] as const);
/** The ticks of a week have the colour of their habit, too. */
const toneOf = (id: string) => (Object.hasOwn(visuals, id) ? visualOf(id)[1] : 'bg-muted text-foreground');

/** The picture of a habit without its ring. A mood is the face of that day. */
export function HabitIcon({ habit, value }: { habit: Habit; value: number }) {
  if (habit.id === 'mood' && !habit.damaged) return <MoodTile level={value} className="size-6" />;
  const [Icon, color] = visualOf(habit.id);
  return (
    <span aria-hidden="true" className={cn('grid size-6 place-items-center rounded-lg', color)}>
      <Icon className="size-3.5" />
    </span>
  );
}

export const columns =
  'grid grid-cols-1 @sm:grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 @3xl:grid-cols-[minmax(0,1fr)_16rem_18rem] @5xl:grid-cols-[minmax(0,1fr)_18rem_22rem]';
export const week = 'grid grid-cols-7 items-center justify-items-center text-xs tabular-nums';

/** The habit's picture in a ring that fills up to its goal. */
export function Ring({ habit, value }: { habit: Habit; value: number }) {
  const [Icon, color] = visualOf(habit.id);
  const part = habit.damaged ? 0 : Math.min(100, (value / habit.goal) * 100);
  return (
    <span
      aria-hidden="true"
      className={`relative grid size-11 shrink-0 place-items-center rounded-full ${color}`}
    >
      <svg viewBox="0 0 44 44" className="-rotate-90 absolute inset-0">
        {part > 0 && (
          <circle
            cx="22"
            cy="22"
            r="20.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray={`${part} 100`}
          />
        )}
      </svg>
      <Icon className="size-5" />
    </span>
  );
}

type What = 'log' | 'history' | 'discard' | 'timer' | 'edit' | 'archive' | 'elsewhere';

/** What is open for a habit, and the dialog for it. */
export function useHabitDialogs(book: Book, shown: Habit, day: string, send: Send, todayOnly = false) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [open, show] = useState<{
    /** It stays this one, also when the next habit takes its place on the page. */
    id: string;
    what: What;
    day: string;
    correct?: boolean;
    from: Element | null;
  }>();
  const see = (what: What, on = day, correct = false, from = document.activeElement) =>
    show({ id: shown.id, what, day: on, correct, from });
  const close = () => show(undefined);
  /** A timer over midnight touches two days, which Home leaves to Habits. */
  const act: Send = async (action) => {
    if (todayOnly) {
      let next = book;
      try {
        next = change(book, action, new Date(), 'check');
      } catch {}
      if (!changesOnly(book, next, localDay(new Date()))) {
        show({
          id: shown.id,
          what: 'elsewhere',
          day,
          from: open?.from ?? document.activeElement,
        });
        return false;
      }
    }
    return send(action);
  };
  const elapsed = book.started === null ? 0 : elapsedOf(book.started);
  const habit = book.habits.find(({ id }) => id === open?.id) ?? shown;
  let dialog: ReactNode = null;
  if (open?.what === 'log' || (open?.what === 'timer' && book.started !== null))
    dialog = (
      <LogDialog
        key={open.what}
        book={book}
        habit={habit}
        day={open.day}
        correct={open.correct}
        send={act}
        close={close}
        todayOnly={todayOnly}
        timer={open.what === 'timer' ? elapsed : undefined}
        from={open.from}
      />
    );
  else if (open?.what === 'history')
    dialog = (
      <HistoryDialog
        book={book}
        habit={habit}
        day={open.day}
        send={send}
        close={close}
        from={open.from}
      />
    );
  else if (open?.what === 'edit')
    dialog = (
      <PlanDialog
        habit={onDay(habit, localDay(new Date()))}
        send={send}
        close={close}
        from={open.from}
      />
    );
  else if (open?.what === 'archive')
    dialog = (
      <ArchiveDialog book={book} habit={habit} send={send} close={close} from={open.from} />
    );
  else if (open?.what === 'discard' && book.started !== null)
    dialog = (
      <DiscardDialog
        elapsed={elapsed}
        send={act}
        close={close}
        enter={() => show({ ...open, what: 'timer' })}
      />
    );
  else if (open?.what === 'elsewhere')
    dialog = <HabitDialog title={t.elsewhere} description={t.elsewhereHint} close={close} />;
  return { see, dialog, send: act };
}

/** The one press that logs the usual amount. What needs an answer opens its dialog. */
export function Quick({
  book,
  habit,
  day,
  send,
  log,
  calm = false,
}: {
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
  log: () => void;
  /** In a list of many habits no button stands out. */
  calm?: boolean;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const { id, kind, step } = habit;
  const total = totals(book, id).get(day) ?? 0;
  const usual = calm ? 'secondary' : 'default';
  if (kind === 'rating')
    return (
      <Button size="sm" variant={total ? 'outline' : usual} onClick={log}>
        {total ? t.change : t.checkIn}
      </Button>
    );
  if (kind === 'check')
    return (
      <Button
        size="sm"
        variant={total ? (calm ? 'ghost' : 'secondary') : usual}
        aria-pressed={!!total}
        onClick={() => send({ type: total ? 'undo' : 'add', habit: id, day })}
      >
        <Check aria-hidden="true" />
        {total ? t.done : t.markDone}
      </Button>
    );
  return (
    <Button
      size="sm"
      variant={usual}
      className="tabular-nums"
      onClick={() => send({ type: 'add', habit: id, day })}
    >
      +{amount(habit, step, language)}
    </Button>
  );
}

/** The one thing to press for a habit, as short as it gets. */
export function Press({
  book,
  habit,
  day,
  send,
  see,
  calm = false,
}: {
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
  see: (what: 'log' | 'timer' | 'discard') => void;
  /** No button stands out, as on Home. */
  calm?: boolean;
}) {
  const { language } = useI18n();
  if (habit.id === 'focus')
    return <Timer book={book} send={send} discard={() => see('discard')} enter={() => see('timer')} />;
  if (habit.id === 'sleep')
    return (
      <Button size="sm" variant={calm ? 'secondary' : 'default'} onClick={() => see('log')}>
        {wordsFor(language).logSleep}
      </Button>
    );
  return <Quick book={book} habit={habit} day={day} send={send} log={() => see('log')} calm={calm} />;
}

export function HabitRow({
  book,
  habit: now,
  day,
  send,
  calendar,
}: {
  /** The week above the rows of the Habits page. Without it this is a card on Home. */
  calendar?: string[];
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  // An earlier day is shown with the goal that it had.
  const habit = onDay(now, day);
  const { id } = habit;
  // Nothing can be changed about a habit whose settings nobody can read.
  const broken = !!now.damaged;
  // Only the Habits page shows how somebody felt. Home says no more than that they checked in.
  const isMood = !!calendar && id === 'mood' && !broken;
  const menu = useRef<HTMLButtonElement>(null);
  const chosen = useRef(false);
  const label = nameOf(habit, language);
  const days = totals(book, id);
  const total = days.get(day) ?? 0;
  const today = localDay(new Date());
  const isDone = isDoneOn(book, now, day);
  const dates = calendar ?? Array.from({ length: 7 }, (_, index) => shiftDay(day, index - 6));
  const run = book.streaks?.[id] ?? streak(now, days, today);
  const { see, dialog, send: act } = useHabitDialogs(book, now, day, send, !calendar);
  const isAny = days.has(day);
  // Home gets how its days stand, without the plans behind that.
  const markOn = (date: string) => book.marks?.[id]?.[date] ?? markOf(now, date, days.get(date));
  // Home knows only seven days, which can be parts of two weeks.
  const monday = weekStart(day);
  const wanted = weeklyGoal(now, monday);
  const met = calendar ? (weeks(now, days).get(monday) ?? 0) : 0;
  const about = (
    <>
      {isMood && total > 0 ? (
        <MoodTile level={total} className="size-11 rounded-xl" />
      ) : (
        <Ring habit={habit} value={total} />
      )}
      <span className="min-w-0 pr-2">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="font-semibold text-base wrap-anywhere">{label}</span>
          {run > 0 && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {(run === 1 ? t.oneInRow : t.inRow).replace('{n}', run.toLocaleString(language))}
            </span>
          )}
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground tabular-nums">
          <span aria-live="polite" className={isMood && total > 0 ? 'font-semibold text-foreground' : undefined}>
            {!isAny && markOn(day) === 'off' ? t.dayOff : standing(habit, total, language)}
          </span>
          {calendar && !broken && (
            <span
              className={cn(
                'flex items-center gap-1 text-xs',
                met >= wanted && !isDone && 'text-dynamic-green',
              )}
            >
              <span aria-hidden="true">·</span>
              {met >= wanted && <Check aria-hidden="true" className="size-3" />}
              <span className="sr-only">{t.thisWeek}:</span>
              {met} / {wanted} {t.days}
            </span>
          )}
        </span>
        {broken && <span className="block text-destructive text-xs">{t.damaged}</span>}
      </span>
    </>
  );
  const heading = broken ? (
    <div className="flex min-w-0 items-center gap-3">{about}</div>
  ) : (
    <button
      type="button"
      title={t.open}
      className="flex min-w-0 items-center gap-3 rounded-xl text-left outline-none hover:bg-muted/60"
      onClick={() => see('log')}
    >
      {about}
    </button>
  );
  const past = (
    <div className={week + (calendar ? ' col-span-full row-start-2 @3xl:col-auto @3xl:row-auto' : '')} role="group" aria-label={t.week}>
      {dates.map((date) => {
        const open = () => see('log', date, date !== today && days.has(date));
        if (isMood)
          return <MoodOn key={date} date={date} day={day} level={days.get(date)} open={open} />;
        const mark = markOn(date);
        const description = `${showDate(date, language)}, ${dayText(habit, days.get(date), mark, language)}`;
        const shape = 'grid size-8 place-items-center rounded-lg' + (date === day ? ' bg-muted' : '');
        // Home holds only today: other days are shown there, not changed.
        return calendar && !broken ? (
          <button
            key={date}
            type="button"
            title={description}
            aria-label={description}
            className={shape + ' outline-none hover:bg-muted'}
            onClick={open}
          >
            <Mark mark={mark} tone={toneOf(id)} />
          </button>
        ) : (
          <span key={date} title={description} className={shape}>
            <span className="sr-only">{description}</span>
            <Mark mark={mark} />
          </span>
        );
      })}
    </div>
  );
  const changes = (
    <>
      {isMood ? (
        <MoodPress level={total} day={day} send={act} log={() => see('log')} />
      ) : (
        <Quick book={book} habit={habit} day={day} send={act} log={() => see('log')} calm={!!calendar} />
      )}
      <Button
        size="sm"
        variant="ghost"
        aria-disabled={!isAny || undefined}
        // On the page it only shows while there is something to take back. It keeps its place and the keyboard.
        className={
          calendar
            ? 'aria-disabled:pointer-events-none aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-40'
            : 'aria-disabled:opacity-40'
        }
        tabIndex={calendar && !isAny ? -1 : undefined}
        aria-label={`${t.undo}: ${label}`}
        title={t.undo}
        onClick={() => isAny && act({ type: 'undo', habit: id, day })}
      >
        <Undo2 aria-hidden="true" />
      </Button>
      {calendar && (
        <DropdownMenu onOpenChange={(open) => open && (chosen.current = false)}>
          <DropdownMenuTrigger asChild>
            <Button ref={menu} size="sm" variant="ghost" aria-label={`${t.more}: ${label}`} title={t.more}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            // The dialog takes the keyboard and brings it back here.
            onCloseAutoFocus={(event) => chosen.current && event.preventDefault()}
          >
            {(
              [
                ['edit', Pencil, t.edit],
                ['history', CalendarDays, t.history],
                ['archive', Archive, t.archive],
              ] as const
            ).map(([what, Icon, text]) => (
              <DropdownMenuItem
                key={what}
                onSelect={() => {
                  chosen.current = true;
                  see(what, day, false, menu.current);
                }}
              >
                <Icon aria-hidden="true" />
                {text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
  const actions = (
    <>
      {id === 'focus' && day === today && (!broken || book.started !== null) && (
        <Timer book={book} send={act} discard={() => see('discard')} enter={() => see('timer')} />
      )}
      {!broken && changes}
    </>
  );
  if (!calendar)
    return (
      <section aria-label={label} className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-sm">
        {heading}
        {past}
        <div className="flex flex-wrap items-center gap-1">{actions}</div>
        {dialog}
      </section>
    );
  return (
    <section aria-label={label} className={cn(columns, 'py-3 text-sm')}>
      {heading}
      {past}
      <div className="flex flex-wrap items-center gap-1 @sm:col-start-2 @sm:row-start-1 @sm:justify-end @3xl:col-auto @3xl:row-auto">
        {actions}
      </div>
      {dialog}
    </section>
  );
}
