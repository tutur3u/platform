import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatThreadPanel } from './ChatThreadPanel';
import type {
  ChatLinkPreviewData,
  ChatMessagePermissions,
  ChatThreadConversation,
  ChatThreadMessage,
  ChatUserProfile,
} from './threadTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const CONV_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_CONV_ID = '44444444-4444-4444-8444-444444444444';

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

const ME: ChatUserProfile = { id: 'me', displayName: 'Minh Tran' };
const ADA: ChatUserProfile = { id: 'ada', displayName: 'Ada Lovelace' };
const BLOCKED: ChatUserProfile = {
  id: 'blocked-1',
  displayName: 'Blocked Person',
};

const CONVERSATION: ChatThreadConversation = {
  id: CONV_ID,
  wsId: 'ws-1',
  kind: 'group',
  title: 'Release Crew',
  members: [
    {
      id: 'mem-me',
      conversationId: CONV_ID,
      userId: 'me',
      user: ME,
      role: 'member',
      lastReadAt: '2026-11-20T09:00:00Z',
    },
    {
      id: 'mem-ada',
      conversationId: CONV_ID,
      userId: 'ada',
      user: ADA,
      role: 'member',
      lastReadAt: '2026-11-20T10:05:00Z',
    },
    {
      id: 'mem-blocked',
      conversationId: CONV_ID,
      userId: 'blocked-1',
      user: BLOCKED,
      role: 'member',
      lastReadAt: '2026-11-20T10:10:00Z',
    },
  ],
};

// Ordered newest-first, matching ChatConversationScreen & ChatMessageThreadPanel.
const MESSAGES_NEWEST_FIRST: ChatThreadMessage[] = [
  {
    id: 'm-3',
    conversationId: CONV_ID,
    senderId: 'me',
    senderName: 'Minh Tran',
    content: 'All set, check [Guide](https://docs.example/guide).',
    timeLabel: '10:05',
    mine: true,
    kind: 'user',
    deliveryStatus: 'sent',
    createdAt: '2026-11-20T10:05:00Z',
  },
  {
    id: 'm-blocked',
    conversationId: CONV_ID,
    senderId: 'blocked-1',
    senderName: 'Blocked Person',
    content: 'Should never be visible',
    timeLabel: '10:03',
    mine: false,
    kind: 'user',
    deliveryStatus: 'sent',
    createdAt: '2026-11-20T10:03:00Z',
  },
  {
    id: 'm-2',
    conversationId: CONV_ID,
    senderId: 'ada',
    senderName: 'Ada Lovelace',
    content: 'Unread update from Ada',
    timeLabel: '10:02',
    mine: false,
    kind: 'user',
    deliveryStatus: 'sent',
    createdAt: '2026-11-20T10:02:00Z',
  },
  {
    id: 'm-1',
    conversationId: CONV_ID,
    senderId: 'ada',
    senderName: 'Ada Lovelace',
    content: 'Earlier message',
    timeLabel: '08:50',
    mine: false,
    kind: 'user',
    deliveryStatus: 'sent',
    createdAt: '2026-11-19T23:50:00Z',
  },
];

const PREVIEWS: Record<string, readonly ChatLinkPreviewData[]> = {
  'm-3': [
    {
      url: 'https://docs.example/guide',
      siteName: 'Docs',
      title: 'Release Guide',
      description: 'Verification steps.',
    },
  ],
};

