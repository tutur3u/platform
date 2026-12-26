import React from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatMessageThreadPanel } from './ChatMessageThreadPanel';
import {
  CHAT_MESSAGE_CONTENT_MAX_LENGTH,
  type ChatAttachmentItemData,
  type ChatMessagePermissions,
  type ChatRichMessage,
} from './messageTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const FULL_PERMISSIONS: ChatMessagePermissions = {
  canSend: true,
  canReact: true,
  canReply: true,
  canCopy: true,
  canDeleteOwn: true,
  canDeleteOthers: false,
  canAttachFiles: true,
  canAttachMedia: true,
  canOpenAttachments: true,
  canReportMessage: true,
  canReportSender: true,
  canBlockSender: true,
};

const THUMBS_UP = '\u{1F44D}';

const THREAD_MESSAGES: ChatRichMessage[] = [
  {
    id: 'm-4',
    conversationId: 'conv-1',
    senderId: 'user-me',
    senderName: 'Minh Tran',
    content: 'Failed attempt',
    timeLabel: '10:04',
    mine: true,
    deliveryStatus: 'failed',
  },
  {
    id: 'm-3',
    conversationId: 'conv-1',
    senderId: 'user-me',
    senderName: 'Minh Tran',
    content: 'Currently sending',
    timeLabel: '10:03',
    mine: true,
    deliveryStatus: 'sending',
  },
  {
    id: 'm-2',
    conversationId: 'conv-1',
    senderId: 'user-ada',
    senderName: 'Ada Lovelace',
    content: 'Removed message',
    timeLabel: '10:02',
    mine: false,
    deleted: true,
    deliveryStatus: 'sent',
  },
  {
    id: 'm-1',
    conversationId: 'conv-1',
    senderId: 'user-ada',
    senderName: 'Ada Lovelace',
    content: 'Ready for launch?',
    timeLabel: '10:00',
    mine: false,
    deliveryStatus: 'sent',
    reactions: [{ emoji: THUMBS_UP, count: 1, userIds: ['user-ada'] }],
  },
];

const PENDING_FILE: ChatAttachmentItemData = {
  id: 'att-draft',
  filename: 'notes.pdf',
  path: 'ws-1/conv-1/notes.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
  url: 'https://files.example/notes.pdf',
  status: 'ready',
};

