import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { CalendarAgendaScreen } from '../../features/calendar/CalendarAgendaScreen';
import { CalendarDayScreen } from '../../features/calendar/CalendarDayScreen';
import { CalendarMonthScreen } from '../../features/calendar/CalendarMonthScreen';
import { CalendarMultiDayScreen } from '../../features/calendar/CalendarMultiDayScreen';
import type {
  CalendarEventItem,
  CalendarViewMode,
} from '../../features/calendar/types';
import { ALL_VIEW_MODES } from '../../features/calendar/viewModeTabs';
import type { Locale } from '../../l10n';
import {
  addDaysToCalendarDay,
  addMonthsToCalendarDay,
  type CalendarDay,
  wallDateTimeInZone,
} from '../../logic/calendar';
import { formatDateKey, parseDateKey } from '../../logic/shared/zonedTime';
import {
  type CalendarController,
  calendarOf,
} from '../../state/calendar-controller';
import {
  allMonths,
  type MonthRange,
  monthOf,
} from '../../state/calendar-pages';
import {
  type CalendarAddController,
  calendarAddOf,
} from '../../state/calendar-add-controller';
import { type CalendarSync, calendarSyncOf } from '../../state/calendar-sync';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { CalendarChoicePage } from './CalendarChoicePage';
import {
  dayHeading,
  copiesText,
  minutesOfDay,
  monthHeading,
  rangeHeading,
  recurrenceText,
  timeLabel,
  toAgendaDays,
  toDayColumns,
  toDayEvents,
  toMonthDays,
  toOpenedItem,
} from './calendarItems';
import {
  calendarStatus,
  monthsAround,
  neededMonths,
  shownDays,
  shownEvents,
} from './calendarView';
import { CalendarSearchPage } from './CalendarSearchPage';
import { EventAddNotice } from './EventAddNotice';
import { EventAddPage } from './EventAddPage';
import { EventPage } from './EventPage';

/** Adding events is not offered yet. */
const ADDING = false;

/** The calendar of one workspace. */
export function CalendarFeature({
  api,
  workspace,
  locale,
  onBack,
  adding = ADDING,
}: Pick<FeatureProps, 'api' | 'locale' | 'onBack'> & {
  readonly workspace: { readonly id: string };
  readonly adding?: boolean;
}) {
  return (
    <CalendarPage
      key={workspace.id}
      controller={calendarOf(api, workspace.id)}
      addController={calendarAddOf(api, workspace.id)}
      sync={calendarSyncOf(api, workspace.id)}
      adding={adding}
      locale={locale}
      onBack={onBack}
    />
  );
}

/** The day opens an hour before now, or in the morning of any other day. */
const MORNING_MINUTES = 7 * 60;

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = setInterval(update, 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') update();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return now;
}

