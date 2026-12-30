import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';

export interface ChatDayDividerProps {
  readonly label: string;
  readonly testID?: string;
}

export const ChatDayDivider = React.memo(function ChatDayDivider({
  label,
  testID,
}: ChatDayDividerProps) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      accessibilityRole="header"
      style={[styles.dayWrap, { paddingVertical: theme.space['3'] }]}
    >
      <View
        style={[
          styles.dayPill,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.full,
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['1'],
          },
        ]}
      >
        <Text variant="small" tone="muted">
          {label}
        </Text>
      </View>
    </View>
  );
});

export interface ChatUnreadDividerProps {
  readonly locale?: Locale;
  readonly testID?: string;
}

export const ChatUnreadDivider = React.memo(function ChatUnreadDivider({
  locale = 'en',
  testID = 'chat-unread-divider',
}: ChatUnreadDividerProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View
      testID={testID}
      accessibilityRole="header"
      style={[
        styles.unreadWrap,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      <View
        style={[styles.line, { backgroundColor: theme.colors.primary }]}
        accessible={false}
      />
      <Text variant="small" tone="primary">
        {m.chatNewMessages}
      </Text>
      <View
        style={[styles.line, { backgroundColor: theme.colors.primary }]}
        accessible={false}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  dayWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPill: {
    borderWidth: 1,
  },
  unreadWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  line: {
    flex: 1,
    height: 1,
    opacity: 0.45,
  },
});
