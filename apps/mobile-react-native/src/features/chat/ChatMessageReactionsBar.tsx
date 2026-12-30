import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { IconButton, Text, useTheme } from '../../ui';
import type { ChatReactionSummary } from './messageTypes';

export interface ChatMessageReactionsBarProps {
  reactions: readonly ChatReactionSummary[];
  currentUserId?: string | null;
  canReact: boolean;
  onToggleReaction?: (emoji: string) => void;
  onOpenReactionPicker?: () => void;
  locale?: Locale;
  testIDPrefix?: string;
}

export const ChatMessageReactionsBar = React.memo(
  function ChatMessageReactionsBar({
    reactions,
    currentUserId,
    canReact,
    onToggleReaction,
    onOpenReactionPicker,
    locale = 'en',
    testIDPrefix = 'chat-reaction',
  }: ChatMessageReactionsBarProps) {
    const theme = useTheme();
    const m = getMessages(locale);

    if (reactions.length === 0) {
      return null;
    }

    const interactive = canReact && Boolean(onToggleReaction);

    return (
      <View
        style={[styles.container, { gap: theme.space['1.5'] }]}
        testID={`${testIDPrefix}-bar`}
      >
        {reactions.map((reaction) => {
          const mine =
            Boolean(currentUserId) &&
            reaction.userIds.includes(currentUserId as string);
          const accessibilityLabel = formatMessage(
            m.chatReactionSummary,
            { emoji: reaction.emoji, count: reaction.count },
            locale
          );

          return (
            <Pressable
              key={reaction.emoji}
              testID={`${testIDPrefix}-${reaction.emoji}`}
              disabled={!interactive}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              accessibilityState={{
                disabled: !interactive,
                selected: mine,
              }}
              onPress={
                interactive
                  ? () => onToggleReaction?.(reaction.emoji)
                  : undefined
              }
              style={({ pressed }) => [
                styles.pill,
                {
                  minHeight: theme.mobile.touchTarget,
                  minWidth: theme.mobile.touchTarget,
                  borderRadius: theme.radius.full,
                  paddingHorizontal: theme.space['3'],
                  paddingVertical: theme.space['1.5'],
                  gap: theme.space['1.5'],
                  backgroundColor: mine
                    ? theme.colors.accent
                    : theme.colors.surface,
                  borderColor: mine
                    ? theme.colors.primary
                    : theme.colors.border,
                  opacity: !interactive ? 0.72 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text variant="body-sm" accessible={false}>
                {reaction.emoji}
              </Text>
              <Text
                variant="numeric"
                tone={mine ? 'primary' : 'muted'}
                accessible={false}
              >
                {reaction.count}
              </Text>
            </Pressable>
          );
        })}

        {canReact && onOpenReactionPicker ? (
          <IconButton
            icon="happy-outline"
            variant="surface"
            size={18}
            accessibilityLabel={m.chatAddReaction}
            onPress={onOpenReactionPicker}
            testID={`${testIDPrefix}-add`}
          />
        ) : null}
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
