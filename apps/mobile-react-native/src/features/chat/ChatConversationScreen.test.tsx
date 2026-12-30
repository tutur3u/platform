import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatConversationScreen } from './ChatConversationScreen';
import type { ChatMessageRow } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MESSAGES: ChatMessageRow[] = [
  {
    id: 'm-3',
    senderName: 'Me',
    content: 'Could not send this one',
    timeLabel: '10:02',
    mine: true,
    deliveryStatus: 'failed',
  },
  {
    id: 'm-2',
    senderName: 'Me',
    content: 'Queued while offline',
    timeLabel: '10:01',
    mine: true,
    deliveryStatus: 'unsent',
  },
  {
    id: 'm-1',
    senderName: 'Linh',
    content: 'Hello team',
    timeLabel: '10:00',
    mine: false,
    deliveryStatus: 'sent',
  },
];

describe('ChatConversationScreen', () => {
  it('renders sent, unsent, and failed messages and retries failed messages', async () => {
    const onRetryMessage = jest.fn();
    const { getByText, getByTestId } = await wrap(
      <ChatConversationScreen
        status="ready"
        title="Engineering"
        messages={MESSAGES}
        onSendMessage={jest.fn()}
        onRetryMessage={onRetryMessage}
      />
    );

    expect(getByText('Hello team')).toBeTruthy();
    expect(getByText('Not sent yet')).toBeTruthy();
    expect(getByText('Failed to send')).toBeTruthy();

    await fireEvent.press(getByTestId('chat-retry-m-3'));
    expect(onRetryMessage).toHaveBeenCalledWith('m-3');
  });

  it('locks send during an open promise, clears draft on success, and keeps messages visible offline', async () => {
    let resolveSend: (() => void) | undefined;
    const onSendMessage = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <ChatConversationScreen
        status="ready"
        offline
        title="Engineering"
        messages={MESSAGES}
        onSendMessage={onSendMessage}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Hello team')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      '  Ship it  '
    );
    await fireEvent.press(getByTestId('chat-composer-send'));
    await fireEvent.press(getByTestId('chat-composer-send'));
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    expect(onSendMessage).toHaveBeenCalledWith('Ship it');

    await act(async () => {
      resolveSend?.();
      await Promise.resolve();
    });

    expect(getByTestId('chat-composer-input').props.value).toBe('');
  });

  it('preserves text typed for the next message while a send is in flight', async () => {
    let resolveSend!: () => void;
    const onSendMessage = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve;
        })
    );

    const { getByTestId } = await wrap(
      <ChatConversationScreen
        status="ready"
        title="Engineering"
        messages={MESSAGES}
        onSendMessage={onSendMessage}
      />
    );

    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'First message'
    );
    await fireEvent.press(getByTestId('chat-composer-send'));
    await fireEvent.changeText(
      getByTestId('chat-composer-input'),
      'Next message in progress'
    );

    await act(async () => {
      resolveSend();
      await Promise.resolve();
    });

    expect(getByTestId('chat-composer-input').props.value).toBe(
      'Next message in progress'
    );
  });
});
