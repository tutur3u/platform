import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatListScreen } from './ChatListScreen';
import type { ChatConversationSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const CONVERSATIONS: ChatConversationSummary[] = [
  {
    id: 'c-1',
    title: 'Engineering',
    kind: 'channel',
    preview: 'Release build is green',
    timeLabel: '09:15',
    unreadCount: 120,
    pinned: true,
  },
  {
    id: 'c-2',
    title: 'Linh',
    kind: 'direct',
    preview: 'See you at standup',
    timeLabel: 'Yesterday',
    unreadCount: 0,
    fromSelf: true,
  },
];

describe('ChatListScreen', () => {
  it('renders conversations with 99+ cap, self preview, and selects by id', async () => {
    const onSelectConversation = jest.fn();
    const { getByText, getByTestId } = await wrap(
      <ChatListScreen
        status="ready"
        searchQuery=""
        onSearchChange={jest.fn()}
        conversations={CONVERSATIONS}
        onSelectConversation={onSelectConversation}
      />
    );

    expect(getByText('99+')).toBeTruthy();
    expect(getByText('Pinned')).toBeTruthy();
    expect(getByText('You: See you at standup')).toBeTruthy();

    await fireEvent.press(getByTestId('chat-row-c-1'));
    expect(onSelectConversation).toHaveBeenCalledWith('c-1');
  });

  it('keeps saved conversations visible offline and renders no-permission', async () => {
    const offlineView = await wrap(
      <ChatListScreen
        status="ready"
        offline
        searchQuery=""
        onSearchChange={jest.fn()}
        conversations={CONVERSATIONS}
        onSelectConversation={jest.fn()}
      />
    );
    expect(offlineView.getByText('You are offline')).toBeTruthy();
    expect(offlineView.getByText('Engineering')).toBeTruthy();

    const denied = await wrap(
      <ChatListScreen
        status="no-permission"
        searchQuery=""
        onSearchChange={jest.fn()}
        conversations={[]}
        onSelectConversation={jest.fn()}
      />
    );
    expect(denied.getByText('Chat unavailable')).toBeTruthy();
  });
});
