import React, { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  normalizeFirstDayOfWeek,
  type FirstDayIndex,
  type FirstDayOfWeek,
} from '../../logic/shared/firstDayOfWeek';
import {
  daysInMonth,
  formatDateKey,
  isoWeekdayOfDate,
} from '../../logic/shared/zonedTime';
import {
  Button,
  Card,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type SorbetHueName,
} from '../../ui';
import { resolveCalendarHue } from './timelineAxis';
import type {
  CalendarFullViewMode,
  CalendarYearDay,
  CalendarYearMonth,
} from './partsTypes';

const MONTH_NAMES: Record<Locale, readonly string[]> = {
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  vi: [
    'Tháng 1',
    'Tháng 2',
    'Tháng 3',
    'Tháng 4',
    'Tháng 5',
    'Tháng 6',
    'Tháng 7',
    'Tháng 8',
    'Tháng 9',
    'Tháng 10',
    'Tháng 11',
    'Tháng 12',
  ],
};

// Indexed by ISO weekday 1 (Monday) .. 7 (Sunday).
const WEEKDAY_SHORT: Record<Locale, Record<number, string>> = {
  en: { 1: 'M', 2: 'T', 3: 'W', 4: 'T', 5: 'F', 6: 'S', 7: 'S' },
  vi: { 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7', 7: 'CN' },
};

export function buildCalendarYearMonths(params: {
  readonly year: number;
  readonly firstDayOfWeek: FirstDayOfWeek | FirstDayIndex;
  readonly locale?: Locale;
  readonly todayDateKey?: string | null;
  readonly selectedDateKey?: string | null;
  readonly eventTonesByDateKey?: Readonly<
    Record<string, readonly SorbetHueName[]>
  >;
}): readonly CalendarYearMonth[] {
  const {
    year,
    firstDayOfWeek,
    locale = 'en',
    todayDateKey = null,
    selectedDateKey = null,
    eventTonesByDateKey = {},
  } = params;
  const isoFirst = normalizeFirstDayOfWeek(firstDayOfWeek);
  const weekdayLabels = Array.from({ length: 7 }, (_, i) => {
    const iso = ((isoFirst - 1 + i) % 7) + 1;
    return WEEKDAY_SHORT[locale][iso] ?? '';
  });

  return Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const monthLabel = MONTH_NAMES[locale][idx] ?? String(month);
    const totalDays = daysInMonth(year, month);
    const firstIso = isoWeekdayOfDate(year, month, 1);
    const leadingBlanks = (firstIso - isoFirst + 7) % 7;
    const totalCells = Math.ceil((leadingBlanks + totalDays) / 7) * 7;

    const cells: (CalendarYearDay | null)[] = [];
    for (let cellIdx = 0; cellIdx < totalCells; cellIdx++) {
      const dayNumber = cellIdx - leadingBlanks + 1;
      if (dayNumber < 1 || dayNumber > totalDays) {
        cells.push(null);
      } else {
        const dateKey = formatDateKey({ year, month, day: dayNumber });
        const tones = (eventTonesByDateKey[dateKey] ?? []).slice(0, 2);
        cells.push({
          dateKey,
          dayNumber,
          fullDateLabel:
            locale === 'vi'
              ? `${dayNumber} ${monthLabel}, ${year}`
              : `${monthLabel} ${dayNumber}, ${year}`,
          isToday: dateKey === todayDateKey,
          isSelected: dateKey === selectedDateKey,
          eventTones: tones,
        });
      }
    }

    return {
      year,
      month,
      monthLabel,
      weekdayLabels,
      cells,
    };
  });
}

export interface CalendarYearScreenProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  year: number;
  months: readonly CalendarYearMonth[];
  canManage?: boolean;
  onViewModeChange?: (mode: CalendarFullViewMode) => void;
  onPreviousYear: () => void;
  onNextYear: () => void;
  onSelectDay: (dateKey: string) => void;
  onPressToday?: () => void;
  onCreateEvent?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
}

