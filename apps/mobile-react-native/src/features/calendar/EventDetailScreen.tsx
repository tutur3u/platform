import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { SyncNote } from './SyncNote';
import type { CalendarEventItem } from './types';

export interface EventDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  event: CalendarEventItem | null;
  readOnly?: boolean;
  /** When the events of connected calendars were copied, in words. */
  syncNote?: string | null;
  onEdit?: () => void;
  onDelete?: () => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onOpenLocation?: (location: string) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function EventDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  event,
  readOnly = false,
  syncNote,
  onEdit,
  onDelete,
  onDeleteError,
  onOpenLocation,
  onBack,
  onRetry,
  errorDescription,
}: EventDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteLock = useSubmitLock({ onError: onDeleteError });

  const resolvedStatus: ScreenStatus =
    status === 'ready' && !event ? 'empty' : status;

  const hue = theme.hues[event?.tone ?? 'blue'];

  return (
    <Screen
      title={event?.title || m.calendarTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !readOnly && event && onEdit ? (
          <IconButton
            testID="event-detail-edit"
            icon="create-outline"
            accessibilityLabel={m.calendarEditEvent}
            onPress={onEdit}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={resolvedStatus}
        offline={offline}
        hasSavedContent={event !== null}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.eventDetailEmptyTitle,
          emptyDescription: m.eventDetailEmptyDescription,
          errorTitle: m.calendarLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {event ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            <View style={[styles.hero, { gap: theme.space['3'] }]}>
              <View
                style={[
                  styles.colorBar,
                  { backgroundColor: hue.ink, borderRadius: theme.radius.full },
                ]}
              />
              <View style={[styles.flex, { gap: theme.space['1.5'] }]}>
                <Text variant="title">{event.title}</Text>
                <Text variant="body-sm" tone="muted">
                  {event.dateLabel}
                </Text>
                <Text variant="numeric" tone="muted">
                  {event.isAllDay ? m.calendarAllDay : event.timeRangeLabel}
                </Text>
                {event.sourceLabel ? (
                  <>
                    <Text
                      testID="event-detail-source"
                      variant="body-sm"
                      tone="muted"
                    >
                      {event.sourceLabel}
                    </Text>
                    <SyncNote text={syncNote} />
                  </>
                ) : null}
                {event.recurrenceSummary ? (
                  <View
                    style={[styles.inlineMeta, { gap: theme.space['1.5'] }]}
                  >
                    <Ionicons
                      name="repeat-outline"
                      size={15}
                      color={theme.colors.mutedForeground}
                      accessible={false}
                    />
                    <Text variant="body-sm" tone="muted">
                      {event.recurrenceSummary}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {event.notice ? <Banner tone="info" title={event.notice} /> : null}

            {event.location ? (
              <Section title={m.calendarEventLocation}>
                <ListRow
                  testID="event-detail-location"
                  title={event.location}
                  leadingIcon="location-outline"
                  leadingTone={event.tone ?? 'blue'}
                  showChevron={Boolean(onOpenLocation)}
                  accessibilityLabel={`${m.calendarEventOpenLocation}: ${event.location}`}
                  onPress={
                    onOpenLocation
                      ? () => {
                          if (event.location) onOpenLocation(event.location);
                        }
                      : undefined
                  }
                />
              </Section>
            ) : null}

            {event.description ? (
              <Section title={m.calendarEventDescription} grouped={false}>
                <Card>
                  <Text variant="body">{event.description}</Text>
                </Card>
              </Section>
            ) : null}

            {event.guests && event.guests.length > 0 ? (
              <Section title={m.calendarGuests}>
                {event.guests.map((guest, idx, arr) => (
                  <ListRow
                    key={guest.id}
                    title={guest.name}
                    subtitle={guest.email}
                    value={guest.statusLabel}
                    leading={
                      <Avatar
                        name={guest.name}
                        uri={guest.avatarUrl}
                        size={32}
                      />
                    }
                    divider={idx < arr.length - 1}
                  />
                ))}
              </Section>
            ) : null}

            {!readOnly && onDelete ? (
              <Button
                testID="event-detail-delete"
                label={m.calendarDeleteEvent}
                variant="destructive"
                icon="trash-outline"
                disabled={deleteLock.isLocked}
                loading={deleteLock.isLocked}
                onPress={() => {
                  if (event.recurrenceSummary) {
                    deleteLock.run(() => onDelete());
                  } else {
                    setConfirmDelete(true);
                  }
                }}
                fullWidth
              />
            ) : null}
          </ScrollView>
        ) : null}

        <Dialog
          testID="event-delete-dialog"
          visible={confirmDelete}
          title={m.calendarDeleteEvent}
          description={m.calendarDeleteConfirm}
          confirmLabel={m.calendarEventDelete}
          cancelLabel={m.calendarEventCancel}
          destructive
          confirmLoading={deleteLock.isLocked}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            if (!onDelete) return;
            deleteLock.run(async () => {
              await onDelete();
              setConfirmDelete(false);
            });
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  colorBar: {
    width: 6,
  },
  inlineMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
