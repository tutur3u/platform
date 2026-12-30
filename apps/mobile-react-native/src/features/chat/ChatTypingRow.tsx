import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import { formatPersonName, toBlockedIdSet } from './peopleSafety';
import type { ChatTypingPerson } from './threadTypes';

export interface ChatTypingRowProps {
  readonly typists: readonly ChatTypingPerson[];
  readonly currentUserId?: string | null;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  readonly locale?: Locale;
  readonly testID?: string;
}

/**
 * Resolves visible typing names excluding the viewer and any blocked users,
 * matching Flutter `ChatState.visibleTypingUserIds` + `_TypingLine`.
 */
export function resolveVisibleTypingNames(
  typists: readonly ChatTypingPerson[],
  options: {
    readonly currentUserId?: string | null;
    readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
    readonly unknownLabel: string;
  }
): string[] {
  const blockedSet = toBlockedIdSet(options.blockedUserIds);
  const seen = new Set<string>();
  const names: string[] = [];

  for (const person of typists) {
    if (!person.userId) continue;
    if (options.currentUserId && person.userId === options.currentUserId) {
      continue;
    }
    if (blockedSet.has(person.userId)) continue;
    if (seen.has(person.userId)) continue;
    seen.add(person.userId);
    names.push(formatPersonName(person, options.unknownLabel));
  }

  return names;
}

export const ChatTypingRow = React.memo(function ChatTypingRow({
  typists,
  currentUserId = null,
  blockedUserIds,
  locale = 'en',
  testID = 'chat-typing-row',
}: ChatTypingRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visibleNames = useMemo(
    () =>
      resolveVisibleTypingNames(typists, {
        currentUserId,
        blockedUserIds,
        unknownLabel: m.chatUnknownSender,
      }),
    [blockedUserIds, currentUserId, m.chatUnknownSender, typists]
  );

  if (visibleNames.length === 0) return null;

  const label =
    visibleNames.length === 1
      ? formatMessage(m.chatTypingOne, { name: visibleNames[0] }, locale)
      : formatMessage(m.chatTypingMany, { count: visibleNames.length }, locale);

  return (
    <View
      testID={testID}
      accessibilityLiveRegion="polite"
      style={[
        styles.container,
        {
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['1'],
        },
      ]}
    >
      <Text variant="small" tone="muted" style={styles.italic}>
        {label}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
  },
  italic: {
    fontStyle: 'italic',
  },
});
