import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatSearchScreen } from './ChatSearchScreen';
import type {
  ChatSearchConversationHit,
  ChatSearchMessageHit,
  ChatSearchResponse,
} from './findTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const CONVERSATIONS: ChatSearchConversationHit[] = [
  { id: 'c-1', title: 'Lĩnh ops', kind: 'channel' },
  { id: 'c-2', title: 'Design [v2]+', kind: 'channel' },
];

const MESSAGE_HITS: ChatSearchMessageHit[] = [
  {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-grace',
    senderName: 'Grace',
    kind: 'user',
    content: 'Check the **release** notes',
    timeLabel: '09:30',
  },
  {
    id: 'm-blocked',
    conversationId: 'c-1',
    senderId: 'u-ada',
    senderName: 'Ada',
    kind: 'user',
    content: 'Secret from blocked sender',
    timeLabel: '09:31',
  },
  {
    id: 'm-ai',
    conversationId: 'c-2',
    senderId: null,
    senderName: '  ',
    kind: 'assistant',
    content: 'Summary ready',
    timeLabel: '09:32',
  },
];

describe('ChatSearchScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounces 300ms, ignores 1-char queries, matches plain text, and filters blocked senders', async () => {
    const onSearch = jest.fn<Promise<ChatSearchResponse>, [string]>(
      async () => ({
        conversations: [
          { id: 'c-remote', title: 'Remote Ops', kind: 'channel' },
        ],
        messages: MESSAGE_HITS,
      })
    );
    const onSelectConversation = jest.fn();

    const { getByTestId, getByText, queryByText } = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        conversations={CONVERSATIONS}
        blockedUserIds={['u-ada']}
        onSearch={onSearch}
        onSelectConversation={onSelectConversation}
      />
    );

    expect(getByText('Search messages')).toBeTruthy();

    // 1-character query does not call server search.
    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'l');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(onSearch).not.toHaveBeenCalled();

    // 2+ character query waits for 300ms debounce.
    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'li');
    await act(async () => {
      jest.advanceTimersByTime(150);
    });
    expect(onSearch).not.toHaveBeenCalled();

    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'lin');
    await act(async () => {
      jest.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('lin');

    // Shows server conversation + visible messages, hides blocked sender.
    expect(getByText('Remote Ops')).toBeTruthy();
    expect(getByText('Grace')).toBeTruthy();
    expect(getByText('Check the release notes')).toBeTruthy();
    expect(getByText('Mira')).toBeTruthy();
    expect(queryByText('Secret from blocked sender')).toBeNull();
    expect(queryByText('Ada')).toBeNull();

    // Selecting a message opens its conversation.
    await fireEvent.press(getByTestId('chat-search-message-m-1'));
    expect(onSelectConversation).toHaveBeenCalledWith('c-1', 'm-1');

    // Backspacing to 1 char clears server results immediately.
    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'l');
    expect(queryByText('Remote Ops')).toBeNull();
    expect(queryByText('Grace')).toBeNull();
  });

  it('treats regex metacharacters as plain text in local fallback', async () => {
    const { getByTestId, getByText, queryByText } = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        conversations={CONVERSATIONS}
        onSelectConversation={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('chat-global-search-input'), '.*');
    expect(getByText('No results found.')).toBeTruthy();
    expect(queryByText('Lĩnh ops')).toBeNull();

    await fireEvent.changeText(
      getByTestId('chat-global-search-input'),
      '[v2]+'
    );
    expect(getByText('Design [v2]+')).toBeTruthy();
  });

  it('ignores late answers for an older search query or another account scopeKey', async () => {
    let resolveFirst!: (res: ChatSearchResponse) => void;
    let resolveSecond!: (res: ChatSearchResponse) => void;
    const onSearch = jest
      .fn<Promise<ChatSearchResponse>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        debounceMs={0}
        conversations={CONVERSATIONS}
        onSearch={onSearch}
        onSelectConversation={jest.fn()}
      />
    );

    await fireEvent.changeText(
      getByTestId('chat-global-search-input'),
      'alpha'
    );
    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'beta');

    await act(async () => {
      resolveSecond({
        conversations: [{ id: 'c-beta', title: 'Beta Room', kind: 'channel' }],
        messages: [],
      });
      await Promise.resolve();
    });
    expect(getByText('Beta Room')).toBeTruthy();

    // Older query resolves late -> ignored.
    await act(async () => {
      resolveFirst({
        conversations: [
          { id: 'c-alpha', title: 'Alpha Room', kind: 'channel' },
        ],
        messages: [],
      });
      await Promise.resolve();
    });
    expect(queryByText('Alpha Room')).toBeNull();
    expect(getByText('Beta Room')).toBeTruthy();

    // Start a third search and switch scopeKey before it resolves.
    let resolveThird!: (res: ChatSearchResponse) => void;
    onSearch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveThird = resolve;
        })
    );
    await fireEvent.changeText(
      getByTestId('chat-global-search-input'),
      'gamma'
    );

    await rerender(
      <ThemeProvider mode="light">
        <ChatSearchScreen
          scopeKey="acct-2:ws-1"
          status="ready"
          debounceMs={0}
          conversations={[]}
          onSearch={onSearch}
          onSelectConversation={jest.fn()}
        />
      </ThemeProvider>
    );

    // Query and results cleared immediately on account switch.
    expect(getByTestId('chat-global-search-input').props.value).toBe('');
    expect(queryByText('Beta Room')).toBeNull();

    // Late response from acct-1 is ignored under acct-2.
    await act(async () => {
      resolveThird({
        conversations: [
          { id: 'c-gamma', title: 'Acct1 Secret', kind: 'channel' },
        ],
        messages: [],
      });
      await Promise.resolve();
    });
    expect(queryByText('Acct1 Secret')).toBeNull();
  });

  it('falls back to local conversation titles when server search fails or offline, and hides all data on no-permission', async () => {
    const onSearch = jest
      .fn<Promise<ChatSearchResponse>, [string]>()
      .mockRejectedValueOnce(new Error('Search failed'));

    const failedView = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        debounceMs={0}
        conversations={CONVERSATIONS}
        onSearch={onSearch}
        onSelectConversation={jest.fn()}
      />
    );
    await fireEvent.changeText(
      failedView.getByTestId('chat-global-search-input'),
      'linh'
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(failedView.getByText('Lĩnh ops')).toBeTruthy();
    expect(failedView.getByText('Search failed')).toBeTruthy();

    const offlineSearch = jest.fn();
    const offlineView = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        offline
        debounceMs={0}
        conversations={CONVERSATIONS}
        onSearch={offlineSearch}
        onSelectConversation={jest.fn()}
      />
    );
    await fireEvent.changeText(
      offlineView.getByTestId('chat-global-search-input'),
      'linh'
    );
    expect(offlineView.getByText('You are offline')).toBeTruthy();
    expect(offlineView.getByText('Lĩnh ops')).toBeTruthy();
    expect(offlineSearch).not.toHaveBeenCalled();

    const denied = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        conversations={CONVERSATIONS}
        messageSearchResults={MESSAGE_HITS}
        onSelectConversation={jest.fn()}
      />
    );
    expect(denied.getByText('Chat')).toBeTruthy();
    expect(denied.getByText('Chat unavailable')).toBeTruthy();
    expect(denied.queryByTestId('chat-global-search-input')).toBeNull();
    expect(denied.queryByText('Lĩnh ops')).toBeNull();
    expect(denied.queryByText('Grace')).toBeNull();
  });

  it('drops stale online server results after going offline and falls back to local matches for new queries', async () => {
    const onSearch = jest.fn<Promise<ChatSearchResponse>, [string]>(
      async () => ({
        conversations: [
          { id: 'c-remote', title: 'Remote Ops', kind: 'channel' },
        ],
        messages: MESSAGE_HITS,
      })
    );

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ChatSearchScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        debounceMs={0}
        conversations={CONVERSATIONS}
        onSearch={onSearch}
        onSelectConversation={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('chat-global-search-input'), 'linh');
    await act(async () => {
      await Promise.resolve();
    });
    expect(getByText('Remote Ops')).toBeTruthy();
    expect(getByText('Grace')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatSearchScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          debounceMs={0}
          conversations={CONVERSATIONS}
          onSearch={onSearch}
          onSelectConversation={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      getByTestId('chat-global-search-input'),
      'design'
    );
    expect(getByTestId('chat-global-search-input').props.value).toBe('design');
    expect(queryByText('Remote Ops')).toBeNull();
    expect(queryByText('Grace')).toBeNull();
    expect(getByText('Design [v2]+')).toBeTruthy();
  });
});
