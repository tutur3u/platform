import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getMessages, type Locale } from '../../l10n';
import type {
  FirstDayOfWeek,
  FirstDayOfWeekPreference,
} from '../../logic/shared/firstDayOfWeek';
import { formatDateKey, type CalendarDate } from '../../logic/shared/zonedTime';
import { ScreenStateGate, Sheet, type ScreenStatus } from '../../ui';
import {
  clampHistoryDayDate,
  clampHistoryMonthYear,
  computeYearPageStart,
  getHistoryDayLastDate,
  getZonedTodayDate,
  HISTORY_PERIOD_MAX_YEAR,
  HISTORY_PERIOD_MIN_YEAR,
  HISTORY_PERIOD_YEAR_PAGE_SIZE,
  resolveAnchorCalendarDate,
  resolveHistoryFirstDayOfWeek,
  type HistoryPeriodViewMode,
} from './historyPeriodSelector';
import {
  DayPeriodCalendar,
  MonthPeriodGrid,
  WeekPeriodList,
  YearPeriodGrid,
} from './HistoryPeriodSelectorViews';

export interface HistoryPeriodSelectorSheetProps {
  /** Required account + workspace scope key; changing it resets picker state and closes the sheet. */
  scopeKey: string;
  visible: boolean;
  /** Period granularity matching Flutter's `HistoryViewMode`. */
  viewMode: HistoryPeriodViewMode;
  /** Required IANA time zone used for today, current week, and day bounds. */
  timeZone: string;
  /**
   * Initial anchor date (`YYYY-MM-DD`, ISO-8601 timestamp, or `CalendarDate`).
   * Falls back to today in `timeZone` when omitted or invalid.
   */
  initialAnchorDate?: string | CalendarDate | null;
  /** Explicit ISO first day of week (`1` = Monday .. `7` = Sunday). */
  firstDayOfWeek?: FirstDayOfWeek;
  /** Optional user first-day-of-week preference when `firstDayOfWeek` is omitted. */
  userFirstDayOfWeek?: FirstDayOfWeekPreference;
  /** Optional workspace first-day-of-week preference when `firstDayOfWeek` is omitted. */
  workspaceFirstDayOfWeek?: FirstDayOfWeekPreference;
  /** Permission to select a history period. Defaults to `false`. */
  canSelectPeriod?: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** Injectable clock for deterministic timezone tests. */
  now?: () => Date;
  /**
   * Called with the selected period anchor date key (`YYYY-MM-DD`):
   * day -> selected day, week -> week start aligned to `firstDayOfWeek`, month -> `YYYY-MM-01`.
   */
  onSelect: (dateKey: string) => void;
  onClose: () => void;
  onRetry?: () => void;
}

const DEFAULT_NOW = () => new Date();

/**
 * Period picker sheet matching Flutter's `HistoryPeriodSelectorSheet`
 * (`history_period_selector_sheet.dart`): Day calendar (`2020..now.year+5`),
 * Week list with configurable `firstDayOfWeek` and `Current` marker,
 * Month 3x4 grid, and Year 12-year page grid (`>= 2020`).
 */
