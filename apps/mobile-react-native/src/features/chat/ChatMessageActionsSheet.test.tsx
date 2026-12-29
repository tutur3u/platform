import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatMessageActionsSheet } from './ChatMessageActionsSheet';
import { ChatReplyQuote } from './ChatReplyQuote';
import type { ChatMessagePermissions, ChatRichMessage } from './messageTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ALL_PERMISSIONS: ChatMessagePermissions = {
  canSend: true,
  canReact: true,
  canReply: true,
  canCopy: true,
  canDeleteOwn: true,
  canDeleteOthers: true,
  canAttachFiles: true,
  canAttachMedia: true,
  canOpenAttachments: true,
  canReportMessage: true,
  canReportSender: true,
  canBlockSender: true,
};

const NO_PERMISSIONS: ChatMessagePermissions = {
  canSend: false,
  canReact: false,
  canReply: false,
  canCopy: false,
  canDeleteOwn: false,
  canDeleteOthers: false,
  canAttachFiles: false,
  canAttachMedia: false,
  canOpenAttachments: false,
  canReportMessage: false,
  canReportSender: false,
  canBlockSender: false,
};

const OTHER_MSG: ChatRichMessage = {
  id: 'm-1',
  conversationId: 'conv-1',
  senderId: 'user-ada',
  senderName: 'Ada Lovelace',
  content: 'Please review the release notes.',
  timeLabel: '10:00',
  mine: false,
  kind: 'user',
  deliveryStatus: 'sent',
  reactions: [{ emoji: '\u{1F44D}', count: 1, userIds: ['user-ada'] }],
};

