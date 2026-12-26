import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DashboardScreen, type RecentChatItem } from './DashboardScreen';

const chats: RecentChatItem[] = [
  { id: 'c-1', title: 'Weekly planning', relativeTimeLabel: '2h ago' },
  { id: 'c-2', title: '', relativeTimeLabel: 'Yesterday' },
];

describe('DashboardScreen', () => {
  test('renders time-of-day greeting, submits prompt, fires quick actions, and opens recent chat', async () => {
    const onSubmitPrompt = jest.fn();
    const onQuickAction = jest.fn();
    const onOpenChat = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DashboardScreen
          status="ready"
          hourOfDay={14}
          firstName="Phuc"
          dateLabel="Friday, December 25"
          promptValue="Plan my afternoon"
          onPromptChange={jest.fn()}
          onSubmitPrompt={onSubmitPrompt}
          onQuickAction={onQuickAction}
          recentChats={chats}
          onOpenChat={onOpenChat}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Good afternoon, Phuc')).toBeOnTheScreen();
    expect(screen.getByText('Untitled chat')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('home-mira-send'));
    expect(onSubmitPrompt).toHaveBeenCalledWith('Plan my afternoon');

    await fireEvent.press(screen.getByTestId('home-quick-calendar'));
    expect(onQuickAction).toHaveBeenCalledWith(
      'Summarize my calendar for today'
    );

    await fireEvent.press(screen.getByTestId('home-recent-c-1'));
    expect(onOpenChat).toHaveBeenCalledWith(chats[0]);
  });

  test('keeps saved dashboard content visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <DashboardScreen
          status="ready"
          offline
          hourOfDay={9}
          firstName="Lan"
          dateLabel="Friday, December 25"
          promptValue=""
          onPromptChange={jest.fn()}
          onSubmitPrompt={jest.fn()}
          onQuickAction={jest.fn()}
          recentChats={chats}
          onOpenChat={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Good morning, Lan')).toBeOnTheScreen();
    expect(screen.getByText('Weekly planning')).toBeOnTheScreen();
  });

  test('locks prompt submission and quick actions while an async handoff is in flight', async () => {
    let resolveSubmit!: () => void;
    const onSubmitPrompt = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        })
    );
    const onQuickAction = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DashboardScreen
          status="ready"
          hourOfDay={10}
          firstName="An"
          dateLabel="Friday"
          promptValue="Draft agenda"
          onPromptChange={jest.fn()}
          onSubmitPrompt={onSubmitPrompt}
          onQuickAction={onQuickAction}
          recentChats={chats}
          onOpenChat={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('home-mira-send'));
    await fireEvent.press(screen.getByTestId('home-mira-send'));
    await fireEvent.press(screen.getByTestId('home-quick-calendar'));
    expect(onSubmitPrompt).toHaveBeenCalledTimes(1);
    expect(onQuickAction).not.toHaveBeenCalled();

    await act(async () => {
      resolveSubmit();
      await Promise.resolve();
    });
  });
});
