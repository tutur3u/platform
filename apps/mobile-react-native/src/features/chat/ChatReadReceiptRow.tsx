import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Avatar, Text, useTheme } from '../../ui';
import { formatPersonName, toBlockedIdSet } from './peopleSafety';
import type { ChatUserProfile } from './threadTypes';

export interface ChatReadReceiptRowProps {
  readonly readers: readonly ChatUserProfile[];
  readonly direct: boolean;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  readonly locale?: Locale;
  readonly testID?: string;
}

const MAX_SHOWN_AVATARS = 3;
const AVATAR_SIZE = 18;
const AVATAR_STEP = 11;

/**
 * Matches Flutter `ChatReadReceipt`:
 * shows up to 3 overlapping avatars + "Seen" in direct chats or "Seen by N"
 * elsewhere, excluding any blocked users.
 */
export const ChatReadReceiptRow = React.memo(function ChatReadReceiptRow({
  readers,
  direct,
  blockedUserIds,
  locale = 'en',
  testID = 'chat-read-receipt',
}: ChatReadReceiptRowProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visibleReaders = useMemo(() => {
    const blockedSet = toBlockedIdSet(blockedUserIds);
    if (blockedSet.size === 0) return readers;
    return readers.filter((reader) => !blockedSet.has(reader.id));
  }, [blockedUserIds, readers]);

  if (visibleReaders.length === 0) return null;

  const shown = visibleReaders.slice(0, MAX_SHOWN_AVATARS);
  const names = visibleReaders
    .map((reader) => formatPersonName(reader, m.chatUnknownSender))
    .join(', ');
  const a11yLabel = formatMessage(m.chatSeenByNames, { names }, locale);
  const textLabel = direct
    ? m.chatSeen
    : formatMessage(
        m.chatSeenByCount,
        { count: visibleReaders.length },
        locale
      );

  const stackWidth = AVATAR_SIZE + (shown.length - 1) * AVATAR_STEP;

  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={a11yLabel}
      style={[
        styles.row,
        {
          gap: theme.space['1.5'],
          paddingTop: theme.space['0.5'],
          paddingHorizontal: theme.space['1'],
        },
      ]}
    >
      <View
        style={[styles.avatarStack, { width: stackWidth, height: AVATAR_SIZE }]}
        importantForAccessibility="no-hide-descendants"
      >
        {shown.map((reader, index) => (
          <View
            key={reader.id}
            style={[
              styles.avatarSlot,
              {
                left: index * AVATAR_STEP,
                borderColor: theme.colors.background,
                borderRadius: AVATAR_SIZE / 2,
              },
            ]}
          >
            <Avatar
              name={formatPersonName(reader, m.chatUnknownSender)}
              uri={reader.avatarUrl}
              size={AVATAR_SIZE - 2}
              tone="blue"
            />
          </View>
        ))}
      </View>
      <Text variant="small" tone="muted" importantForAccessibility="no">
        {textLabel}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
  },
  avatarStack: {
    position: 'relative',
  },
  avatarSlot: {
    position: 'absolute',
    top: 0,
    borderWidth: 1,
    overflow: 'hidden',
  },
});
