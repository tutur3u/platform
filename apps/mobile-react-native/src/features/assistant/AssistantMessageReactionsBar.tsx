import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import reactionValues from '../../logic/shared/reaction-values.json';
import {
  Badge,
  Button,
  IconButton,
  ListRow,
  Sheet,
  useSubmitLock,
  useTheme,
  type IconName,
} from '../../ui';
import type {
  AssistantReactionKind,
  AssistantReactionSummary,
} from './chatTypes';

export interface AssistantReactionDefinition {
  readonly kind: AssistantReactionKind;
  /** Exact wire value sent to / received from the server (matching Flutter `AssistantReaction.value`). */
  readonly value: string;
  readonly icon: IconName;
}

const values = reactionValues.assistant;

/** Exact 4 Flutter `AssistantReaction` options (`assistant_message_actions.dart`). */
export const ASSISTANT_REACTIONS: readonly AssistantReactionDefinition[] = [
  { kind: 'like', value: values.like, icon: 'thumbs-up-outline' },
  { kind: 'love', value: values.love, icon: 'heart-outline' },
  { kind: 'celebrate', value: values.celebrate, icon: 'sparkles-outline' },
  { kind: 'insightful', value: values.insightful, icon: 'bulb-outline' },
] as const;

export function parseAssistantReaction(
  wireValue: string
): AssistantReactionDefinition | null {
  return ASSISTANT_REACTIONS.find((item) => item.value === wireValue) ?? null;
}

export function reactionLabel(
  kind: AssistantReactionKind | null,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (kind) {
    case 'like':
      return m.assistantReactionLike;
    case 'love':
      return m.assistantReactionLove;
    case 'celebrate':
      return m.assistantReactionCelebrate;
    case 'insightful':
      return m.assistantReactionInsightful;
    default:
      return m.assistantReactionLabel;
  }
}

export interface AssistantMessageReactionsBarProps {
  /** Required account + workspace key; resets lock epoch on change. */
  scopeKey: string;
  conversationId?: string | null;
  messageId: string;
  reactions: readonly AssistantReactionSummary[];
  actorId?: string | null;
  locale?: Locale;
  canReact?: boolean;
  offline?: boolean;
  /** When true, toggling is paused and Refresh reactions is offered instead (matching Flutter). */
  reactionRefreshRequired?: boolean;
  onToggleReaction?: (
    messageId: string,
    reactionValue: string
  ) => void | Promise<void>;
  onRefreshReactions?: (messageId: string) => void | Promise<void>;
  testID?: string;
}

/**
 * Matches Flutter `AssistantMessageReactions` (`assistant_message_reactions.dart`):
 * renders icons + localized labels + counts (never raw emoji characters in UI),
 * highlights actor-selected reactions, and guards toggles against double taps.
 */
export function AssistantMessageReactionsBar({
  scopeKey,
  conversationId = null,
  messageId,
  reactions,
  actorId = null,
  locale = 'en',
  canReact = false,
  offline = false,
  reactionRefreshRequired = false,
  onToggleReaction,
  onRefreshReactions,
  testID,
}: AssistantMessageReactionsBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const lock = useSubmitLock();
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
  }, [scopeKey, conversationId, messageId]);

  const activeReactions = reactions.filter((item) => item.count > 0);
  if (activeReactions.length === 0 && !reactionRefreshRequired) return null;

  const handleToggle = (wireValue: string) => {
    if (!canReact || offline || reactionRefreshRequired || !onToggleReaction) {
      return;
    }
    const captured = epochRef.current;
    lock.run(async () => {
      if (epochRef.current !== captured) return;
      await onToggleReaction(messageId, wireValue);
    });
  };

  const handleRefresh = () => {
    if (offline || !onRefreshReactions) return;
    const captured = epochRef.current;
    lock.run(async () => {
      if (epochRef.current !== captured) return;
      await onRefreshReactions(messageId);
    });
  };

  return (
    <View
      testID={testID ?? `assistant-reactions-${messageId}`}
      style={[styles.wrap, { gap: theme.space['1.5'] }]}
    >
      {activeReactions.map((summary) => {
        const def = parseAssistantReaction(summary.emoji);
        const selected = actorId !== null && summary.userIds.includes(actorId);
        const labelText = `${reactionLabel(def?.kind ?? null, locale)} ${summary.count}`;
        const chipTestId = `assistant-reaction-${messageId}-${def?.kind ?? 'other'}`;

        if (!canReact || !onToggleReaction || reactionRefreshRequired) {
          return (
            <Badge
              key={summary.emoji}
              testID={chipTestId}
              label={labelText}
              tone={selected ? 'primary' : 'neutral'}
            />
          );
        }

        return (
          <Button
            key={summary.emoji}
            testID={chipTestId}
            label={labelText}
            icon={def?.icon ?? 'happy-outline'}
            size="sm"
            variant={selected ? 'primary' : 'ghost'}
            disabled={offline || lock.isLocked}
            onPress={() => handleToggle(summary.emoji)}
          />
        );
      })}

      {reactionRefreshRequired && onRefreshReactions ? (
        <Button
          testID={`assistant-refresh-reactions-${messageId}`}
          label={m.assistantRefreshReactions}
          icon="refresh-outline"
          size="sm"
          variant="outline"
          loading={lock.isLocked}
          disabled={offline || lock.isLocked}
          onPress={handleRefresh}
        />
      ) : null}
    </View>
  );
}

