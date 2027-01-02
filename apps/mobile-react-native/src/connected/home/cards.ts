import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HabitsApi } from '../../data/habits-api';
import type { WorkspaceAccess } from '../../data/workspace-access';
import { WorkspaceRequests } from '../../data/workspace-requests';
import { resolveDefaultTimeZone } from '../../features/habits/habitEntryModel';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { type WallDateTime, wallDateTimeInZone } from '../../logic/calendar';
import type { HabitClock } from '../../logic/habits';
import {
  type CalendarState,
  calendarOf,
} from '../../state/calendar-controller';
import { type MonthRange, monthOf } from '../../state/calendar-pages';
import {
  HabitsController,
  type HabitsState,
} from '../../state/habits-controller';
import type { TasksState } from '../../state/tasks-controller';
import type { ScreenStatus } from '../../ui';
import { toDayEvents } from '../calendar/calendarItems';
import { shownEvents } from '../calendar/calendarView';
import { toHabitItem } from '../habits/habitItems';
import { habitReadProblem } from '../habits/habitMessages';
import { withLastLoaded } from '../lastLoaded';
import { failureLine, screenStatus } from '../loadStatus';
import { screenStatus as habitsStatus } from '../requestMessages';
import { shortText } from '../shortText';
import { toTaskItems } from '../taskItems';
import { useAccountTasks } from '../tasks/TasksContext';
import { calendarRead } from './calendarRead';
import type { HomeCardRow, HomeCardState } from './HomeCard';
import { useCardReload } from './useCardReload';
import {
  weekAheadCard,
  weekAheadMonths,
  type WeekAheadState,
} from './weekAhead';

/** The phone's own zone until the calendar knows the person's. */
const zoneOf = ({ timeZone }: CalendarState) =>
  timeZone ?? resolveDefaultTimeZone();

export interface HomeCardData {
  readonly state: HomeCardState;
  readonly refreshing: boolean;
  readonly refresh: () => void;
}

const TITLE = 200;

/**
 * Only what is ready shows rows; anything else says why it does not. Rows that
 * could not be brought up to date say that they are from `loadedAt`.
 */
function cardState(
  status: ScreenStatus,
  problem: string | null | undefined,
  rows: readonly HomeCardRow[],
  loadedAt: number | null,
  locale: Locale
): HomeCardState {
  if (status === 'loading') return { status, rows: [], problem: null };
  if (status === 'ready') {
    return {
      status,
      rows: rows.map((row) => ({ ...row, title: shortText(row.title, TITLE) })),
      problem: problem ? withLastLoaded(problem, loadedAt, locale) : null,
    };
  }
  return {
    status: 'problem',
    rows: [],
    problem: problem ?? getMessages(locale).connectedUnavailable,
  };
}

/** Open tasks that are due today or late, late ones first. */
export function tasksCard(
  { tasks, tasksLoad, tasksFailure, loadedAt }: TasksState,
  locale: Locale,
  now: Date
): HomeCardState {
  const items = toTaskItems(tasks, locale, now);
  const due = (['overdue', 'today'] as const).flatMap((section) =>
    items.filter((item) => item.section === section)
  );
  return cardState(
    screenStatus(tasksLoad, tasksFailure, loadedAt !== null),
    failureLine(tasksFailure, locale),
    due.map(({ id, title, section, dueDateLabel }) => {
      const late = section === 'overdue';
      const m = getMessages(locale);
      return {
        id,
        title,
        detail: late
          ? [m.dashboardTaskOverdue, dueDateLabel].filter(Boolean).join(' · ')
          : undefined,
        icon: late ? 'alert-circle-outline' : 'checkbox-outline',
        tone: late ? 'red' : undefined,
      };
    }),
    loadedAt?.getTime() ?? null,
    locale
  );
}

const todayIn = (state: CalendarState, now: Date) =>
  wallDateTimeInZone(now, zoneOf(state));

