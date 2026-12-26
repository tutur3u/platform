import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatDetailsSheet } from './ChatDetailsSheet';
import type {
  ChatAiObservabilityData,
  ChatAiSettingsData,
  ChatConversationDetail,
  ChatDetailsMessageItem,
  ChatSharedContentData,
} from './peopleTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const SERVER_DIRECT_ID = '11111111-2222-4333-8444-555555555555';

const DIRECT_CONVERSATION: ChatConversationDetail = {
  id: SERVER_DIRECT_ID,
  kind: 'direct',
  title: 'Studio',
  memberCount: 2,
  members: [
    {
      id: 'mem-me',
      conversationId: SERVER_DIRECT_ID,
      userId: 'me',
      user: { id: 'me', displayName: 'Me' },
      role: 'member',
    },
    {
      id: 'mem-ada',
      conversationId: SERVER_DIRECT_ID,
      userId: 'ada',
      user: { id: 'ada', displayName: 'Ada Lovelace' },
      role: 'member',
    },
  ],
};

const GROUP_CONVERSATION: ChatConversationDetail = {
  id: '22222222-2222-4333-8444-555555555555',
  kind: 'group',
  title: 'Launch Team',
  memberCount: 2,
  members: [
    {
      id: 'mem-me',
      conversationId: '22222222-2222-4333-8444-555555555555',
      userId: 'me',
      user: { id: 'me', displayName: 'Me' },
      role: 'admin',
    },
    {
      id: 'mem-grace',
      conversationId: '22222222-2222-4333-8444-555555555555',
      userId: 'grace',
      user: { id: 'grace', displayName: 'Grace Hopper' },
      role: 'member',
    },
  ],
};

const CHANNEL_CONVERSATION: ChatConversationDetail = {
  id: '33333333-2222-4333-8444-555555555555',
  kind: 'channel',
  title: 'Announcements',
  memberCount: 1,
  members: [
    {
      id: 'mem-me',
      conversationId: '33333333-2222-4333-8444-555555555555',
      userId: 'me',
      user: { id: 'me', displayName: 'Me' },
      role: 'admin',
    },
  ],
};

const AI_CONVERSATION: ChatConversationDetail = {
  id: '44444444-2222-4333-8444-555555555555',
  kind: 'ai',
  title: 'Mira Helper',
  memberCount: 1,
  members: [],
};

const MESSAGES: ChatDetailsMessageItem[] = [
  {
    id: 'm1',
    senderId: 'me',
    senderName: 'Me',
    content: 'Today agenda',
    timeLabel: '10:00',
    mine: true,
    deliveryStatus: 'sent',
  },
  {
    id: 'm2',
    senderId: 'ada',
    senderName: 'Ada Lovelace',
    content: 'Secret agenda from Ada',
    timeLabel: '10:01',
    mine: false,
    deliveryStatus: 'sent',
  },
  {
    id: 'm3',
    senderId: 'me',
    senderName: 'Me',
    content: 'Deleted agenda leak',
    timeLabel: '10:02',
    mine: true,
    deleted: true,
    deliveryStatus: 'sent',
  },
  {
    id: 'm4',
    senderId: 'me',
    senderName: 'Me',
    content: 'DeletedAt agenda leak',
    timeLabel: '10:03',
    mine: true,
    deletedAt: '2026-12-26T00:00:00Z',
    deliveryStatus: 'sent',
  },
  {
    id: 'm5',
    senderId: null,
    senderName: '   ',
    kind: 'assistant',
    content: 'Assistant agenda summary',
    timeLabel: '10:04',
    mine: false,
    deliveryStatus: 'sent',
  },
  {
    id: 'm6',
    senderId: 'u-anon',
    senderName: '',
    kind: 'user',
    content: 'Anonymous agenda note',
    timeLabel: '10:05',
    mine: false,
    deliveryStatus: 'sent',
  },
];

