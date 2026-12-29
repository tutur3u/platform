import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Button, Dialog, useTheme } from '../../ui';
import { formatPersonName } from './peopleSafety';
import type { ChatUserProfile } from './peopleTypes';

export interface ChatDetailsActionsFooterProps {
  locale: Locale;
  peer: ChatUserProfile | null;
  peerBlocked: boolean;
  offline: boolean;
  unblocking: boolean;
  canLeave: boolean;
  canArchive: boolean;
  hasReportCallback: boolean;
  hasBlockCallback: boolean;
  hasUnblockCallback: boolean;
  hasLeaveCallback: boolean;
  hasDeleteCallback: boolean;
  onReportPeer: () => void;
  onBlockPeer: () => void;
  onUnblockPeer: () => void;
  onRequestLeave: () => void;
  onRequestDelete: () => void;
}

export function ChatDetailsActionsFooter({
  locale,
  peer,
  peerBlocked,
  offline,
  unblocking,
  canLeave,
  canArchive,
  hasReportCallback,
  hasBlockCallback,
  hasUnblockCallback,
  hasLeaveCallback,
  hasDeleteCallback,
  onReportPeer,
  onBlockPeer,
  onUnblockPeer,
  onRequestLeave,
  onRequestDelete,
}: ChatDetailsActionsFooterProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      {peer ? (
        <View style={{ gap: theme.space['2'] }}>
          <Button
            label={formatMessage(m.chatSafetyReportUser, {
              name: formatPersonName(peer, m.chatUnknownSender),
            })}
            variant="secondary"
            fullWidth
            disabled={!hasReportCallback}
            onPress={onReportPeer}
            testID="chat-details-report"
          />
          {peerBlocked ? (
            <Button
              label={m.chatSafetyUnblock}
              variant="secondary"
              fullWidth
              loading={unblocking}
              disabled={offline || unblocking || !hasUnblockCallback}
              onPress={onUnblockPeer}
              testID="chat-details-unblock"
            />
          ) : (
            <Button
              label={formatMessage(m.chatSafetyBlockUser, {
                name: formatPersonName(peer, m.chatUnknownSender),
              })}
              variant="destructive"
              fullWidth
              disabled={!hasBlockCallback}
              onPress={onBlockPeer}
              testID="chat-details-block"
            />
          )}
        </View>
      ) : null}

      {canLeave || canArchive ? (
        <View style={{ gap: theme.space['2'] }}>
          {canLeave ? (
            <Button
              label={m.chatLeaveConversation}
              variant="destructive"
              fullWidth
              disabled={!hasLeaveCallback}
              onPress={onRequestLeave}
              testID="chat-details-leave"
            />
          ) : null}
          {canArchive ? (
            <Button
              label={m.chatDeleteConversation}
              variant="destructive"
              fullWidth
              disabled={!hasDeleteCallback}
              onPress={onRequestDelete}
              testID="chat-details-delete"
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

export interface ChatDetailsDialogsProps {
  locale: Locale;
  visible: boolean;
  displayTitle: string;
  closeConfirmMode: 'leave' | 'delete' | null;
  closeConfirmError: string | null;
  closeConfirmLoading: boolean;
  onCancelCloseConfirm: () => void;
  onConfirmCloseConversation: () => void;
  discardOpen: boolean;
  onCancelDiscard: () => void;
  onConfirmDiscard: () => void;
}

export function ChatDetailsDialogs({
  locale,
  visible,
  displayTitle,
  closeConfirmMode,
  closeConfirmError,
  closeConfirmLoading,
  onCancelCloseConfirm,
  onConfirmCloseConversation,
  discardOpen,
  onCancelDiscard,
  onConfirmDiscard,
}: ChatDetailsDialogsProps) {
  const m = getMessages(locale);

  return (
    <>
      <Dialog
        visible={visible && closeConfirmMode !== null}
        title={
          closeConfirmMode === 'leave'
            ? m.chatLeaveConversation
            : m.chatDeleteConversation
        }
        description={
          closeConfirmMode === 'leave'
            ? formatMessage(m.chatLeaveConversationConfirmNamed, {
                title: displayTitle,
              })
            : formatMessage(m.chatDeleteConversationConfirmNamed, {
                title: displayTitle,
              })
        }
        confirmLabel={
          closeConfirmMode === 'leave'
            ? m.chatLeaveConversation
            : m.commonDelete
        }
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={closeConfirmLoading}
        onCancel={onCancelCloseConfirm}
        onConfirm={onConfirmCloseConversation}
        testID="chat-details-close-dialog"
      >
        {closeConfirmError ? (
          <Banner
            tone="error"
            title={closeConfirmError}
            testID="chat-details-close-error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={visible && discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={onCancelDiscard}
        onConfirm={onConfirmDiscard}
        testID="chat-details-discard-dialog"
      />
    </>
  );
}