/** What is still to come or going on today, in the person's own zone. */
export function eventsCard(
  state: CalendarState,
  locale: Locale,
  now: Date
): HomeCardState {
  const wall = todayIn(state, now);
  const month = monthOf(wall);
  const months: MonthRange = [month, month];
  const { events } = shownEvents(state, months, zoneOf(state));
  const { allDay, timed } = toDayEvents(events, wall, wall, locale);
  const rows = [
    ...allDay,
    ...timed.sort((a, b) => a.startMinutes - b.startMinutes),
  ].filter(({ isPast }) => !isPast);
  const read = calendarRead(state, months, rows.length > 0, locale);
  const m = getMessages(locale);
  return {
    ...read,
    rows:
      read.status === 'ready'
        ? rows.map(({ id, title, isAllDay, timeRangeLabel }) => ({
            id,
            title: shortText(title, TITLE),
            detail: isAllDay ? m.calendarAllDay : timeRangeLabel,
            icon: 'calendar-outline',
          }))
        : [],
  };
}

/** How many habits are done, without naming any. The names are in Habits. */
export function habitsCard(
  { load, failure, habits, waiting }: HabitsState,
  clock: HabitClock,
  loadedAt: number | null,
  locale: Locale
): HomeCardState {
  const items = (habits ?? []).map((row) =>
    toHabitItem(row, clock, locale, waiting)
  );
  const total = items.length;
  const done = items.filter(({ doneToday }) => doneToday).length;
  const all = done === total;
  const m = getMessages(locale);
  const title = formatMessage(m.homeHabitsDone, { done, total }, locale);
  return cardState(
    habitsStatus(load, failure, habits !== null),
    failure && habitReadProblem(failure, locale),
    total === 0
      ? []
      : [
          {
            id: 'today',
            title,
            label: `${m.homeCardsHabits}. ${title}`,
            icon: all ? 'checkmark-circle' : 'ellipse-outline',
            tone: all ? 'green' : undefined,
          },
        ],
    loadedAt,
    locale
  );
}

export function useTasksCard(locale: Locale, turn: number): HomeCardData {
  const { controller } = useAccountTasks();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const reload = useCardReload(controller.syncTasks, turn);
  return { ...reload, state: tasksCard(state, locale, new Date()) };
}

export function useEventsCard(
  api: WorkspaceAccess,
  workspaceId: string,
  locale: Locale,
  turn: number
): HomeCardData & {
  readonly today: WallDateTime;
  readonly week: WeekAheadState;
} {
  const controller = calendarOf(api, workspaceId);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const now = new Date();
  const today = todayIn(state, now);
  // Both cards come from one read, also when the week ends in another month.
  const [month, last] = weekAheadMonths(today);
  const reload = useCardReload(
    () => controller.show([month, last], true),
    turn
  );
  // Another zone or midnight can lead to a month that was not read yet. What
  // the reload is reading is left to it.
  useEffect(() => {
    void controller.show([month, last]);
  }, [controller, month, last]);
  return {
    ...reload,
    state: eventsCard(state, locale, now),
    today,
    week: weekAheadCard(state, today, zoneOf(state), locale),
  };
}

export const phoneClock = (): HabitClock => ({
  now: new Date(),
  timeZone: resolveDefaultTimeZone(),
});

export function useHabitsCard(
  api: WorkspaceAccess,
  workspaceId: string,
  locale: Locale,
  turn: number
): HomeCardData {
  const [controller] = useState(
    () =>
      new HabitsController(
        workspaceId,
        new HabitsApi(new WorkspaceRequests({ ...api, base: api.tasksBase })),
        phoneClock,
        () => api.newId().toLowerCase(),
        api.sessionEnded,
        api.keptEntries.for(api.userId, workspaceId)
      )
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  // Every answer is another list, also when nothing in it has changed.
  const read = useRef<{ habits: unknown; at: number | null }>({
    habits: null,
    at: null,
  });
  if (state.load === 'ready' && state.habits !== read.current.habits) {
    read.current = { habits: state.habits, at: Date.now() };
  }
  useEffect(() => {
    controller.start();
    return controller.dispose;
  }, [controller]);
  const reload = useCardReload(controller.refresh, turn);
  return {
    ...reload,
    state: habitsCard(state, phoneClock(), read.current.at, locale),
  };
}