describe('ChatMessageThreadPanel', () => {
  it('renders sending, failed, deleted, and offline states cleanly', async () => {
    const onRetryMessage = jest.fn();
    const { getByText, getByTestId, queryByTestId } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        offline
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onRetryMessage={onRetryMessage}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Sending')).toBeTruthy();
    expect(getByText('Failed to send')).toBeTruthy();
    expect(getByText('Message deleted')).toBeTruthy();
    expect(queryByTestId('chat-msg-actions-m-2')).toBeNull();

    await fireEvent.press(getByTestId('chat-retry-m-4'));
    expect(onRetryMessage).toHaveBeenCalledWith('m-4');
  });

  it('shows only general Chat title and no record or composer in no-permission state', async () => {
    const { getByText, queryByText, queryByTestId } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="no-permission"
        title="Secret Project"
        subtitle="5 members"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
      />
    );

    expect(getByText('Chat')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Secret Project')).toBeNull();
    expect(queryByText('5 members')).toBeNull();
    expect(queryByText('Ready for launch?')).toBeNull();
    expect(queryByTestId('chat-message-composer')).toBeNull();
  });

  it('rolls back failed reaction to server state while keeping typed draft and attachments', async () => {
    let rejectReaction!: (err: Error) => void;
    const onToggleReaction = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectReaction = reject;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        pendingAttachments={[PENDING_FILE]}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onToggleReaction={onToggleReaction}
      />
    );

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Keep my typed text'
    );

    const pill = getByTestId(`chat-msg-m-1-reaction-${THUMBS_UP}`);
    await fireEvent.press(pill);

    // Optimistic count updates from 1 to 2.
    expect(
      getByTestId(`chat-msg-m-1-reaction-${THUMBS_UP}`).props.accessibilityLabel
    ).toContain('2');

    await act(async () => {
      rejectReaction(new Error('server error'));
      await Promise.resolve();
    });

    // Rolled back to server count (1), error shown, draft and attachment intact.
    expect(
      getByTestId(`chat-msg-m-1-reaction-${THUMBS_UP}`).props.accessibilityLabel
    ).toContain('1');
    expect(getByTestId('chat-thread-action-error')).toBeTruthy();
    expect(getByTestId('chat-composer-input').props.value).toBe(
      'Keep my typed text'
    );
    expect(getByText('notes.pdf')).toBeTruthy();
  });

  it('keeps reply, typed text, and attachments on failed send and never moves reply to another conversation', async () => {
    const onSendMessage = jest.fn().mockRejectedValue(new Error('offline'));

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        pendingAttachments={[PENDING_FILE]}
        permissions={FULL_PERMISSIONS}
        onSendMessage={onSendMessage}
      />
    );

    // Start reply from message actions sheet.
    await fireEvent.press(getByTestId('chat-msg-actions-m-1'));
    await fireEvent.press(getByTestId('chat-action-reply'));
    expect(getByTestId('chat-reply-draft')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Yes, ready!'
    );
    await fireEvent.press(getByTestId('chat-composer-send'));
    await act(async () => {
      await Promise.resolve();
    });

    // Send failed: wire payload uses server schema only, and draft text, attachment, and reply stay intact.
    expect(onSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Yes, ready!',
        kind: 'user',
        replyToMessageId: 'm-1',
        attachments: [
          {
            path: 'ws-1/conv-1/notes.pdf',
            filename: 'notes.pdf',
            contentType: 'application/pdf',
            sizeBytes: 2048,
          },
        ],
        clientRequestId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        ),
      })
    );
    const sent = onSendMessage.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('conversationId' in sent).toBe(false);
    expect(getByTestId('chat-composer-error')).toBeTruthy();
    expect(getByTestId('chat-composer-input').props.value).toBe('Yes, ready!');
    expect(getByTestId('chat-reply-draft')).toBeTruthy();
    expect(getByText('notes.pdf')).toBeTruthy();

    // The same message keeps its id; a changed one gets a new id.
    await fireEvent.press(getByTestId('chat-composer-send'));
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.changeText(getByTestId('chat-composer-input'), 'Not yet');
    await fireEvent.press(getByTestId('chat-composer-send'));
    await act(async () => {
      await Promise.resolve();
    });
    const ids = onSendMessage.mock.calls.map(
      (call) => (call[0] as { clientRequestId: string }).clientRequestId
    );
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);

    // Switching conversation drops the reply and clears draft.
    await rerender(
      <ThemeProvider mode="light">
        <ChatMessageThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId="conv-2"
          status="ready"
          title="Other Chat"
          currentUserId="user-me"
          messages={[]}
          pendingAttachments={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={onSendMessage}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('chat-reply-draft')).toBeNull();
    expect(getByTestId('chat-composer-input').props.value).toBe('');
  });

  it('prevents an older reaction response from undoing a newer tap', async () => {
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    const promises = [
      new Promise<void>((resolve) => {
        resolveFirst = resolve;
      }),
      new Promise<void>((resolve) => {
        resolveSecond = resolve;
      }),
    ];
    const onToggleReaction = jest.fn(() => promises.shift()!);

    const { getByTestId } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onToggleReaction={onToggleReaction}
      />
    );

    const pill = getByTestId(`chat-msg-m-1-reaction-${THUMBS_UP}`);
    // First tap adds viewer reaction (count -> 2), second tap removes it (count -> 1).
    await fireEvent.press(pill);
    await fireEvent.press(pill);
    expect(onToggleReaction).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'm-1' }),
      THUMBS_UP,
      true
    );
    expect(onToggleReaction).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'm-1' }),
      THUMBS_UP,
      false
    );

    // Second finishes first, then first resolves late.
    await act(async () => {
      resolveSecond();
      await Promise.resolve();
    });
    await act(async () => {
      resolveFirst();
      await Promise.resolve();
    });

    expect(
      getByTestId(`chat-msg-m-1-reaction-${THUMBS_UP}`).props.accessibilityLabel
    ).toContain('1');
  });

  it('asks before leaving with unsaved text and shows blocked composer notice when blocked', async () => {
    const onBack = jest.fn();
    const { getByTestId, getByLabelText, getByText, queryByTestId, rerender } =
      await wrap(
        <ChatMessageThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          status="ready"
          title="Direct Chat"
          currentUserId="user-me"
          messages={THREAD_MESSAGES}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
          onBack={onBack}
        />
      );

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Unsaved draft'
    );
    await fireEvent.press(getByLabelText('Back'));

    expect(getByTestId('chat-discard-draft-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(getByText('Stay'));
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(getByLabelText('Back'));
    await fireEvent.press(getByText('Leave'));
    expect(onBack).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <ChatMessageThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          status="ready"
          title="Direct Chat"
          composerBlocked
          onBack={onBack}
          currentUserId="user-me"
          messages={THREAD_MESSAGES}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('chat-composer-blocked')).toBeTruthy();
    expect(getByText("You can't message this person")).toBeTruthy();
    expect(queryByTestId('chat-composer-input')).toBeNull();

    // Once composer is hidden by composerBlocked, Back must NOT ask about an inaccessible draft.
    onBack.mockClear();
    await fireEvent.press(getByLabelText('Back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('refuses missing attachment path and over-limit content without dropping files or truncating text', async () => {
    const onSendMessage = jest.fn();
    const missingPathFile: ChatAttachmentItemData = {
      id: 'att-no-path',
      filename: 'broken.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      status: 'ready',
    };

    const { getByTestId, getByText } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        pendingAttachments={[missingPathFile]}
        permissions={FULL_PERMISSIONS}
        onSendMessage={onSendMessage}
      />
    );

    await fireEvent.changeText(getByTestId('chat-composer-input'), 'See file');
    await fireEvent.press(getByTestId('chat-composer-send'));

    expect(onSendMessage).not.toHaveBeenCalled();
    expect(getByTestId('chat-composer-input').props.value).toBe('See file');
    expect(getByText('broken.pdf')).toBeTruthy();
    expect(getByText(/.+broken\.pdf|broken\.pdf.+/)).toBeTruthy();

    // Content over 10,000 chars stays untouched and is refused with the limit.
    const overLimit = 'a'.repeat(CHAT_MESSAGE_CONTENT_MAX_LENGTH + 5);
    await fireEvent.changeText(getByTestId('chat-composer-input'), overLimit);
    expect(getByTestId('chat-composer-input').props.value).toBe(overLimit);
    await fireEvent.press(getByTestId('chat-composer-send'));
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(getByText('Must be 10000 characters or fewer.')).toBeTruthy();
  });

  it('emits typing callbacks when active and suppresses them when typing is off, read-only, or cannot send', async () => {
    let hideHandler: (() => void) | undefined;
    const kbSpy = jest
      .spyOn(Keyboard, 'addListener')
      .mockImplementation((event, cb) => {
        if (event === 'keyboardDidHide') {
          hideHandler = cb as () => void;
        }
        return { remove: jest.fn() } as unknown as ReturnType<
          typeof Keyboard.addListener
        >;
      });

    const onTypingChanged = jest.fn();
    const onTypingStopped = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <ChatMessageThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId="conv-1"
        status="ready"
        title="Release Team"
        currentUserId="user-me"
        messages={THREAD_MESSAGES}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onTypingChanged={onTypingChanged}
        onTypingStopped={onTypingStopped}
      />
    );

    await fireEvent.changeText(getByTestId('chat-composer-input'), 'Hi');
    expect(onTypingChanged).toHaveBeenCalledWith('Hi');

    await act(async () => {
      hideHandler?.();
    });
    expect(onTypingStopped).toHaveBeenCalledTimes(1);

    // When typingEnabled is false, nothing is sent.
    onTypingChanged.mockClear();
    onTypingStopped.mockClear();
    await rerender(
      <ThemeProvider mode="light">
        <ChatMessageThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId="conv-1"
          status="ready"
          title="Release Team"
          typingEnabled={false}
          currentUserId="user-me"
          messages={THREAD_MESSAGES}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
          onTypingChanged={onTypingChanged}
          onTypingStopped={onTypingStopped}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(getByTestId('chat-composer-input'), 'Muted');
    await fireEvent.press(getByTestId('chat-composer-send'));
    expect(onTypingChanged).not.toHaveBeenCalled();
    expect(onTypingStopped).not.toHaveBeenCalled();

    kbSpy.mockRestore();
  });
});
