import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  CalendarDay,
  WorkingLocationKind,
} from '../../logic/calendar/types';
import { calendarDayDiff } from '../../logic/shared/zonedTime';
import { Card, Text, useTheme, type IconName } from '../../ui';
import { resolveCalendarHue } from './timelineAxis';
import type {
  CalendarAllDayProgress,
  CalendarLongEventItem,
} from './partsTypes';

export function computeAllDayProgress(
  startDay: CalendarDay,
  endDayExclusive: CalendarDay,
  displayDay: CalendarDay
): CalendarAllDayProgress {
  const totalDays = Math.max(1, calendarDayDiff(endDayExclusive, startDay));
  if (totalDays <= 1) {
    return { currentDay: 1, totalDays: 1 };
  }
  const rawCurrent = calendarDayDiff(displayDay, startDay) + 1;
  const currentDay = Math.min(totalDays, Math.max(1, rawCurrent));
  return { currentDay, totalDays };
}

function leadingIconFor(
  kind: WorkingLocationKind | null | undefined
): IconName {
  switch (kind) {
    case 'home':
      return 'home-outline';
    case 'office':
      return 'business-outline';
    case 'school':
      return 'school-outline';
    case 'custom':
      return 'location-outline';
    default:
      return 'sunny-outline';
  }
}

export interface CalendarLongEventCardProps {
  event: CalendarLongEventItem;
  locale?: Locale;
  onPress: () => void;
  testID?: string;
}

export function CalendarLongEventCard({
  event,
  locale = 'en',
  onPress,
  testID,
}: CalendarLongEventCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { swatch: hue } = resolveCalendarHue(theme, event.tone, 'blue');

  const progress = event.allDayProgress ?? null;
  const isMultiDay = progress !== null && progress.totalDays > 1;
  const ratio = isMultiDay
    ? Math.min(1, Math.max(0, progress.currentDay / progress.totalDays))
    : 0;

  const progressLabel = isMultiDay
    ? formatMessage(
        m.calendarAllDayProgress,
        { current: progress.currentDay, total: progress.totalDays },
        locale
      )
    : null;
  const subtitle = progressLabel
    ? `${m.calendarAllDay} · ${progressLabel}`
    : m.calendarAllDay;

  return (
    <Card
      testID={testID ?? `calendar-long-event-${event.id}`}
      padded={false}
      onPress={onPress}
      accessibilityLabel={[event.title, subtitle, event.location]
        .filter(Boolean)
        .join(', ')}
      style={[
        styles.card,
        {
          backgroundColor: hue.calm,
          borderColor: hue.fill,
        },
      ]}
    >
      <View
        style={[
          styles.contentRow,
          {
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'] + theme.space['0.5'],
            gap: theme.space['2'] + theme.space['0.5'],
          },
        ]}
      >
        <Ionicons
          name={leadingIconFor(event.workingLocationKind)}
          size={18}
          color={hue.ink}
          accessible={false}
        />
        <View style={styles.textBlock}>
          <Text
            variant="ui-sm"
            strikeThrough={Boolean(event.isPast)}
            numberOfLines={1}
            style={{ color: hue.ink }}
          >
            {event.title}
          </Text>
          <Text variant="small" style={{ color: hue.ink }} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        {event.isPast ? (
          <Ionicons
            testID={`calendar-long-event-past-check-${event.id}`}
            name="checkmark-circle-outline"
            size={18}
            color={hue.ink}
            accessible={false}
          />
        ) : null}
      </View>

      {isMultiDay ? (
        <View
          testID={`calendar-long-event-progress-${event.id}`}
          accessibilityRole="progressbar"
          accessibilityLabel={progressLabel ?? m.calendarAllDay}
          accessibilityValue={{
            min: 0,
            max: progress.totalDays,
            now: progress.currentDay,
          }}
          style={[styles.progressTrack, { backgroundColor: hue.fill }]}
        >
          <View
            testID={`calendar-long-event-progress-fill-${event.id}`}
            style={[
              styles.progressFill,
              {
                width: `${Math.round(ratio * 100)}%`,
                backgroundColor: hue.ink,
              },
            ]}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  progressTrack: {
    height: 3,
    width: '100%',
  },
  progressFill: {
    height: '100%',
  },
});
