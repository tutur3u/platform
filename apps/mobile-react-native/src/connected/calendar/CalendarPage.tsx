import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, BackHandler, Linking } from 'react-native';
import { CalendarAgendaScreen } from '../../features/calendar/CalendarAgendaScreen';
import { CalendarDayScreen } from '../../features/calendar/CalendarDayScreen';
import { CalendarMonthScreen } from '../../features/calendar/CalendarMonthScreen';
import { EventDetailScreen } from '../../features/calendar/EventDetailScreen';
import type {
  CalendarEventItem,
  CalendarViewMode,
} from '../../features/calendar/types';
import { getMessages, type Locale } from '../../l10n';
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
import { type MonthRange, monthOf } from '../../state/calendar-pages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import {
  dayHeading,
  lastSyncText,
  minutesOfDay,
  monthHeading,
  recurrenceText,
  timeLabel,
  toAgendaDays,
  toDayEvents,
  toEventItem,
  toMonthDays,
} from './calendarItems';
import {
  type CalendarMode,
  calendarStatus,
  monthsAround,
  shownDays,
  shownEvents,
} from './calendarView';

/** The calendar of one workspace. */
export function CalendarFeature({
  api,
  workspace,
  locale,
  onBack,
}: Pick<FeatureProps, 'api' | 'locale' | 'onBack'> & {
  readonly workspace: { readonly id: string };
}) {
  return (
    <CalendarPage
      key={workspace.id}
      controller={calendarOf(api, workspace.id)}
      locale={locale}
      onBack={onBack}
    />
  );
}

const MODES: readonly CalendarViewMode[] = ['agenda', 'day', 'month'];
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
  locale,
  onBack,
}: {
  readonly controller: CalendarController;
  readonly locale: Locale;
  readonly onBack?: () => void;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const { firstDay } = state;
  // Until the zone is known nothing is drawn that depends on it.
  const timeZone = state.timeZone ?? 'UTC';
  const instant = useNow();
  const now = wallDateTimeInZone(instant, timeZone);
  const today: CalendarDay = { year: now.year, month: now.month, day: now.day };

  const [mode, setMode] = useState<CalendarMode>('agenda');
  /** Null follows today, also past midnight. */
  const [chosenDay, setChosenDay] = useState<CalendarDay | null>(null);
  const [extraMonths, setExtraMonths] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const day = chosenDay ?? today;

  const shown = shownDays(mode, day, firstDay, extraMonths);
  const [firstMonth, lastMonth] = monthsAround(shown);
  const months = useMemo<MonthRange>(
    () => [firstMonth, lastMonth],
    [firstMonth, lastMonth]
  );

  const { refreshing, refresh } = useReload(() =>
    controller.show(months, true)
  );
  // Months that come into view. Those the reload is reading are left to it.
  useEffect(() => {
    void controller.show(months);
  }, [controller, months]);

  const { events, occurrences } = useMemo(
    () => shownEvents(state, months, timeZone),
    [state, months, timeZone]
  );

  // Copies can be old, so their time is said wherever they can be seen.
  const connected =
    (state.sources?.connections.length ?? 0) > 0 ||
    events.some(({ event }) => event.connectedTo);
  const syncNote =
    connected && state.lastSync !== undefined
      ? lastSyncText(state.lastSync, timeZone, locale)
      : null;

  const goTo = useCallback((next: CalendarDay | null) => {
    setChosenDay(next);
    setExtraMonths(0);
  }, []);
  const open = ({ id }: CalendarEventItem) => {
    setOpened(id);
    const found = events.find(({ event }) => event.id === id);
    if (found) void controller.check(found.event);
  };

  if (opened) {
    const projected = events.find(({ event }) => event.id === opened);
    const occurrence = occurrences.get(opened);
    const item = projected && toEventItem(projected, now, locale);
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
        onBack={() => setOpened(null)}
      />
    );
  }

  const agenda =
    mode === 'agenda'
      ? toAgendaDays(events, shown.start, shown.end, now, locale)
      : [];
  const focus = monthOf(day);
  const { status, offline, banner, reason } = calendarStatus(
    state,
    // An agenda without rows says that nothing is planned, so all its months
    // have to be known by then.
    mode === 'agenda' && agenda.length === 0 ? months : [focus, focus],
    months,
    mode !== 'agenda' || agenda.length > 0,
    locale
  );
  const shared = {
    status,
    offline,
    errorBanner: banner,
    errorDescription: reason,
    locale,
    syncNote,
    viewModes: MODES,
    onViewModeChange: (next: CalendarViewMode) => setMode(next as CalendarMode),
    onPressToday: () => goTo(null),
    onOpenEvent: open,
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
        scopeKey={`${controller.workspaceId}:${focus}`}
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
      onSelectDay={(key) => {
        selectDay(key);
        setMode('day');
      }}
      hasMore
      onLoadMore={() => setExtraMonths((count) => count + 1)}
    />
  );
}

/** One event's details. Without an item the server no longer has the event. */
function EventPage({
  item,
  syncNote,
  locale,
  onBack,
}: {
  readonly item: CalendarEventItem | null;
  readonly syncNote: string | null;
  readonly locale: Locale;
  readonly onBack: () => void;
}) {
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [onBack]);
  const [noMaps, setNoMaps] = useState(false);
  return (
    <EventDetailScreen
      status="ready"
      errorBanner={noMaps ? getMessages(locale).commonSomethingWentWrong : null}
      event={item}
      readOnly
      syncNote={syncNote}
      locale={locale}
      onBack={onBack}
      onOpenLocation={(place) => {
        setNoMaps(false);
        Linking.openURL(
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
        ).catch(() => setNoMaps(true));
      }}
    />
  );
}
