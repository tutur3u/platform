import { Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { onDay } from '../../../../../src/shared/habit-plan';
import {
  type Action,
  type Book,
  type Habit,
  change,
  localDay,
  totals,
} from '../../../../../src/shared/habits';
import { DateInput } from '../../components/date-input';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { AmountField, type Typed, readTyped, typedFrom } from './amount-field';
import { amount, nameOf, wordsFor } from './amounts';
import { Choices, HabitDialog } from './dialog';
import { LEVELS, MoodTile, levelWord } from './pixels/faces';

export type Send = (action: Action) => Promise<boolean>;

/** Amounts that are quick to pick, with what is still missing from the goal. One alone is no choice. */
export function presetsFor(habit: Habit, logged: number): number[] {
  const { id, kind, step, goal } = habit;
  const unit = kind === 'time' ? Math.max(5, step) : step;
  const usual = id === 'sleep' ? [360, 420, 480] : [unit, unit * 2, unit * 3];
  const room = kind === 'time' ? 1440 - logged : 999999 - logged;
  const found = [...new Set([...usual, goal - logged])]
    .filter((value) => value > 0 && value <= room)
    .sort((a, b) => a - b);
  return found.length > 1 ? found : [];
}

/** Logs, corrects or undoes one habit on today or any earlier day. */
export function LogDialog({
  book,
  habit: now,
  day: opened,
  send,
  close,
  correct = false,
  todayOnly = false,
  timer,
  from,
}: {
  book: Book;
  habit: Habit;
  day: string;
  send: Send;
  close: () => void;
  /** Starts with the day's total instead of adding to it. */
  correct?: boolean;
  /** Home can change nothing but today. */
  todayOnly?: boolean;
  /** The minutes on a timer that this entry replaces. */
  timer?: number;
  from?: Element | null;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [day, setDay] = useState(opened);
  // An earlier day keeps the goal that it had.
  const habit = onDay(now, day);
  const { id, kind, goal, step } = habit;
  const [setting, set] = useState(correct && timer === undefined);
  const [typed, type] = useState<Typed>();
  const [picked, pick] = useState<number>();
  const [problem, explain] = useState('');
  const [busy, wait] = useState(false);
  const days = totals(book, id);
  const logged = days.get(day) ?? 0;
  const isAny = days.has(day);
  const choice = kind === 'check' || kind === 'rating';
  const today = localDay(new Date());
  const proposed = setting
    ? logged
    : timer !== undefined
      ? Math.min(1440, Math.max(1, timer))
      : id === 'sleep' && !logged
        ? goal
        : step;
  const shown = typed ?? typedFrom(kind, proposed);
  const value = choice
    ? (picked ?? (kind === 'check' ? 1 : logged || Number.NaN))
    : readTyped(kind, shown);
  const after = setting || choice ? value : logged + value;
  const before = isAny ? `${t.logged}: ${amount(habit, logged, language)}` : t.nothing;
  const forget = () => {
    type(undefined);
    pick(undefined);
    explain('');
  };

  async function save(valid: boolean) {
    if (!valid || !day || day > today) return explain(t.badDay);
    if (kind === 'rating' && !value) return explain(t.pickMood);
    const action: Action =
      timer !== undefined
        ? { type: 'stop', day, value }
        : setting || choice
          ? { type: 'set', habit: id, day, value }
          : { type: 'add', habit: id, day, value };
    if (action.type === 'set' && value === logged) return close();
    try {
      change(book, action, new Date(), 'check');
    } catch {
      return explain(kind === 'time' ? t.badTime : t.badCount);
    }
    wait(true);
    const saved = await send(action);
    wait(false);
    if (saved) close();
    else explain(t.error);
  }

  return (
    <HabitDialog
      title={nameOf(habit, language)}
      description={timer === undefined ? t.logHint : t.timerHint}
      close={close}
      submit={(valid) => void save(valid)}
      action={kind === 'rating' ? t.checkIn : undefined}
      problem={problem}
      busy={busy}
      from={from}
      extra={
        isAny &&
        timer === undefined && (
          <Button
            type="button"
            variant="ghost"
            onClick={async ({ currentTarget }) => {
              if (busy) return;
              // A date that is only half typed must not change the day before it.
              const form = currentTarget.closest('[role=dialog]')?.querySelector('form');
              if (!form?.checkValidity() || !day || day > today) return explain(t.badDay);
              wait(true);
              const done = await send({ type: 'undo', habit: id, day });
              wait(false);
              if (done) forget();
              else explain(t.error);
            }}
          >
            <Undo2 aria-hidden="true" />
            {t.undo}
          </Button>
        )
      }
    >
      {todayOnly ? (
        <p>{showDate(day, language)}</p>
      ) : (
        <div className="grid gap-2">
          <span className="font-medium">{t.date}</span>
          <DateInput
            aria-label={t.date}
            required
            className="max-w-xs"
            min="1900-01-01"
            max={today}
            value={day}
            onChange={(next) => {
              setDay(next);
              pick(undefined);
              explain('');
              if (setting) type(undefined);
            }}
          />
        </div>
      )}
      {choice && <p aria-live="polite" className="rounded-xl bg-muted px-3 py-2">{before}</p>}
      {kind === 'rating' ? (
        <>
          <Choices
            first
            stacked
            legend={t.rate}
            value={value || undefined}
            onPick={pick}
            options={LEVELS.map((level) => ({
              value: level,
              label: levelWord(level, language),
              icon: <MoodTile level={level} className="size-12 rounded-xl" />,
            }))}
          />
          <p className="text-muted-foreground text-xs">{t.moodHint}</p>
        </>
      ) : kind === 'check' ? (
        <Choices
          first
          legend={t.status}
          value={value}
          onPick={pick}
          options={[
            { value: 1, label: t.done },
            { value: 0, label: t.notDone },
          ]}
        />
      ) : (
        <>
          {isAny && timer === undefined && (
            <Choices
              legend={t.how}
              value={setting ? 'set' : 'add'}
              onPick={(next) => {
                set(next === 'set');
                forget();
              }}
              options={[
                { value: 'add', label: t.addTo },
                { value: 'set', label: t.setTo },
              ]}
            />
          )}
          <AmountField
            first
            habit={habit}
            label={setting ? t.total : t.amount}
            typed={shown}
            invalid={!!problem}
            onType={(next) => {
              type(next);
              explain('');
            }}
            presets={timer !== undefined ? [] : setting ? [] : presetsFor(habit, logged)}
          />
          <div aria-live="polite" className="grid gap-1 rounded-xl bg-muted px-3 py-2 tabular-nums">
            <p>{before}</p>
            {Number.isFinite(after) && (
              <p className="font-semibold">{`${t.after}: ${amount(habit, after, language)}`}</p>
            )}
            {!habit.damaged && (
              <p className="text-muted-foreground">
              {`${day === today ? t.goal : t.dayGoal}: ${amount(habit, goal, language)}`}
              </p>
            )}
          </div>
        </>
      )}
    </HabitDialog>
  );
}
