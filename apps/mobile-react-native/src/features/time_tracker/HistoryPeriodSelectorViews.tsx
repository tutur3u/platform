import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import type { FirstDayOfWeek } from '../../logic/shared/firstDayOfWeek';
import {
  compareCalendarDates,
  formatDateKey,
  type CalendarDate,
} from '../../logic/shared/zonedTime';
import { IconButton, Text, useTheme } from '../../ui';
import {
  formatPeriodMonthDay,
  formatPeriodMonthShort,
  formatPeriodMonthYear,
  formatPeriodWeekRange,
  getMonthCalendarRows,
  getOrderedWeekdayLabels,
  getWeekStartDate,
  getWeekStartsForMonth,
  HISTORY_PERIOD_FIRST_DATE,
  HISTORY_PERIOD_MAX_YEAR,
  HISTORY_PERIOD_MIN_YEAR,
  HISTORY_PERIOD_YEAR_PAGE_SIZE,
} from './historyPeriodSelector';

export interface PeriodStepperProps {
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly previousEnabled: boolean;
  readonly nextEnabled: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly onLabelPress?: () => void;
  readonly labelHint?: string;
  readonly testIDPrefix: string;
}

export function PeriodStepper({
  label,
  previousLabel,
  nextLabel,
  previousEnabled,
  nextEnabled,
  onPrevious,
  onNext,
  onLabelPress,
  labelHint,
  testIDPrefix,
}: PeriodStepperProps) {
  const theme = useTheme();
  return (
    <View style={[styles.stepperRow, { gap: theme.space['2'] }]}>
      <IconButton
        testID={`${testIDPrefix}-prev`}
        icon="chevron-back"
        accessibilityLabel={previousLabel}
        disabled={!previousEnabled}
        onPress={onPrevious}
      />
      {onLabelPress ? (
        <Pressable
          testID={`${testIDPrefix}-label`}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={labelHint}
          onPress={onLabelPress}
          style={({ pressed }) => [
            styles.stepperLabelButton,
            {
              minHeight: theme.mobile.touchTarget,
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.hover : 'transparent',
            },
          ]}
        >
          <Text variant="ui-sm" numberOfLines={1}>
            {label}
          </Text>
          <Ionicons
            name="chevron-down"
            size={16}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>
      ) : (
        <View
          testID={`${testIDPrefix}-label`}
          style={[
            styles.stepperLabelButton,
            { minHeight: theme.mobile.touchTarget },
          ]}
        >
          <Text variant="ui-sm" numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
      <IconButton
        testID={`${testIDPrefix}-next`}
        icon="chevron-forward"
        accessibilityLabel={nextLabel}
        disabled={!nextEnabled}
        onPress={onNext}
      />
    </View>
  );
}

export function YearPeriodGrid({
  selectedYear,
  yearPageStart,
  maxYear,
  locale,
  onPreviousPage,
  onNextPage,
  onSelectYear,
}: {
  readonly selectedYear: number;
  readonly yearPageStart: number;
  readonly maxYear: number;
  readonly locale: Locale;
  readonly onPreviousPage: () => void;
  readonly onNextPage: () => void;
  readonly onSelectYear: (year: number) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const pageEnd = Math.min(
    HISTORY_PERIOD_MAX_YEAR,
    yearPageStart + HISTORY_PERIOD_YEAR_PAGE_SIZE - 1
  );
  const years = Array.from(
    { length: HISTORY_PERIOD_YEAR_PAGE_SIZE },
    (_, idx) => yearPageStart + idx
  );

  return (
    <View testID="history-period-year-picker" style={{ gap: theme.space['3'] }}>
      <PeriodStepper
        testIDPrefix="history-period-year-stepper"
        label={`${yearPageStart} – ${pageEnd}`}
        previousLabel={m.commonPrevious}
        nextLabel={m.commonNext}
        previousEnabled={yearPageStart > HISTORY_PERIOD_MIN_YEAR}
        nextEnabled={pageEnd < maxYear}
        onPrevious={onPreviousPage}
        onNext={onNextPage}
      />

      <View style={[styles.gridWrap, { gap: theme.space['2'] }]}>
        {years.map((year) => {
          const isSelected = year === selectedYear;
          const disabled = year < HISTORY_PERIOD_MIN_YEAR || year > maxYear;
          return (
            <Pressable
              key={year}
              testID={`history-period-year-${year}`}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={String(year)}
              accessibilityState={{ selected: isSelected, disabled }}
              onPress={() => onSelectYear(year)}
              style={[
                styles.gridCell,
                {
                  minHeight: theme.mobile.touchTarget,
                  borderRadius: theme.radius.md,
                  backgroundColor: isSelected
                    ? theme.colors.primary
                    : theme.colors.surfaceSunken,
                  opacity: disabled ? 0.35 : 1,
                },
              ]}
            >
              <Text variant="ui-sm" tone={isSelected ? 'onPrimary' : 'default'}>
                {String(year)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function DayPeriodCalendar({
  selectedYear,
  selectedMonth,
  selectedDate,
  today,
  dayLastDate,
  firstDayOfWeek,
  locale,
  canGoPrevMonth,
  canGoNextMonth,
  onPreviousMonth,
  onNextMonth,
  onToggleYearPicker,
  onSelectDateKey,
}: {
  readonly selectedYear: number;
  readonly selectedMonth: number;
  readonly selectedDate: CalendarDate;
  readonly today: CalendarDate;
  readonly dayLastDate: CalendarDate;
  readonly firstDayOfWeek: FirstDayOfWeek;
  readonly locale: Locale;
  readonly canGoPrevMonth: boolean;
  readonly canGoNextMonth: boolean;
  readonly onPreviousMonth: () => void;
  readonly onNextMonth: () => void;
  readonly onToggleYearPicker: () => void;
  readonly onSelectDateKey: (dateKey: string) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const weekdayLabels = getOrderedWeekdayLabels(firstDayOfWeek, locale);
  const calendarRows = getMonthCalendarRows(
    selectedYear,
    selectedMonth,
    firstDayOfWeek
  );

  return (
    <View testID="history-period-day-picker" style={{ gap: theme.space['3'] }}>
      <PeriodStepper
        testIDPrefix="history-period-day-stepper"
        label={formatPeriodMonthYear(selectedYear, selectedMonth, locale)}
        previousLabel={m.commonPrevious}
        nextLabel={m.commonNext}
        previousEnabled={canGoPrevMonth}
        nextEnabled={canGoNextMonth}
        onPrevious={onPreviousMonth}
        onNext={onNextMonth}
        onLabelPress={onToggleYearPicker}
        labelHint={m.timerHistoryPickerYearTitle}
      />

      <View style={styles.weekRow} testID="history-period-day-weekdays">
        {weekdayLabels.map((label, idx) => (
          <Text
            key={`${label}-${idx}`}
            variant="small"
            tone="muted"
            align="center"
            style={styles.flex}
          >
            {label}
          </Text>
        ))}
      </View>

      <View style={{ gap: theme.space['1'] }}>
        {calendarRows.map((row, rowIdx) => (
          <View key={rowIdx} style={styles.weekRow}>
            {row.map((cell, colIdx) => {
              if (!cell) {
                return (
                  <View key={`blank-${rowIdx}-${colIdx}`} style={styles.flex} />
                );
              }
              const key = formatDateKey(cell);
              const disabled =
                compareCalendarDates(cell, HISTORY_PERIOD_FIRST_DATE) < 0 ||
                compareCalendarDates(cell, dayLastDate) > 0;
              const isSelected = compareCalendarDates(cell, selectedDate) === 0;
              const isToday = compareCalendarDates(cell, today) === 0;

              return (
                <Pressable
                  key={key}
                  testID={`history-period-day-${key}`}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatPeriodMonthDay(cell, locale)}, ${cell.year}`}
                  accessibilityState={{ selected: isSelected, disabled }}
                  onPress={() => onSelectDateKey(key)}
                  style={[
                    styles.dayCell,
                    {
                      minHeight: theme.mobile.touchTarget,
                      borderRadius: theme.radius.md,
                      backgroundColor: isSelected
                        ? theme.colors.primary
                        : isToday
                          ? theme.colors.accent
                          : 'transparent',
                      borderWidth: isToday && !isSelected ? 1 : 0,
                      borderColor: theme.colors.primary,
                      opacity: disabled ? 0.35 : 1,
                    },
                  ]}
                >
                  <Text
                    variant="ui-sm"
                    tone={
                      isSelected ? 'onPrimary' : isToday ? 'primary' : 'default'
                    }
                  >
                    {String(cell.day)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

export function WeekPeriodList({
  selectedYear,
  selectedMonth,
  anchorDate,
  today,
  firstDayOfWeek,
  locale,
  canGoPrevMonth,
  canGoNextMonth,
  onPreviousMonth,
  onNextMonth,
  onToggleYearPicker,
  onSelectDateKey,
}: {
  readonly selectedYear: number;
  readonly selectedMonth: number;
  readonly anchorDate: CalendarDate;
  readonly today: CalendarDate;
  readonly firstDayOfWeek: FirstDayOfWeek;
  readonly locale: Locale;
  readonly canGoPrevMonth: boolean;
  readonly canGoNextMonth: boolean;
  readonly onPreviousMonth: () => void;
  readonly onNextMonth: () => void;
  readonly onToggleYearPicker: () => void;
  readonly onSelectDateKey: (dateKey: string) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const weeks = getWeekStartsForMonth(
    selectedYear,
    selectedMonth,
    firstDayOfWeek
  );
  const selectedWeekStart = getWeekStartDate(anchorDate, firstDayOfWeek);
  const currentWeekStart = getWeekStartDate(today, firstDayOfWeek);

  return (
    <View testID="history-period-week-picker" style={{ gap: theme.space['3'] }}>
      <PeriodStepper
        testIDPrefix="history-period-week-stepper"
        label={formatPeriodMonthYear(selectedYear, selectedMonth, locale)}
        previousLabel={m.commonPrevious}
        nextLabel={m.commonNext}
        previousEnabled={canGoPrevMonth}
        nextEnabled={canGoNextMonth}
        onPrevious={onPreviousMonth}
        onNext={onNextMonth}
        onLabelPress={onToggleYearPicker}
        labelHint={m.timerHistoryPickerYearTitle}
      />

      <View style={{ gap: theme.space['2'] }}>
        {weeks.map((week) => {
          const isSelected =
            compareCalendarDates(week.start, selectedWeekStart) === 0;
          const isCurrent =
            compareCalendarDates(week.start, currentWeekStart) === 0;
          const rangeLabel = formatPeriodWeekRange(
            week.start,
            week.end,
            locale
          );

          return (
            <Pressable
              key={week.dateKey}
              testID={`history-period-week-${week.dateKey}`}
              accessibilityRole="button"
              accessibilityLabel={
                isCurrent
                  ? `${rangeLabel}, ${m.timerHistoryPickerCurrent}`
                  : rangeLabel
              }
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelectDateKey(week.dateKey)}
              style={[
                styles.weekOptionRow,
                {
                  minHeight: theme.mobile.touchTarget,
                  borderRadius: theme.radius.lg,
                  paddingHorizontal: theme.space['4'],
                  paddingVertical: theme.space['3'],
                  backgroundColor: isSelected
                    ? theme.colors.primary
                    : theme.colors.surfaceSunken,
                },
              ]}
            >
              <View style={styles.flex}>
                <Text
                  variant="ui-sm"
                  tone={isSelected ? 'onPrimary' : 'default'}
                  numberOfLines={1}
                >
                  {rangeLabel}
                </Text>
                {isCurrent ? (
                  <Text
                    testID={`history-period-week-current-${week.dateKey}`}
                    variant="small"
                    tone={isSelected ? 'onPrimary' : 'muted'}
                  >
                    {m.timerHistoryPickerCurrent}
                  </Text>
                ) : null}
              </View>
              {isSelected ? (
                <Ionicons
                  name="checkmark-circle"
                  size={20}
                  color={theme.colors.primaryForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function MonthPeriodGrid({
  selectedYear,
  anchorDate,
  locale,
  onPreviousYear,
  onNextYear,
  onToggleYearPicker,
  onSelectDateKey,
}: {
  readonly selectedYear: number;
  readonly anchorDate: CalendarDate;
  readonly locale: Locale;
  readonly onPreviousYear: () => void;
  readonly onNextYear: () => void;
  readonly onToggleYearPicker: () => void;
  readonly onSelectDateKey: (dateKey: string) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const months = Array.from({ length: 12 }, (_, idx) => idx + 1);

  return (
    <View
      testID="history-period-month-picker"
      style={{ gap: theme.space['3'] }}
    >
      <PeriodStepper
        testIDPrefix="history-period-month-stepper"
        label={String(selectedYear)}
        previousLabel={m.commonPrevious}
        nextLabel={m.commonNext}
        previousEnabled={selectedYear > HISTORY_PERIOD_MIN_YEAR}
        nextEnabled={selectedYear < HISTORY_PERIOD_MAX_YEAR}
        onPrevious={onPreviousYear}
        onNext={onNextYear}
        onLabelPress={onToggleYearPicker}
        labelHint={m.timerHistoryPickerYearTitle}
      />

      <View style={[styles.gridWrap, { gap: theme.space['2'] }]}>
        {months.map((month) => {
          const monthKey = formatDateKey({
            year: selectedYear,
            month,
            day: 1,
          });
          const isSelected =
            selectedYear === anchorDate.year && month === anchorDate.month;
          const label = formatPeriodMonthShort(month, locale);

          return (
            <Pressable
              key={monthKey}
              testID={`history-period-month-${selectedYear}-${String(month).padStart(2, '0')}`}
              accessibilityRole="button"
              accessibilityLabel={`${label} ${selectedYear}`}
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelectDateKey(monthKey)}
              style={[
                styles.gridCell,
                {
                  minHeight: theme.mobile.touchTarget,
                  borderRadius: theme.radius.md,
                  backgroundColor: isSelected
                    ? theme.colors.primary
                    : theme.colors.surfaceSunken,
                },
              ]}
            >
              <Text variant="ui-sm" tone={isSelected ? 'onPrimary' : 'default'}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stepperLabelButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  weekRow: {
    flexDirection: 'row',
    gap: 4,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridCell: {
    width: '31%',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
});