describe('ChatDetailsSheet', () => {
  it('renders direct details, hides blocked and deleted messages in search with sender fallbacks, and closes dialogs on no-permission', async () => {
    const onLeave = jest.fn(() => Promise.resolve());
    const onClose = jest.fn();

    const { getByText, queryByText, getByTestId, rerender } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={DIRECT_CONVERSATION}
        currentUserId="me"
        messages={MESSAGES}
        blockedUserIds={['ada']}
        sharedContent={{ photos: [], files: [], links: [] }}
        onLeaveConversation={onLeave}
        onClose={onClose}
      />
    );

    expect(queryByText('Details')).toBeNull();
    expect(getByText('Studio')).toBeTruthy();
    expect(getByText('2 members')).toBeTruthy();
    expect(getByText('Ada Lovelace')).toBeTruthy();
    expect(getByText('Mute notifications')).toBeTruthy();
    expect(getByText('Leave chat')).toBeTruthy();
    expect(getByText('No shared content yet.')).toBeTruthy();

    // Search omits blocked sender and deleted messages, and fills blank sender names.
    await fireEvent.changeText(getByTestId('chat-details-search'), 'agenda');
    expect(getByText('Today agenda')).toBeTruthy();
    expect(getByText('Assistant agenda summary')).toBeTruthy();
    expect(getByText('Mira')).toBeTruthy();
    expect(getByText('Anonymous agenda note')).toBeTruthy();
    expect(getByText('Unknown')).toBeTruthy();
    expect(queryByText('Secret agenda from Ada')).toBeNull();
    expect(queryByText('Deleted agenda leak')).toBeNull();
    expect(queryByText('DeletedAt agenda leak')).toBeNull();
    expect(queryByText('Ada Lovelace')).toBeNull();

    await fireEvent.changeText(getByTestId('chat-details-search'), '');
    await fireEvent.press(getByTestId('chat-details-leave'));
    expect(
      getByText(
        'Leave "Studio"? You stop seeing this chat. Messages stay for the other people.'
      )
    ).toBeTruthy();

    // Flipping to no-permission while Leave dialog is open hides the dialog immediately.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="no-permission"
          conversation={DIRECT_CONVERSATION}
          currentUserId="me"
          messages={MESSAGES}
          onLeaveConversation={onLeave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(
      queryByText(
        'Leave "Studio"? You stop seeing this chat. Messages stay for the other people.'
      )
    ).toBeNull();
    expect(queryByText('Studio')).toBeNull();
  });

  it('enforces canManageChat on every render and hides mute/destructive actions on read-only agents', async () => {
    const { queryByText, getByText, rerender } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={CHANNEL_CONVERSATION}
        currentUserId="me"
        canManageChat={false}
        onDeleteConversation={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(queryByText('Leave chat')).toBeNull();
    expect(queryByText('Delete conversation')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          conversation={CHANNEL_CONVERSATION}
          currentUserId="me"
          canManageChat
          onDeleteConversation={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Delete conversation')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          conversation={{ ...DIRECT_CONVERSATION, isReadOnlyAgent: true }}
          currentUserId="me"
          canManageChat
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByText('Mute notifications')).toBeNull();
    expect(queryByText('Leave chat')).toBeNull();
    expect(queryByText('Delete conversation')).toBeNull();
  });

  it('renders members read-only without role-change or removal controls, matching Flutter', async () => {
    const { getByText, queryByTestId } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={{
          ...GROUP_CONVERSATION,
          members: [
            { ...GROUP_CONVERSATION.members[0]!, role: 'owner' },
            { ...GROUP_CONVERSATION.members[1]!, role: 'assistant' },
          ],
        }}
        currentUserId="me"
        canManageChat
        onClose={jest.fn()}
      />
    );

    expect(getByText('Me')).toBeTruthy();
    expect(getByText('owner')).toBeTruthy();
    expect(getByText('Grace Hopper')).toBeTruthy();
    expect(getByText('assistant')).toBeTruthy();
    expect(queryByTestId('chat-member-role-grace')).toBeNull();
    expect(queryByTestId('chat-member-remove-grace')).toBeNull();
  });

  it('defaults AI settings editing to false without canManageChat, filters unknown wire fields, enforces limits without truncating, preserves draft across transient reload, and closes on scope or conversation change', async () => {
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const validCreditWsId = '99999999-2222-4333-8444-555555555555';
    const initialAi: ChatAiSettingsData = {
      conversationId: AI_CONVERSATION.id,
      modelId: 'gemini-2.5-flash',
      systemPrompt: 'Initial prompt',
      thinkingMode: 'fast',
      creditSource: 'personal',
      creditWsId: validCreditWsId,
      enabled: true,
      autoReply: true,
      personalWorkspaceId: 'ws-personal-extra',
      unknownExtraKey: 'must-not-send',
    };
    const observability: ChatAiObservabilityData = {
      totals: { totalTokens: 1200, costUsd: 0.0125 },
      messages: [
        {
          id: 'u1',
          role: 'assistant',
          usage: { totalTokens: 800, costUsd: 0.01 },
        },
      ],
    };

    const onSaveAi = jest.fn(() => Promise.resolve());
    const onClose = jest.fn();

    // Without canManageChat (even if canEditAiSettings is omitted or true), AI settings are read-only and Save is hidden.
    const readOnlyView = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={AI_CONVERSATION}
        currentUserId="me"
        aiSettings={initialAi}
        aiObservability={observability}
        onSaveAiSettings={onSaveAi}
        onClose={jest.fn()}
      />
    );
    expect(readOnlyView.queryByTestId('chat-ai-settings-save')).toBeNull();
    expect(readOnlyView.getByTestId('chat-ai-model-input').props.editable).toBe(
      false
    );

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={AI_CONVERSATION}
        currentUserId="me"
        aiSettings={initialAi}
        aiObservability={observability}
        canManageChat
        onSaveAiSettings={onSaveAi}
        onClose={onClose}
      />
    );

    expect(getByText('Tokens: 1200')).toBeTruthy();
    expect(getByText('Cost: $0.0125')).toBeTruthy();

    // Over-limit modelId (>255) is kept and refused with the limit, never truncated.
    const overModel = 'm'.repeat(256);
    await fireEvent.changeText(getByTestId('chat-ai-model-input'), overModel);
    expect(getByTestId('chat-ai-model-input').props.value).toBe(overModel);
    await fireEvent.press(getByTestId('chat-ai-settings-save'));
    expect(onSaveAi).not.toHaveBeenCalled();
    expect(getByText(/255/)).toBeTruthy();

    // Touch modelId and search query, then simulate transient loading + null conversation reload.
    await fireEvent.changeText(
      getByTestId('chat-ai-model-input'),
      'gemini-2.5-pro'
    );
    await fireEvent.changeText(getByTestId('chat-details-search'), 'draft-q');

    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          conversation={null}
          currentUserId="me"
          aiSettings={null}
          aiObservability={null}
          canManageChat
          onSaveAiSettings={onSaveAi}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).not.toHaveBeenCalled();

    // Leaving during the transient reload still asks because AI draft is dirty.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          conversation={null}
          currentUserId="me"
          aiSettings={null}
          aiObservability={null}
          canManageChat
          onSaveAiSettings={onSaveAi}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    const backCallback = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backCallback?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(getByText('Discard unsaved changes?')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(getByText('Cancel'));
    addSpy.mockRestore();

    // Reload finishes for the same conversation -> typed search & touched modelId survive while untouched systemPrompt updates.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          conversation={AI_CONVERSATION}
          currentUserId="me"
          aiSettings={{
            ...initialAi,
            modelId: 'server-ignored-model',
            systemPrompt: 'Updated server prompt',
          }}
          aiObservability={observability}
          canManageChat
          onSaveAiSettings={onSaveAi}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('chat-details-search').props.value).toBe('draft-q');
    await fireEvent.changeText(getByTestId('chat-details-search'), '');
    expect(getByTestId('chat-ai-model-input').props.value).toBe(
      'gemini-2.5-pro'
    );
    expect(getByTestId('chat-ai-prompt-input').props.value).toBe(
      'Updated server prompt'
    );

    // Save sends ONLY schema-allowed fields (no enabled, autoReply, personalWorkspaceId, or unknown keys).
    await fireEvent.press(getByTestId('chat-ai-settings-save'));
    expect(onSaveAi).toHaveBeenCalledWith({
      modelId: 'gemini-2.5-pro',
      systemPrompt: 'Updated server prompt',
      thinkingMode: 'fast',
      creditSource: 'personal',
      creditWsId: validCreditWsId,
    });

    // Changing conversation id resets state and closes the open sheet.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          conversation={CHANNEL_CONVERSATION}
          currentUserId="me"
          aiSettings={null}
          aiObservability={null}
          canManageChat={false}
          onSaveAiSettings={onSaveAi}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    // Changing scopeKey also clears state and closes the open sheet.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-2:ws-2"
          status="ready"
          conversation={AI_CONVERSATION}
          currentUserId="me"
          aiSettings={null}
          aiObservability={null}
          canManageChat={false}
          onSaveAiSettings={onSaveAi}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(getByTestId('chat-details-search').props.value).toBe('');
    expect(queryByText('Tokens: 1200')).toBeNull();
  });

  it('opens checked http and https links, blocks unsafe schemes, hides blocked shared items, and hides all record data on no-permission', async () => {
    const onOpenLink = jest.fn();
    const shared: ChatSharedContentData = {
      photos: [{ id: 'p1', filename: 'blocked.png', uploaderId: 'ada' }],
      files: [],
      links: [
        { messageId: 'm1', url: 'https://tuturuuu.com/guide', senderId: 'me' },
        { messageId: 'm2', url: 'http://docs.example/page', senderId: 'me' },
        { messageId: 'm3', url: 'javascript:alert(1)', senderId: 'me' },
      ],
    };

    const { getByTestId, queryByText, getByText, rerender } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        conversation={DIRECT_CONVERSATION}
        currentUserId="me"
        blockedUserIds={['ada']}
        sharedContent={shared}
        onOpenLink={onOpenLink}
        onClose={jest.fn()}
      />
    );

    expect(queryByText('blocked.png')).toBeNull();
    await fireEvent.press(getByTestId('chat-shared-link-m1-0'));
    await fireEvent.press(getByTestId('chat-shared-link-m2-1'));
    await fireEvent.press(getByTestId('chat-shared-link-m3-2'));
    expect(onOpenLink).toHaveBeenCalledTimes(2);
    expect(onOpenLink).toHaveBeenNthCalledWith(1, 'https://tuturuuu.com/guide');
    expect(onOpenLink).toHaveBeenNthCalledWith(2, 'http://docs.example/page');

    // no-permission shows only generic area title and hides conversation title, people, buttons.
    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="no-permission"
          conversation={DIRECT_CONVERSATION}
          currentUserId="me"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Details')).toBeTruthy();
    expect(getByText('Chat unavailable')).toBeTruthy();
    expect(queryByText('Studio')).toBeNull();
    expect(queryByText('Ada Lovelace')).toBeNull();
    expect(queryByText('Leave chat')).toBeNull();
  });

  it('renders error with retry, offline banner, and Vietnamese localization', async () => {
    const onRetry = jest.fn();
    const { getByText, rerender } = await wrap(
      <ChatDetailsSheet
        visible
        scopeKey="acct-1:ws-1"
        status="error"
        conversation={null}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );
    expect(getByText('Something went wrong')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <ChatDetailsSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          conversation={DIRECT_CONVERSATION}
          currentUserId="me"
          sharedContent={{ photos: [], files: [], links: [] }}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByText('Bạn đang ngoại tuyến')).toBeTruthy();
    expect(getByText('Thành viên')).toBeTruthy();
    expect(getByText('Rời trò chuyện')).toBeTruthy();
  });
});
