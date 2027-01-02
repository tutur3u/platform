import { shiftDay } from '@tuturuuu/habits-core';
import React, {
  type ReactNode,
  useEffect,
  useMemo,
  useReducer,
  useSyncExternalStore,
} from 'react';
import type { Locale } from '../../../l10n';
import { getMessages } from '../../../l10n';
import {
  type HabitClock,
  habitToday,
  lastEntryOn,
  minutesSince,
} from '../../../logic/habits';
import type { HabitDay } from '../../../state/habit-day';
import type { HabitHistory } from '../../../state/habit-history';
import type { HabitsController } from '../../../state/habits-controller';
import { screenStatus } from '../../requestMessages';
import { useDayPicker } from '../../useDayPicker';
import { entryChangeProblem, habitReadProblem } from '../habitMessages';
import { type DayHabit, dayHabits } from './dayModel';
import type { HabitActs } from './HabitActions';
import { HabitsDayScreen } from './HabitsDayScreen';
import { SyncLine } from './SyncLine';

/** The form reads the latest entries only, which are at least this many days. */
const FORM_DAYS = 45;
/** How often the minutes of a running timer are counted again. */
const TICK_MS = 10_000;

/** Connects the page of a day with the person's habits in one workspace. */
export function HabitsDayPage({
  controller,
  history,
  actions,
  chosenDay,
  onChangeDay,
  workspace,
  clock,
  locale,
  refreshing,
  onRefresh,
  onBack,
  notice,
}: {
  readonly controller: HabitsController;
  readonly history: HabitHistory;
  readonly actions: HabitDay;
  /** Null stays on today, also past midnight. */
  readonly chosenDay: string | null;
  readonly onChangeDay: (day: string | null) => void;
  /** What the workspace is called. */
  readonly workspace: string;
  readonly clock: () => HabitClock;
  readonly locale: Locale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onBack?: (() => void) | undefined;
  readonly notice: ReactNode;
}) {
  const m = getMessages(locale);
  const { load, failure, habits, today, syncedAt, waiting, undoing, problem } =
    useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { entries, failed } = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot
  );
  const { timer, busy } = useSyncExternalStore(
    actions.subscribe,
    actions.getSnapshot
  );
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const isTiming = timer !== null;
  useEffect(() => {
    if (!isTiming) return;
    const interval = setInterval(tick, TICK_MS);
    return () => clearInterval(interval);
  }, [isTiming]);

  const day = chosenDay && chosenDay < today ? chosenDay : today;
  const openDay = (next: string) => onChangeDay(next < today ? next : null);
  const { pickDay, sheet: daySheet } = useDayPicker({
    title: m.habitDayChoose,
    today,
    last: today,
    locale,
  });
  const shown = useMemo(
    () =>
      dayHabits({
        rows: habits ?? [],
        entries,
        waiting,
        day,
        today,
        clock: clock(),
      }),
    [habits, entries, waiting, day, today, clock]
  );

  const openForm = ({ id, tracker }: DayHabit) => {
    // A habit with one entry a day has nothing to add to that day.
    const own =
      tracker.trackingMode === 'daily_summary' &&
      day >= shiftDay(today, -FORM_DAYS)
        ? lastEntryOn(history.of(id) ?? [], day)
        : undefined;
    controller.openForm(id, own?.id ?? null, day === today ? null : day);
  };
  const acts: Omit<HabitActs, 'askMood' | 'more'> = {
    add: ({ id }, amount) => void controller.quickAdd(id, amount, day),
    toggle: ({ id, tracker, reached }) => {
      if (reached) void actions.undo(tracker, day);
      else if (day === habitToday(clock())) void controller.checkOff(id);
      else void controller.quickAdd(id, true, day);
    },
    undo: ({ tracker }) => void actions.undo(tracker, day),
    openForm,
    open: ({ id }) => controller.openHabit(id),
    startTimer: ({ id }) => void actions.startTimer(id),
    finishTimer: ({ tracker }) => void actions.finishTimer(tracker),
  };

  return (
    <>
      <HabitsDayScreen
        status={screenStatus(load, failure, habits !== null)}
        offline={failure === 'offline'}
        errorBanner={
          problem
            ? entryChangeProblem(problem, locale)
            : habits && failure && failure !== 'offline'
              ? habitReadProblem(failure, locale)
              : null
        }
        errorDescription={
          failure ? habitReadProblem(failure, locale) : undefined
        }
        locale={locale}
        day={day}
        today={today}
        habits={shown}
        timer={
          timer && {
            habitId: timer.habitId,
            minutes: minutesSince(new Date(timer.startedAt), clock().now),
          }
        }
        busy={busy}
        acts={acts}
        onSetMood={({ tracker }, mood) =>
          void actions.setDay(tracker, day, mood)
        }
        onDiscardTimer={() => void actions.discardTimer()}
        onOpenDay={openDay}
        onChooseDay={() =>
          void pickDay(day).then((picked) => {
            if (picked) openDay(picked);
          })
        }
        onCreateHabit={
          habits ? () => controller.openHabitForm(null) : undefined
        }
        onOpenArchived={habits ? controller.openArchived : undefined}
        onBack={onBack}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onRetry={() => {
          controller.report(null);
          onRefresh();
        }}
        sync={
          <SyncLine
            state={{
              failure,
              syncedAt,
              waiting: waiting.length + undoing.length,
              daysMissing: failed,
            }}
            workspace={workspace}
            timeZone={clock().timeZone}
            locale={locale}
            onSync={onRefresh}
          />
        }
        notice={notice}
      />
      {daySheet}
    </>
  );
}
