import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { RequestFailure } from '../../../data/workspace-requests';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { Button, type IconName, Sheet, Text, useTheme } from '../../../ui';

export interface SyncState {
  readonly failure: RequestFailure | null;
  readonly syncedAt: Date | null;
  /** Entries that are on this phone only. */
  readonly waiting: number;
  /** Some habit's earlier days could not be read. */
  readonly daysMissing: boolean;
}

/** Whose habits these are and how up to date they are. A tap says more. */
export function SyncLine({
  state,
  workspace,
  timeZone,
  locale,
  onSync,
}: {
  readonly state: SyncState;
  readonly workspace: string;
  readonly timeZone: string;
  readonly locale: Locale;
  readonly onSync: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);
  const { icon, text, isProblem } = syncText(state, timeZone, locale);
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        testID="habits-sync"
        accessibilityRole="button"
        accessibilityLabel={`${workspace}. ${text}`}
        accessibilityHint={m.habitDaySyncTitle}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.line,
          {
            minHeight: theme.mobile.touchTarget,
            gap: theme.space['2'],
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={16}
          color={
            isProblem ? theme.hues.orange.ink : theme.colors.mutedForeground
          }
          accessible={false}
        />
        <Text
          variant="small"
          tone={isProblem ? 'orange' : 'muted'}
          style={styles.text}
        >
          {workspace} · {text}
        </Text>
      </Pressable>
      <Sheet
        visible={open}
        onClose={close}
        title={m.habitDaySyncTitle}
        closeLabel={m.commonClose}
        testID="habits-sync-sheet"
        footer={
          <Button
            testID="habits-sync-now"
            label={m.habitDaySyncNow}
            icon="sync"
            fullWidth
            onPress={() => {
              close();
              onSync();
            }}
          />
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="ui">{text}</Text>
          <Text variant="body-sm">
            {formatMessage(m.habitDaySyncWhere, { workspace })}
          </Text>
          <Text variant="body-sm" tone="muted">
            {m.habitDaySyncMac}
          </Text>
        </View>
      </Sheet>
    </>
  );
}

export function syncText(
  { failure, syncedAt, waiting, daysMissing }: SyncState,
  timeZone: string,
  locale: Locale
): {
  readonly icon: IconName;
  readonly text: string;
  readonly isProblem: boolean;
} {
  const m = getMessages(locale);
  const time =
    syncedAt &&
    new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone }).format(
      syncedAt
    );
  const last = time ? formatMessage(m.habitDaySyncLast, { time }) : null;
  const unsent =
    waiting > 0
      ? formatMessage(m.habitDaySyncWaiting, { count: waiting }, locale)
      : null;
  const line = (...parts: readonly (string | null)[]) =>
    parts.filter(Boolean).join(' · ');
  if (failure) {
    const isOffline = failure === 'offline';
    return {
      icon: isOffline ? 'cloud-offline-outline' : 'alert-circle-outline',
      text: line(
        isOffline ? m.habitDaySyncOffline : m.habitDaySyncFailed,
        unsent,
        last
      ),
      isProblem: true,
    };
  }
  if (unsent) {
    return { icon: 'cloud-upload-outline', text: unsent, isProblem: true };
  }
  if (!time) {
    return {
      icon: 'sync-outline',
      text: m.habitDaySyncChecking,
      isProblem: false,
    };
  }
  if (daysMissing) {
    return {
      icon: 'alert-circle-outline',
      text: m.habitDaySyncDaysMissing,
      isProblem: true,
    };
  }
  return {
    icon: 'cloud-done-outline',
    text: formatMessage(m.habitDaySyncDone, { time }),
    isProblem: false,
  };
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1 },
});
