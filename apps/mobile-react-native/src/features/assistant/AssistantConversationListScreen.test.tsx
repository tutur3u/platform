import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantConversationListScreen } from './AssistantConversationListScreen';
import type { AssistantConversationSummary } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SAMPLE_CONVERSATIONS: readonly AssistantConversationSummary[] = [
  {
    id: 'c-1',
    title: 'Sprint planning',
    preview: 'Review Q4 milestones',
    updatedAtLabel: '10:00 AM',
    group: 'today',
    isActive: true,
    canArchive: true,
  },
  {
    id: 'c-2',
    title: 'Design notes',
    preview: 'Typography scale',
    updatedAtLabel: 'Mon',
    group: 'thisWeek',
    isActive: false,
    canArchive: true,
  },
];

describe('AssistantConversationListScreen', () => {
  it('filters conversations, clears search and archive dialog on scopeKey change, and ignores late archive errors', async () => {
    const en = getMessages('en');
    const deferred = createDeferred<void>();
    const onArchiveConversation = jest.fn(() => deferred.promise);

    const screen = await renderWithTheme(
      <AssistantConversationListScreen
        scopeKey="u1:ws1"
        status="ready"
        conversations={SAMPLE_CONVERSATIONS}
        onSelectConversation={jest.fn()}
        onNewConversation={jest.fn()}
        onArchiveConversation={onArchiveConversation}
      />
    );

    expect(screen.getByTestId('assistant-conv-row-c-1')).toBeTruthy();
    await fireEvent.changeText(
      screen.getByTestId('assistant-conversations-search'),
      'Design'
    );
    expect(screen.queryByTestId('assistant-conv-row-c-1')).toBeNull();
    expect(screen.getByTestId('assistant-conv-row-c-2')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('assistant-conv-archive-c-2'));
    const dialog = screen.getByTestId('assistant-conv-archive-dialog');
    await fireEvent.press(
      within(dialog).getByText(en.assistantArchiveConversation)
    );
    expect(onArchiveConversation).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationListScreen
          scopeKey="u1:ws2"
          status="ready"
          conversations={SAMPLE_CONVERSATIONS}
          onSelectConversation={jest.fn()}
          onNewConversation={jest.fn()}
          onArchiveConversation={onArchiveConversation}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('assistant-conversations-search').props.value
    ).toBe('');
    expect(screen.queryByTestId('assistant-conv-archive-dialog')).toBeNull();

    await act(async () => {
      deferred.reject(new Error('network'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('assistant-conv-archive-error')).toBeNull();
  });

  it('prevents duplicate archive submits and shows failure error inside the dialog', async () => {
    const en = getMessages('en');
    const deferred = createDeferred<void>();
    const onArchiveConversation = jest.fn(() => deferred.promise);

    const screen = await renderWithTheme(
      <AssistantConversationListScreen
        scopeKey="u1:ws1"
        status="ready"
        conversations={SAMPLE_CONVERSATIONS}
        onSelectConversation={jest.fn()}
        onArchiveConversation={onArchiveConversation}
      />
    );

    expect(screen.queryByTestId('assistant-conv-archive-c-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('assistant-conv-archive-c-2'));
    const confirmBtn = within(
      screen.getByTestId('assistant-conv-archive-dialog')
    ).getByText(en.assistantArchiveConversation);

    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onArchiveConversation).toHaveBeenCalledTimes(1);
    expect(onArchiveConversation).toHaveBeenCalledWith('c-2');

    await act(async () => {
      deferred.reject(new Error('failed'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('assistant-conv-archive-dialog')).toBeTruthy();
    expect(screen.getByTestId('assistant-conv-archive-error')).toBeTruthy();
  });

  it('hides header actions and cached rows on no-permission even with canManage and offline', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <AssistantConversationListScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        canManage
        conversations={SAMPLE_CONVERSATIONS}
        onSelectConversation={jest.fn()}
        onNewConversation={jest.fn()}
        onArchiveConversation={jest.fn()}
      />
    );

    expect(screen.getByText(en.assistantConversationsTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('assistant-conversations-new')).toBeNull();
    expect(screen.queryByTestId('assistant-conv-row-c-1')).toBeNull();
    expect(screen.queryByText('Sprint planning')).toBeNull();
  });

  it('supports loading, empty, error with retry, offline cached, and vi locale states', async () => {
    const vi = getMessages('vi');
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <AssistantConversationListScreen
        scopeKey="u1:ws1"
        status="loading"
        locale="vi"
        conversations={[]}
        onSelectConversation={jest.fn()}
        onNewConversation={jest.fn()}
        onRetry={onRetry}
      />
    );
    expect(
      screen.getByTestId('assistant-conversations-new').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationListScreen
          scopeKey="u1:ws1"
          status="empty"
          locale="vi"
          conversations={[]}
          onSelectConversation={jest.fn()}
          onNewConversation={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(vi.assistantHistoryEmpty)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationListScreen
          scopeKey="u1:ws1"
          status="error"
          locale="vi"
          conversations={[]}
          onSelectConversation={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(vi.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationListScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          canManage={false}
          conversations={SAMPLE_CONVERSATIONS}
          onSelectConversation={jest.fn()}
          onNewConversation={jest.fn()}
          onArchiveConversation={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('assistant-conv-row-c-2')).toBeTruthy();
    expect(screen.queryByTestId('assistant-conversations-new')).toBeNull();
    expect(screen.queryByTestId('assistant-conv-archive-c-2')).toBeNull();
  });
});