describe('ChatMessageActionsSheet', () => {
  it('shows each action only when its right prop is true and updates on re-render', async () => {
    const { queryByTestId, rerender } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={NO_PERMISSIONS}
        onClose={jest.fn()}
        onToggleReaction={jest.fn()}
        onReply={jest.fn()}
        onCopyText={jest.fn()}
        onDeleteMessage={jest.fn()}
        onSafetyAction={jest.fn()}
      />
    );

    expect(queryByTestId('chat-quick-reactions')).toBeNull();
    expect(queryByTestId('chat-action-reply')).toBeNull();
    expect(queryByTestId('chat-action-copy')).toBeNull();
    expect(queryByTestId('chat-action-delete')).toBeNull();
    expect(queryByTestId('chat-action-report-message')).toBeNull();
    expect(queryByTestId('chat-action-report-sender')).toBeNull();
    expect(queryByTestId('chat-action-block-sender')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatMessageActionsSheet
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          visible
          message={OTHER_MSG}
          currentUserId="user-me"
          permissions={ALL_PERMISSIONS}
          onClose={jest.fn()}
          onToggleReaction={jest.fn()}
          onReply={jest.fn()}
          onCopyText={jest.fn()}
          onDeleteMessage={jest.fn()}
          onSafetyAction={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('chat-quick-reactions')).toBeTruthy();
    expect(queryByTestId('chat-action-reply')).toBeTruthy();
    expect(queryByTestId('chat-action-copy')).toBeTruthy();
    expect(queryByTestId('chat-action-delete')).toBeTruthy();
    expect(queryByTestId('chat-action-report-message')).toBeTruthy();
    expect(queryByTestId('chat-action-report-sender')).toBeTruthy();
    expect(queryByTestId('chat-action-block-sender')).toBeTruthy();
  });

  it('hides reactions, reply, delete, and safety actions for unsynced messages while keeping copy', async () => {
    const unsentMsg: ChatRichMessage = {
      ...OTHER_MSG,
      id: 'm-unsent',
      mine: true,
      senderId: 'user-me',
      deliveryStatus: 'unsent',
    };

    const { queryByTestId } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={unsentMsg}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={jest.fn()}
        onToggleReaction={jest.fn()}
        onReply={jest.fn()}
        onCopyText={jest.fn()}
        onDeleteMessage={jest.fn()}
        onSafetyAction={jest.fn()}
      />
    );

    expect(queryByTestId('chat-quick-reactions')).toBeNull();
    expect(queryByTestId('chat-action-reply')).toBeNull();
    expect(queryByTestId('chat-action-delete')).toBeNull();
    expect(queryByTestId('chat-action-report-message')).toBeNull();
    expect(queryByTestId('chat-action-copy')).toBeTruthy();
  });

  it('asks before deleting, locks double-confirm, and keeps message with error on refusal', async () => {
    let rejectDelete!: (err: Error) => void;
    const onDeleteMessage = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, getByText, queryByTestId } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={onClose}
        onDeleteMessage={onDeleteMessage}
      />
    );

    // Tapping delete asks first and does not call delete yet.
    await fireEvent.press(getByTestId('chat-action-delete'));
    expect(getByTestId('chat-delete-confirm-dialog')).toBeTruthy();
    expect(onDeleteMessage).not.toHaveBeenCalled();

    // Cancelling keeps message untouched.
    await fireEvent.press(getByText('Cancel'));
    expect(onDeleteMessage).not.toHaveBeenCalled();

    // Confirming twice while in flight sends once.
    await fireEvent.press(getByTestId('chat-action-delete'));
    await fireEvent.press(getByText('Delete'));
    await fireEvent.press(getByText('Delete'));
    expect(onDeleteMessage).toHaveBeenCalledTimes(1);

    // Server refusal leaves message intact and shows inline error.
    await act(async () => {
      rejectDelete(new Error('forbidden'));
      await Promise.resolve();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('chat-actions-error')).toBeTruthy();
    expect(queryByTestId('chat-action-delete')).toBeTruthy();
  });

  it('hides sender name, preview, and buttons in no-permission state', async () => {
    const { getByText, queryByText, queryByTestId } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        status="no-permission"
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={jest.fn()}
        onToggleReaction={jest.fn()}
        onReply={jest.fn()}
        onCopyText={jest.fn()}
        onDeleteMessage={jest.fn()}
      />
    );

    expect(getByText('Chat')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Ada Lovelace')).toBeNull();
    expect(queryByText('Please review the release notes.')).toBeNull();
    expect(queryByTestId('chat-quick-reactions')).toBeNull();
    expect(queryByTestId('chat-action-copy')).toBeNull();
    expect(queryByTestId('chat-action-delete')).toBeNull();
  });

  it('closes and ignores late answers when scopeKey or conversationId changes', async () => {
    let rejectDelete!: (err: Error) => void;
    const onDeleteMessage = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={onClose}
        onDeleteMessage={onDeleteMessage}
      />
    );

    await fireEvent.press(getByTestId('chat-action-delete'));
    await fireEvent.press(getByText('Delete'));

    await rerender(
      <ThemeProvider mode="light">
        <ChatMessageActionsSheet
          scopeKey="acc-2:ws-2"
          conversationId="conv-1"
          visible
          message={OTHER_MSG}
          currentUserId="user-me"
          permissions={ALL_PERMISSIONS}
          onClose={onClose}
          onDeleteMessage={onDeleteMessage}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectDelete(new Error('late failure'));
      await Promise.resolve();
    });

    expect(queryByTestId('chat-actions-error')).toBeNull();
  });

  it('renders Vietnamese action labels when locale is vi', async () => {
    const { getByText } = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        locale="vi"
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={jest.fn()}
        onToggleReaction={jest.fn()}
        onReply={jest.fn()}
        onCopyText={jest.fn()}
        onDeleteMessage={jest.fn()}
        onSafetyAction={jest.fn()}
      />
    );

    expect(getByText('Trả lời')).toBeTruthy();
    expect(getByText('Sao chép văn bản')).toBeTruthy();
    expect(getByText('Xóa tin nhắn')).toBeTruthy();
    expect(getByText('Báo cáo tin nhắn')).toBeTruthy();
  });

  it('hides Reply when canSend is false, offers no actions or text for deletedAt messages, labels blank assistant sender as Mira, and decodes externalChat entities', async () => {
    const noSend = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={OTHER_MSG}
        currentUserId="user-me"
        permissions={{ ...ALL_PERMISSIONS, canSend: false, canReply: true }}
        onClose={jest.fn()}
        onReply={jest.fn()}
      />
    );
    expect(noSend.queryByTestId('chat-action-reply')).toBeNull();

    const deletedByTimestamp: ChatRichMessage = {
      ...OTHER_MSG,
      id: 'm-del-ts',
      content: 'Secret deleted text',
      deletedAt: '2026-12-26T00:00:00Z',
    };
    const deletedView = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={deletedByTimestamp}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={jest.fn()}
        onReply={jest.fn()}
        onCopyText={jest.fn()}
        onDeleteMessage={jest.fn()}
        onToggleReaction={jest.fn()}
      />
    );
    expect(deletedView.queryByText('Secret deleted text')).toBeNull();
    expect(deletedView.queryByTestId('chat-action-reply')).toBeNull();
    expect(deletedView.queryByTestId('chat-action-copy')).toBeNull();
    expect(deletedView.queryByTestId('chat-action-delete')).toBeNull();

    const quoteDeleted = await wrap(
      <ChatReplyQuote parent={deletedByTimestamp} />
    );
    expect(quoteDeleted.queryByText('Secret deleted text')).toBeNull();
    expect(quoteDeleted.getByText('Message deleted')).toBeTruthy();

    const assistantBridged: ChatRichMessage = {
      ...OTHER_MSG,
      id: 'm-assistant',
      kind: 'assistant',
      senderName: '  ',
      externalChat: true,
      content: 'Fish &amp; Chips &#39;ok&#39;',
    };
    const assistantView = await wrap(
      <ChatMessageActionsSheet
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        visible
        message={assistantBridged}
        currentUserId="user-me"
        permissions={ALL_PERMISSIONS}
        onClose={jest.fn()}
      />
    );
    expect(assistantView.getByText('Mira')).toBeTruthy();
    expect(assistantView.getByText("Fish & Chips 'ok'")).toBeTruthy();
  });
});