export interface AssistantMessageActionsSheetProps {
  /** Required account + workspace key; auto-closes and drops actions when changed. */
  scopeKey: string;
  conversationId?: string | null;
  visible: boolean;
  messageId: string | null;
  locale?: Locale;
  isPersisted: boolean;
  offline?: boolean;
  canCopy: boolean;
  canReply: boolean;
  canReact: boolean;
  canRefreshReactions: boolean;
  canReport: boolean;
  selectedReactionValues: readonly string[];
  onClose: () => void;
  onCopy?: () => void;
  onReply?: () => void;
  onReact?: (reactionValue: string) => void | Promise<void>;
  onRefreshReactions?: () => void | Promise<void>;
  onReport?: () => void;
}

/**
 * Matches Flutter `AssistantMessageActions` (`assistant_message_actions.dart`):
 * - Draft/unpersisted messages omit reaction and reply controls.
 * - Unconfirmed reactions offer Refresh reactions instead of toggling again.
 * - Changing `scopeKey` or `conversationId` closes the sheet and cancels late actions.
 */
export function AssistantMessageActionsSheet({
  scopeKey,
  conversationId = null,
  visible,
  messageId,
  locale = 'en',
  isPersisted,
  offline = false,
  canCopy,
  canReply,
  canReact,
  canRefreshReactions,
  canReport,
  selectedReactionValues,
  onClose,
  onCopy,
  onReply,
  onReact,
  onRefreshReactions,
  onReport,
}: AssistantMessageActionsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const actionLock = useSubmitLock();
  const epochRef = useRef(0);
  const prevScopeRef = useRef(`${scopeKey}::${conversationId ?? ''}`);

  useEffect(() => {
    const nextKey = `${scopeKey}::${conversationId ?? ''}`;
    if (prevScopeRef.current !== nextKey) {
      prevScopeRef.current = nextKey;
      epochRef.current += 1;
      if (visible) onClose();
    }
  }, [scopeKey, conversationId, visible, onClose]);

  const showReactions =
    isPersisted && canReact && !canRefreshReactions && Boolean(onReact);
  const showReply = isPersisted && canReply && Boolean(onReply);
  const showRefresh =
    isPersisted && canRefreshReactions && Boolean(onRefreshReactions);
  const showReport = canReport && Boolean(onReport);

  const runAction = (fn: () => void | Promise<void>) => {
    const captured = epochRef.current;
    actionLock.run(async () => {
      if (epochRef.current !== captured) return;
      onClose();
      await fn();
    });
  };

  return (
    <Sheet
      visible={visible && messageId !== null}
      onClose={onClose}
      title={m.assistantMessageActionsTitle}
      closeLabel={m.commonClose}
      dismissDisabled={actionLock.isLocked}
      testID="assistant-message-actions-sheet"
    >
      <View style={{ gap: theme.space['2'] }}>
        {showReactions ? (
          <View
            testID="assistant-actions-reactions-row"
            style={[styles.reactionRow, { gap: theme.space['2'] }]}
          >
            {ASSISTANT_REACTIONS.map((reaction) => {
              const selected = selectedReactionValues.includes(reaction.value);
              return (
                <IconButton
                  key={reaction.kind}
                  testID={`assistant-react-${reaction.kind}`}
                  icon={reaction.icon}
                  accessibilityLabel={reactionLabel(reaction.kind, locale)}
                  variant={selected ? 'primary' : 'surface'}
                  selected={selected}
                  disabled={offline || actionLock.isLocked}
                  onPress={() => {
                    if (onReact) runAction(() => onReact(reaction.value));
                  }}
                />
              );
            })}
          </View>
        ) : null}

        {canCopy && onCopy ? (
          <ListRow
            testID="assistant-action-copy"
            title={m.assistantCopyMessageAction}
            leadingIcon="copy-outline"
            disabled={actionLock.isLocked}
            divider={showReport || showRefresh || showReply}
            onPress={() => runAction(onCopy)}
          />
        ) : null}

        {showReport && onReport ? (
          <ListRow
            testID="assistant-action-report"
            title={m.miraReportAction}
            leadingIcon="flag-outline"
            disabled={offline || actionLock.isLocked}
            divider={showRefresh || showReply}
            onPress={() => runAction(onReport)}
          />
        ) : null}

        {showRefresh && onRefreshReactions ? (
          <ListRow
            testID="assistant-action-refresh-reactions"
            title={m.assistantRefreshReactions}
            leadingIcon="refresh-outline"
            disabled={offline || actionLock.isLocked}
            divider={showReply}
            onPress={() => runAction(onRefreshReactions)}
          />
        ) : null}

        {showReply && onReply ? (
          <ListRow
            testID="assistant-action-reply"
            title={m.assistantReplyMessageAction}
            leadingIcon="arrow-undo-outline"
            disabled={actionLock.isLocked}
            onPress={() => runAction(onReply)}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  reactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
  },
});