export function CalendarYearScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  year,
  months,
  canManage = true,
  onViewModeChange,
  onPreviousYear,
  onNextYear,
  onSelectDay,
  onPressToday,
  onCreateEvent,
  onBack,
  onRetry,
}: CalendarYearScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const canCreate = !isNoPermission && canManage && Boolean(onCreateEvent);
  const scrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [scopeKey, year]);

  const modeTabs = useMemo(
    () => [
      { key: 'agenda' as const, label: m.calendarAgendaView },
      { key: 'day' as const, label: m.calendarDayView },
      { key: 'threeDays' as const, label: m.calendarThreeDayView },
      { key: 'week' as const, label: m.calendarWeekView },
      { key: 'month' as const, label: m.calendarMonthView },
      { key: 'year' as const, label: m.calendarYearView },
    ],
    [m]
  );

  return (
    <Screen
      title={m.calendarTitle}
      subtitle={isNoPermission ? undefined : String(year)}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {onPressToday ? (
              <Button
                testID="calendar-year-today"
                label={m.calendarToday}
                size="sm"
                variant="outline"
                onPress={onPressToday}
              />
            ) : null}
            {canCreate && onCreateEvent ? (
              <IconButton
                testID="calendar-year-create"
                icon="add"
                variant="primary"
                accessibilityLabel={m.calendarEventCreate}
                onPress={onCreateEvent}
              />
            ) : null}
          </View>
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={months.length > 0}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateEvent : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.calendarEmpty,
          emptyActionLabel: canCreate ? m.calendarEventCreate : undefined,
          errorTitle: m.calendarLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['6'],
            gap: theme.space['3'],
          }}
        >
          {onViewModeChange ? (
            <Tabs<CalendarFullViewMode>
              testID="calendar-year-mode-tabs"
              scrollable
              value="year"
              onChange={onViewModeChange}
              items={modeTabs}
            />
          ) : null}

          <View style={[styles.navBar, { gap: theme.space['2'] }]}>
            <IconButton
              testID="calendar-year-prev"
              icon="chevron-back"
              variant="surface"
              accessibilityLabel={m.calendarYearPrevious}
              onPress={onPreviousYear}
            />
            <Text variant="heading" align="center" style={styles.flex}>
              {year}
            </Text>
            <IconButton
              testID="calendar-year-next"
              icon="chevron-forward"
              variant="surface"
              accessibilityLabel={m.calendarYearNext}
              onPress={onNextYear}
            />
          </View>

          {months.map((month) => {
            const rows: (CalendarYearDay | null)[][] = [];
            for (let i = 0; i < month.cells.length; i += 7) {
              rows.push(month.cells.slice(i, i + 7));
            }
            return (
              <Card
                key={`${month.year}-${month.month}`}
                testID={`year-month-${month.year}-${month.month}`}
              >
                <View style={{ gap: theme.space['2'] }}>
                  <Text variant="heading" accessibilityRole="header">
                    {month.monthLabel}
                  </Text>
                  <View style={styles.row}>
                    {month.weekdayLabels.map((label, idx) => (
                      <View
                        key={`${month.month}-wd-${idx}`}
                        style={styles.cellFlex}
                      >
                        <Text variant="label" tone="muted" align="center">
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {rows.map((week, rowIdx) => (
                    <View
                      key={`${month.month}-row-${rowIdx}`}
                      style={styles.row}
                    >
                      {week.map((day, colIdx) => {
                        if (!day) {
                          return (
                            <View
                              key={`${month.month}-blank-${rowIdx}-${colIdx}`}
                              style={[
                                styles.cellFlex,
                                { minHeight: theme.mobile.touchTarget },
                              ]}
                            />
                          );
                        }
                        const visibleDots = day.eventTones.slice(0, 2);
                        return (
                          <Pressable
                            key={day.dateKey}
                            testID={`year-day-${day.dateKey}`}
                            accessibilityRole="button"
                            accessibilityLabel={
                              visibleDots.length > 0
                                ? `${day.fullDateLabel}, ${m.calendarHasEvents}`
                                : day.fullDateLabel
                            }
                            accessibilityState={{
                              selected: Boolean(day.isSelected),
                            }}
                            onPress={() => onSelectDay(day.dateKey)}
                            style={[
                              styles.dayCell,
                              {
                                minHeight: theme.mobile.touchTarget,
                                borderRadius: theme.radius.md,
                                backgroundColor: day.isToday
                                  ? theme.colors.primary
                                  : 'transparent',
                                borderColor:
                                  day.isSelected && !day.isToday
                                    ? theme.colors.primary
                                    : 'transparent',
                              },
                            ]}
                          >
                            <Text
                              variant="ui-sm"
                              tone={day.isToday ? 'onPrimary' : 'default'}
                            >
                              {day.dayNumber}
                            </Text>
                            <View style={styles.dotsRow}>
                              {visibleDots.map((tone, dotIdx) => {
                                const { swatch } = resolveCalendarHue(
                                  theme,
                                  tone,
                                  'blue'
                                );
                                return (
                                  <View
                                    key={`${day.dateKey}-dot-${dotIdx}`}
                                    style={[
                                      styles.dot,
                                      {
                                        backgroundColor: day.isToday
                                          ? theme.colors.primaryForeground
                                          : swatch.fill,
                                      },
                                    ]}
                                  />
                                );
                              })}
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </Card>
            );
          })}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  navBar: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row' },
  cellFlex: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    gap: 2,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 5,
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});
