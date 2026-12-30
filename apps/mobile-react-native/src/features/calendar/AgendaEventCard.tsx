import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Card, Text, useTheme, type SorbetHueName } from '../../ui';
import type { CalendarEventItem } from './types';

export interface AgendaEventCardProps {
  event: CalendarEventItem;
  locale: Locale;
  onPress: () => void;
}

export function AgendaEventCard({
  event,
  locale,
  onPress,
}: AgendaEventCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const safeTone: SorbetHueName =
    event.tone && Object.prototype.hasOwnProperty.call(theme.hues, event.tone)
      ? event.tone
      : 'blue';
  const hue = theme.hues[safeTone];

  const timingLabel = event.isAllDay
    ? m.calendarAllDay
    : event.durationLabel
      ? `${event.timeRangeLabel} · ${event.durationLabel}`
      : event.timeRangeLabel;
  const descriptionPreview = event.description?.trim() ?? '';

  return (
    <Card
      testID={`agenda-event-${event.id}`}
      onPress={onPress}
      accessibilityLabel={[event.title, timingLabel, event.location]
        .filter(Boolean)
        .join(', ')}
      style={{
        backgroundColor: hue.calm,
        borderColor: hue.fill,
      }}
    >
      <View style={[styles.eventRow, { gap: theme.space['3'] }]}>
        <View
          style={[
            styles.accentBar,
            { backgroundColor: hue.ink, borderRadius: theme.radius.full },
          ]}
        />
        <View style={[styles.flex, { gap: theme.space['1'] }]}>
          <Text
            variant="ui"
            strikeThrough={Boolean(event.isPast)}
            style={{ color: hue.ink }}
          >
            {event.title}
          </Text>
          <Text variant="numeric" tone="muted">
            {timingLabel}
          </Text>
          {event.location ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {event.location}
            </Text>
          ) : null}
          {descriptionPreview.length > 0 ? (
            <Text
              testID={`agenda-event-description-${event.id}`}
              variant="small"
              tone="muted"
              numberOfLines={2}
            >
              {descriptionPreview}
            </Text>
          ) : null}
        </View>
        {event.isAllDay ? (
          <Badge label={m.calendarAllDay} tone={safeTone} />
        ) : null}
        {event.isPast ? (
          <Ionicons
            testID={`agenda-event-past-check-${event.id}`}
            name="checkmark-circle-outline"
            size={18}
            color={hue.ink}
            accessible={false}
            style={styles.trailingIcon}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  eventRow: { flexDirection: 'row', alignItems: 'stretch' },
  accentBar: { width: 4 },
  trailingIcon: { alignSelf: 'flex-start' },
});