export function HistoryPeriodSelectorSheet({
  scopeKey,
  visible,
  viewMode,
  timeZone,
  initialAnchorDate,
  firstDayOfWeek,
  userFirstDayOfWeek,
  workspaceFirstDayOfWeek,
  canSelectPeriod = false,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  now = DEFAULT_NOW,
  onSelect,
  onClose,
  onRetry,
}: HistoryPeriodSelectorSheetProps) {
  const m = getMessages(locale);

  const effectiveStatus: ScreenStatus = !canSelectPeriod
    ? 'no-permission'
    : status;

  const today = getZonedTodayDate(now(), timeZone);
  const todayKey = formatDateKey(today);
  const dayLastDate = getHistoryDayLastDate(today);

  const resolvedAnchor = resolveAnchorCalendarDate(
    initialAnchorDate,
    timeZone,
    today
  );
  const clampedDayAnchor = clampHistoryDayDate(resolvedAnchor, today);
  const initialYearMonth =
    viewMode === 'day'
      ? { year: clampedDayAnchor.year, month: clampedDayAnchor.month }
      : clampHistoryMonthYear(resolvedAnchor);
  const anchorKey = formatDateKey(resolvedAnchor);

  const [selectedYear, setSelectedYear] = useState(initialYearMonth.year);
  const [selectedMonth, setSelectedMonth] = useState(initialYearMonth.month);
  const [yearPageStart, setYearPageStart] = useState(() =>
    computeYearPageStart(initialYearMonth.year)
  );
  const [showYearPicker, setShowYearPicker] = useState(false);

  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setSelectedYear(initialYearMonth.year);
    setSelectedMonth(initialYearMonth.month);
    setYearPageStart(computeYearPageStart(initialYearMonth.year));
    setShowYearPicker(false);
  }, [
    scopeKey,
    visible,
    viewMode,
    timeZone,
    anchorKey,
    todayKey,
    initialYearMonth.year,
    initialYearMonth.month,
  ]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Clear state and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const effectiveFirstDay = useMemo(
    () =>
      resolveHistoryFirstDayOfWeek({
        firstDayOfWeek,
        userFirstDayOfWeek,
        workspaceFirstDayOfWeek,
        locale,
      }),
    [firstDayOfWeek, userFirstDayOfWeek, workspaceFirstDayOfWeek, locale]
  );

  const maxYearForMode =
    viewMode === 'day' ? dayLastDate.year : HISTORY_PERIOD_MAX_YEAR;

  const handleToggleYearPicker = () => {
    setShowYearPicker((prev) => {
      const next = !prev;
      if (next) {
        setYearPageStart(computeYearPageStart(selectedYear));
      }
      return next;
    });
  };

  const handleSelectYear = (year: number) => {
    if (year < HISTORY_PERIOD_MIN_YEAR || year > maxYearForMode) return;
    setSelectedYear(year);
    setShowYearPicker(false);
  };

  const handlePreviousMonth = () => {
    if (selectedMonth === 1) {
      if (selectedYear > HISTORY_PERIOD_MIN_YEAR) {
        setSelectedYear((y) => y - 1);
        setSelectedMonth(12);
      }
      return;
    }
    setSelectedMonth((mo) => mo - 1);
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      if (selectedYear < maxYearForMode) {
        setSelectedYear((y) => y + 1);
        setSelectedMonth(1);
      }
      return;
    }
    setSelectedMonth((mo) => mo + 1);
  };

  const handleSelectPeriodKey = (dateKey: string) => {
    if (!canSelectPeriod || effectiveStatus !== 'ready') return;
    onSelect(dateKey);
    onClose();
  };

  const sheetTitle = (() => {
    if (effectiveStatus === 'no-permission') {
      return m.timerHistory;
    }
    if (showYearPicker) {
      return m.timerHistoryPickerYearTitle;
    }
    switch (viewMode) {
      case 'day':
        return m.calendarDayView;
      case 'week':
        return m.calendarWeekView;
      case 'month':
        return m.calendarMonthView;
    }
  })();

  const canGoPrevMonth =
    selectedYear > HISTORY_PERIOD_MIN_YEAR ||
    (selectedYear === HISTORY_PERIOD_MIN_YEAR && selectedMonth > 1);
  const canGoNextMonth =
    selectedYear < maxYearForMode ||
    (selectedYear === maxYearForMode && selectedMonth < 12);

  const renderPickerContent = () => {
    if (showYearPicker) {
      return (
        <YearPeriodGrid
          selectedYear={selectedYear}
          yearPageStart={yearPageStart}
          maxYear={maxYearForMode}
          locale={locale}
          onPreviousPage={() =>
            setYearPageStart((start) =>
              Math.max(
                HISTORY_PERIOD_MIN_YEAR,
                start - HISTORY_PERIOD_YEAR_PAGE_SIZE
              )
            )
          }
          onNextPage={() =>
            setYearPageStart((start) =>
              Math.min(
                HISTORY_PERIOD_MAX_YEAR - (HISTORY_PERIOD_YEAR_PAGE_SIZE - 1),
                start + HISTORY_PERIOD_YEAR_PAGE_SIZE
              )
            )
          }
          onSelectYear={handleSelectYear}
        />
      );
    }

    switch (viewMode) {
      case 'day':
        return (
          <DayPeriodCalendar
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            selectedDate={clampedDayAnchor}
            today={today}
            dayLastDate={dayLastDate}
            firstDayOfWeek={effectiveFirstDay}
            locale={locale}
            canGoPrevMonth={canGoPrevMonth}
            canGoNextMonth={canGoNextMonth}
            onPreviousMonth={handlePreviousMonth}
            onNextMonth={handleNextMonth}
            onToggleYearPicker={handleToggleYearPicker}
            onSelectDateKey={handleSelectPeriodKey}
          />
        );
      case 'week':
        return (
          <WeekPeriodList
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            anchorDate={resolvedAnchor}
            today={today}
            firstDayOfWeek={effectiveFirstDay}
            locale={locale}
            canGoPrevMonth={canGoPrevMonth}
            canGoNextMonth={canGoNextMonth}
            onPreviousMonth={handlePreviousMonth}
            onNextMonth={handleNextMonth}
            onToggleYearPicker={handleToggleYearPicker}
            onSelectDateKey={handleSelectPeriodKey}
          />
        );
      case 'month':
        return (
          <MonthPeriodGrid
            selectedYear={selectedYear}
            anchorDate={resolvedAnchor}
            locale={locale}
            onPreviousYear={() =>
              setSelectedYear((y) => Math.max(HISTORY_PERIOD_MIN_YEAR, y - 1))
            }
            onNextYear={() =>
              setSelectedYear((y) => Math.min(HISTORY_PERIOD_MAX_YEAR, y + 1))
            }
            onToggleYearPicker={handleToggleYearPicker}
            onSelectDateKey={handleSelectPeriodKey}
          />
        );
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      testID="history-period-selector-sheet"
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={effectiveStatus === 'ready'}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerHistoryNoSessionsForPeriod,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {renderPickerContent()}
      </ScreenStateGate>
    </Sheet>
  );
}