describe('ChatThreadPanel', () => {
  it('renders day dividers, unread divider, link previews, read receipt, typing row, and streaming row while hiding blocked people', async () => {
    const onOpenLink = jest.fn();

    const { getByText, getByTestId, queryByText } = await wrap(
      <ChatThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId={CONV_ID}
        status="ready"
        conversation={CONVERSATION}
        currentUserId="me"
        timeZone="UTC"
        now={new Date('2026-11-20T12:00:00Z')}
        blockedUserIds={['blocked-1']}
        messages={MESSAGES_NEWEST_FIRST}
        linkPreviewsByMessageId={PREVIEWS}
        typingPeople={[
          { userId: 'ada', displayName: 'Ada Lovelace' },
          { userId: 'blocked-1', displayName: 'Blocked Person' },
        ]}
        streamingAssistantText="Checking **status**..."
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onOpenLink={onOpenLink}
      />
    );

    expect(getByText('Yesterday')).toBeTruthy();
    expect(getByText('Today')).toBeTruthy();
    expect(getByTestId('chat-unread-divider')).toBeTruthy();
    expect(getByText('Release Guide')).toBeTruthy();
    // Blocked reader excluded -> Seen by 1 (Ada only), never Blocked Person
    expect(getByText('Seen by 1')).toBeTruthy();
    // Blocked typist excluded -> Ada Lovelace is typing (not "2 people are typing")
    expect(getByText('Ada Lovelace is typing')).toBeTruthy();
    // Blocked message omitted
    expect(queryByText('Should never be visible')).toBeNull();
    // Streaming row shown with no actions button
    expect(getByTestId('chat-streaming-row')).toBeTruthy();

    await fireEvent.press(getByText('Guide (docs.example)'));
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://docs.example/guide',
      'docs.example'
    );
  });

  it('covers loading, empty, error with retry, offline, read-only agent, and no-permission states', async () => {
    const onRetry = jest.fn();

    // 1. Loading
    const { getByText, queryByText, queryByTestId, rerender } = await wrap(
      <ChatThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId={CONV_ID}
        status="loading"
        conversation={CONVERSATION}
        currentUserId="me"
        messages={[]}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onRetry={onRetry}
      />
    );
    expect(getByText('Release Crew')).toBeTruthy();

    // 2. Empty conversation start
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          conversation={CONVERSATION}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      getByText('Send the first message to start the conversation.')
    ).toBeTruthy();

    // 3. Error with retry while composer stays reachable
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="error"
          conversation={CONVERSATION}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText("Couldn't load messages.")).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // 4. Offline with cached messages keeps messages visible beneath offline banner
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          offline
          conversation={CONVERSATION}
          currentUserId="me"
          messages={MESSAGES_NEWEST_FIRST}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Unread update from Ada')).toBeTruthy();

    // 5. Read-only agent hides composer and typing row
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          conversation={{
            ...CONVERSATION,
            kind: 'ai',
            isReadOnlyAgent: true,
            latestMessageContent: 'Daily summary text',
          }}
          typingPeople={[{ userId: 'ada', displayName: 'Ada' }]}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Daily summary text')).toBeTruthy();
    expect(queryByTestId('chat-message-composer')).toBeNull();
    expect(queryByTestId('chat-typing-row')).toBeNull();

    // 6. No-permission shows only generic Chat title and hides everything else
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="no-permission"
          conversation={CONVERSATION}
          subtitle="3 members"
          typingPeople={[{ userId: 'ada', displayName: 'Ada' }]}
          streamingAssistantText="Secret streaming"
          currentUserId="me"
          messages={MESSAGES_NEWEST_FIRST}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Chat')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Release Crew')).toBeNull();
    expect(queryByText('3 members')).toBeNull();
    expect(queryByText('Unread update from Ada')).toBeNull();
    expect(queryByText('Secret streaming')).toBeNull();
    expect(queryByTestId('chat-typing-row')).toBeNull();
    expect(queryByTestId('chat-message-composer')).toBeNull();
  });

  it('keeps place when older messages load, shows Jump-to-Newest when scrolled up, and resets on scopeKey or conversation change', async () => {
    const onLoadOlder = jest.fn();

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <ChatThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId={CONV_ID}
        status="ready"
        conversation={CONVERSATION}
        currentUserId="me"
        timeZone="UTC"
        now={new Date('2026-11-20T12:00:00Z')}
        hasOlderMessages
        onLoadOlder={onLoadOlder}
        messages={MESSAGES_NEWEST_FIRST}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
      />
    );

    // At newest initially -> no jump button
    expect(queryByTestId('chat-jump-to-newest')).toBeNull();

    // User scrolls up away from newest
    await fireEvent.scroll(getByTestId('chat-thread-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 320 },
        contentSize: { width: 360, height: 1200 },
        layoutMeasurement: { width: 360, height: 600 },
      },
    });
    expect(getByTestId('chat-jump-to-newest')).toBeTruthy();
    expect(getByText('Jump to newest')).toBeTruthy();

    // Load older messages: newest head unchanged -> does NOT reset jump button or count
    const olderMsg: ChatThreadMessage = {
      id: 'm-0',
      conversationId: CONV_ID,
      senderId: 'ada',
      senderName: 'Ada Lovelace',
      content: 'Very old message',
      timeLabel: '07:00',
      mine: false,
      kind: 'user',
      deliveryStatus: 'sent',
      createdAt: '2026-11-18T07:00:00Z',
    };
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          conversation={CONVERSATION}
          currentUserId="me"
          timeZone="UTC"
          now={new Date('2026-11-20T12:00:00Z')}
          hasOlderMessages={false}
          onLoadOlder={onLoadOlder}
          messages={[...MESSAGES_NEWEST_FIRST, olderMsg]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Jump to newest')).toBeTruthy();

    // New message arrives while scrolled up -> badge increments, does not auto-jump
    const newerMsg: ChatThreadMessage = {
      id: 'm-4',
      conversationId: CONV_ID,
      senderId: 'ada',
      senderName: 'Ada Lovelace',
      content: 'Brand new message',
      timeLabel: '10:08',
      mine: false,
      kind: 'user',
      deliveryStatus: 'sent',
      createdAt: '2026-11-20T10:08:00Z',
    };
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          conversation={CONVERSATION}
          currentUserId="me"
          timeZone="UTC"
          now={new Date('2026-11-20T12:00:00Z')}
          messages={[newerMsg, ...MESSAGES_NEWEST_FIRST, olderMsg]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('1 new message')).toBeTruthy();

    // Tapping Jump-to-Newest clears the button
    await fireEvent.press(getByTestId('chat-jump-to-newest'));
    expect(queryByTestId('chat-jump-to-newest')).toBeNull();

    // Scroll up again, then switch scopeKey/conversation -> starts fresh at newest with empty draft
    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Draft in conv 1'
    );
    await fireEvent.scroll(getByTestId('chat-thread-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 200 },
        contentSize: { width: 360, height: 1200 },
        layoutMeasurement: { width: 360, height: 600 },
      },
    });
    expect(getByTestId('chat-jump-to-newest')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-2:ws-2"
          conversationId={OTHER_CONV_ID}
          status="ready"
          conversation={{
            id: OTHER_CONV_ID,
            wsId: 'ws-2',
            kind: 'direct',
            title: 'Other Thread',
            members: [],
          }}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('chat-jump-to-newest')).toBeNull();
    expect(getByTestId('chat-composer-input').props.value).toBe('');
  });

  it('shows inline error when link opening is refused without dropping composer draft', async () => {
    const onOpenLink = jest.fn().mockRejectedValueOnce(new Error('refused'));

    const { getByTestId, getByText } = await wrap(
      <ChatThreadPanel
        scopeKey="acc-1:ws-1"
        conversationId={CONV_ID}
        status="ready"
        conversation={CONVERSATION}
        currentUserId="me"
        timeZone="UTC"
        now={new Date('2026-11-20T12:00:00Z')}
        messages={MESSAGES_NEWEST_FIRST}
        permissions={FULL_PERMISSIONS}
        onSendMessage={jest.fn()}
        onOpenLink={onOpenLink}
      />
    );

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Keep my draft'
    );
    await fireEvent.press(getByText('Guide (docs.example)'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(getByTestId('chat-thread-inline-error')).toBeTruthy();
    expect(getByTestId('chat-composer-input').props.value).toBe(
      'Keep my draft'
    );
  });

  it('redacts deletedAt messages in quotes and disables actions, gates Reply by canSend, surfaces errorBanner on empty and read-only agent threads, and forwards typing callbacks', async () => {
    const onTypingChanged = jest.fn();
    const onTypingStopped = jest.fn();
    const deletedParent: ChatThreadMessage = {
      id: 'm-del-at',
      conversationId: CONV_ID,
      senderId: 'ada',
      senderName: 'Ada Lovelace',
      content: 'Leaked deleted text',
      timeLabel: '09:00',
      mine: false,
      kind: 'user',
      deletedAt: '2026-11-20T09:05:00Z',
      deliveryStatus: 'sent',
      createdAt: '2026-11-20T09:00:00Z',
    };
    const replyChild: ChatThreadMessage = {
      id: 'm-child',
      conversationId: CONV_ID,
      senderId: 'me',
      senderName: 'Minh Tran',
      content: 'Replying to deleted parent',
      timeLabel: '09:10',
      mine: true,
      kind: 'user',
      replyToMessageId: 'm-del-at',
      deliveryStatus: 'sent',
      createdAt: '2026-11-20T09:10:00Z',
    };

    const { getByTestId, getByText, queryByText, queryByTestId, rerender } =
      await wrap(
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          conversation={CONVERSATION}
          currentUserId="me"
          timeZone="UTC"
          now={new Date('2026-11-20T12:00:00Z')}
          messages={[replyChild, deletedParent]}
          permissions={{ ...FULL_PERMISSIONS, canSend: false, canReply: true }}
          onSendMessage={jest.fn()}
          onTypingChanged={onTypingChanged}
          onTypingStopped={onTypingStopped}
        />
      );

    // Deleted parent text never leaks in quote or bubble, and has no actions trigger.
    expect(queryByText('Leaked deleted text')).toBeNull();
    expect(queryByTestId('chat-msg-actions-m-del-at')).toBeNull();
    // With canSend=false, Reply is not offered on child either.
    expect(queryByTestId('chat-msg-actions-m-child')).toBeNull();

    // Empty conversation keeps errorBanner visible above thread-start.
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="ready"
          errorBanner="Background sync failed"
          conversation={CONVERSATION}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
          onTypingChanged={onTypingChanged}
          onTypingStopped={onTypingStopped}
        />
      </ThemeProvider>
    );
    expect(getByText('Background sync failed')).toBeTruthy();
    expect(getByTestId('chat-thread-start')).toBeTruthy();

    // Typing callbacks forward when permitted.
    await fireEvent.changeText(getByTestId('chat-composer-input'), 'Hello');
    expect(onTypingChanged).toHaveBeenCalledWith('Hello');

    // Read-only agent respects error state and retry instead of rendering blank ScrollView.
    const onRetry = jest.fn();
    await rerender(
      <ThemeProvider mode="light">
        <ChatThreadPanel
          scopeKey="acc-1:ws-1"
          conversationId={CONV_ID}
          status="error"
          conversation={{
            ...CONVERSATION,
            kind: 'ai',
            isReadOnlyAgent: true,
            latestMessageContent: null,
          }}
          currentUserId="me"
          messages={[]}
          permissions={FULL_PERMISSIONS}
          onSendMessage={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('chat-readonly-agent-body')).toBeNull();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