function CalendarPage({
  controller,
  addController,
  sync,
  adding,
  locale,
  onBack,
}: {
  readonly controller: CalendarController;
  readonly addController: CalendarAddController;
  readonly sync: CalendarSync;
  readonly adding: boolean;
  readonly locale: Locale;
  readonly onBack?: () => void;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const add = useSyncExternalStore(
    addController.subscribe,
    addController.getSnapshot
  );
  const { firstDay } = state;
  // Until the zone is known nothing is drawn that depends on it.
  const timeZone = state.timeZone ?? 'UTC';
  const instant = useNow();
  const now = wallDateTimeInZone(instant, timeZone);
  const today: CalendarDay = { year: now.year, month: now.month, day: now.day };

  const [mode, setMode] = useState<CalendarViewMode>('agenda');
  /** Null follows today, also past midnight. */
  const [chosenDay, setChosenDay] = useState<CalendarDay | null>(null);
  const [extraMonths, setExtraMonths] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** What is searched for; null while the search is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const day = chosenDay ?? today;

  const shown = shownDays(mode, day, firstDay, extraMonths);
  const [firstMonth, lastMonth] = monthsAround(shown, mode);
  const months = useMemo<MonthRange>(
    () => [firstMonth, lastMonth],
    [firstMonth, lastMonth]
  );

  const onScreen = useRef(months);
  onScreen.current = months;
  const copy = (byPerson: boolean) =>
    void sync.ask(byPerson, () => controller.show(onScreen.current, true));
  const { refreshing, refresh: reload } = useReload(async () => {
    await Promise.all([
      controller.show(months, true),
      controller.showAccounts(choosing),
      adding && addController.show(),
    ]);
    copy(false);
  });
  const refresh = () => {
    copy(true);
    void controller.showPreferences(true);
    if (adding) void addController.show(true);
    reload();
  };
  // The zone of the phone can be another one after a while in the background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void controller.showPreferences(true);
    });
    return () => subscription.remove();
  }, [controller]);
  // Months that come into view. Those the reload is reading are left to it.
  useEffect(() => {
    void controller.show(months);
  }, [controller, months]);

  const { events, occurrences } = useMemo(
    () => shownEvents(state, months, timeZone),
    [state, months, timeZone]
  );

  // A search looks at everything that was read, also outside of the view.
  const searching = query !== null;
  const everything = useMemo(
    () =>
      searching
        ? shownEvents(state, allMonths(state.events), timeZone)
        : { events, occurrences },
    [searching, state, timeZone, events, occurrences]
  );

  // Copies can be old, so their time is said to those who connected an account
  // and wherever copies can be seen.
  const connected =
    (state.accounts?.length ?? 0) > 0 ||
    events.some(({ event }) => event.connectedTo);
  const syncNote =
    connected && state.copies !== undefined
      ? copiesText(state.copies, timeZone, locale)
      : null;

  const goTo = useCallback((next: CalendarDay | null) => {
    setChosenDay(next);
    setExtraMonths(0);
  }, []);
  const close = useCallback(() => setOpened(null), []);
  const closeChoice = useCallback(() => setChoosing(false), []);
  const closeSearch = useCallback(() => setQuery(null), []);
  const open = ({ id }: CalendarEventItem) => {
    setOpened(id);
    const found = everything.events.find(({ event }) => event.id === id);
    if (found) void controller.check(found.event);
  };

  if (add.open && add.form) {
    return (
      <EventAddPage
        controller={addController}
        state={add}
        form={add.form}
        today={today}
        locale={locale}
      />
    );
  }

  if (opened) {
    const projected = everything.events.find(
      ({ event }) => event.id === opened
    );
    const occurrence = everything.occurrences.get(opened);
    const item = projected && toOpenedItem(projected, now, locale);
    return (
      <EventPage
        item={
          item && occurrence
            ? {
                ...item,
                recurrenceSummary: recurrenceText(
                  occurrence.rule,
                  occurrence.originalStartLocal,
                  locale
                ),
              }
            : (item ?? null)
        }
        syncNote={syncNote}
        locale={locale}
        onBack={close}
      />
    );
  }

  if (choosing) {
    return (
      <CalendarChoicePage
        controller={controller}
        state={state}
        locale={locale}
        refreshing={refreshing}
        onRefresh={refresh}
        onBack={closeChoice}
      />
    );
  }

  const agenda =
    mode === 'agenda'
      ? toAgendaDays(events, shown.start, shown.end, now, locale)
      : [];
  const view = calendarStatus(
    state,
    mode === 'agenda' && agenda.length === 0
      ? // Without rows it says that nothing is planned in all these months.
        months
      : neededMonths(state, mode, day, shown),
    months,
    mode !== 'agenda' || agenda.length > 0,
    locale
  );
  const { status, offline, banner, reason } = view;
  if (query !== null) {
    return (
      <CalendarSearchPage
        state={state}
        events={everything.events}
        now={now}
        view={view}
        query={query}
        locale={locale}
        onQueryChange={setQuery}
        onOpenEvent={open}
        onRetry={refresh}
        onBack={closeSearch}
      />
    );
  }

  // Without the right to read events there is none to add them either.
  const canAdd =
    adding &&
    add.restored &&
    add.calendars !== null &&
    state.timeZone !== null &&
    status !== 'no-permission';
  const openForm = () => addController.openForm(day, timeZone);
  const shared = {
    status,
    offline,
    errorBanner: banner,
    errorDescription: reason,
    locale,
    syncNote,
    notice: (
      <EventAddNotice
        controller={addController}
        state={add}
        onOpen={openForm}
        locale={locale}
      />
    ),
    onCreateEvent: canAdd ? openForm : undefined,
    viewModes: ALL_VIEW_MODES,
    onViewModeChange: setMode,
    onPressToday: () => goTo(null),
    onOpenEvent: open,
    onChooseCalendars: () => setChoosing(true),
    onSearch: () => setQuery(''),
    refreshing,
    onRefresh: refresh,
    onRetry: refresh,
    onBack,
  };
  const dateKey = formatDateKey(day);

  if (mode === 'day') {
    const { allDay, timed } = toDayEvents(events, day, now, locale);
    const isToday = dateKey === formatDateKey(today);
    const step = (days: number) => () => goTo(addDaysToCalendarDay(day, days));
    return (
      <CalendarDayScreen
        {...shared}
        dateKey={dateKey}
        dateHeading={dayHeading(day, locale)}
        allDayEvents={allDay}
        timedEvents={timed}
        currentMinutes={isToday ? minutesOfDay(now) : null}
        startMinutes={
          isToday ? Math.max(0, minutesOfDay(now) - 60) : MORNING_MINUTES
        }
        onPreviousDay={step(-1)}
        onNextDay={step(1)}
      />
    );
  }

  const selectDay = (key: string) => goTo(parseDateKey(key));
  const openDay = (key: string) => {
    selectDay(key);
    setMode('day');
  };
  if (mode === 'threeDays' || mode === 'week') {
    const { days, allDay } = toDayColumns(events, shown, day, now, locale);
    const step = (direction: 1 | -1) => () =>
      goTo(addDaysToCalendarDay(day, direction * days.length));
    return (
      <CalendarMultiDayScreen
        {...shared}
        mode={mode}
        scopeKey={controller.workspaceId}
        rangeHeading={rangeHeading(shown, locale)}
        days={days}
        allDayEntries={allDay}
        startMinutes={
          days.some(({ isToday }) => isToday)
            ? Math.max(0, minutesOfDay(now) - 60)
            : MORNING_MINUTES
        }
        onPreviousRange={step(-1)}
        onNextRange={step(1)}
        onSelectDay={openDay}
      />
    );
  }
  if (mode === 'month') {
    const { weekdays, days } = toMonthDays(
      events,
      day,
      day,
      firstDay,
      now,
      locale
    );
    const step = (count: number) => () =>
      goTo(addMonthsToCalendarDay({ ...day, day: 1 }, count));
    return (
      <CalendarMonthScreen
        {...shared}
        scopeKey={`${controller.workspaceId}:${monthOf(day)}`}
        monthHeading={monthHeading(day, locale)}
        weekdayHeaders={weekdays}
        // A month that was never read is not drawn as an empty one.
        days={status === 'ready' ? days : []}
        selectedDateKey={dateKey}
        onSelectDay={selectDay}
        onPreviousMonth={step(-1)}
        onNextMonth={step(1)}
      />
    );
  }

  return (
    <CalendarAgendaScreen
      {...shared}
      scopeKey={`${controller.workspaceId}:${dateKey}`}
      days={agenda}
      todayDateKey={formatDateKey(today)}
      nowTimeLabel={timeLabel(now, locale)}
      onSelectDay={openDay}
      hasMore
      onLoadMore={() => setExtraMonths((count) => count + 1)}
    />
  );
}
