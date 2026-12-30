import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantConversationScreen } from './AssistantConversationScreen';
import type {
  AssistantMessageItem,
  AssistantModelOption,
  AssistantStarterPrompt,
} from './types';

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

const MODELS: readonly AssistantModelOption[] = [
  { id: 'm-fast', label: 'Flash', provider: 'Google' },
  { id: 'm-pro', label: 'Pro', provider: 'Google' },
];

const STARTERS: readonly AssistantStarterPrompt[] = [
  {
    id: 's-1',
    title: 'Day plan',
    caption: 'Organize today',
    prompt: 'Plan my day',
  },
];

const MESSAGES: readonly AssistantMessageItem[] = [
  {
    id: 'msg-1',
    role: 'user',
    content: 'Check my tasks',
    status: 'sent',
    createdAtLabel: '10:00',
  },
  {
    id: 'msg-2',
    role: 'assistant',
    content: 'You have 3 open tasks.',
    status: 'sent',
    thinkingText: 'Queried active workspace board',
    canReport: true,
    toolSteps: [
      {
        id: 't-safe',
        label: 'Read tasks',
        status: 'done',
        summary: '3 tasks found',
        detailText: 'Board: Engineering',
        resultUrl: 'https://tuturuuu.com/tasks',
      },
      {
        id: 't-http',
        label: 'Plain http link',
        status: 'done',
        resultUrl: 'http://tuturuuu.com/tasks',
      },
      {
        id: 't-js',
        label: 'Unsafe scheme',
        status: 'failed',
        resultUrl: 'javascript:alert(1)',
      },
      {
        id: 't-lan',
        label: 'LAN address',
        status: 'done',
        resultUrl: 'https://192.168.1.1/router',
      },
      {
        id: 't-ipv6-loopback',
        label: 'IPv6 loopback',
        status: 'done',
        resultUrl: 'https://[::1]/admin',
      },
      {
        id: 't-ipv6-linklocal',
        label: 'IPv6 link-local',
        status: 'done',
        resultUrl: 'https://[fe80::1]/status',
      },
      {
        id: 't-ipv6-mapped',
        label: 'IPv4-mapped IPv6',
        status: 'done',
        resultUrl: 'https://[::ffff:127.0.0.1]/',
      },
      {
        id: 't-local-name',
        label: 'Local hostname',
        status: 'done',
        resultUrl: 'https://printer.local/jobs',
      },
    ],
  },
  {
    id: 'msg-3',
    role: 'assistant',
    content: '',
    status: 'denied',
    denialMessage: 'Out of AI credits',
  },
  {
    id: 'msg-4',
    role: 'assistant',
    content: 'Working on summary',
    status: 'streaming',
  },
];

describe('AssistantConversationScreen', () => {
  it('renders valid tokens, formatted streaming label, Reply label, and shows tool host before opening safe https links', async () => {
    const en = getMessages('en');
    const onOpenToolUrl = jest.fn();
    const onRetryMessage = jest.fn();

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        conversationId="c-1"
        status="ready"
        assistantName="Nova"
        messages={MESSAGES}
        models={MODELS}
        defaultModelId="m-fast"
        onOpenToolUrl={onOpenToolUrl}
        onRetryMessage={onRetryMessage}
      />
    );

    expect(
      screen.getByText(
        formatMessage(en.assistantReplying, { name: 'Nova' }, 'en')
      )
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('assistant-reply-msg-2')).getByText(
        en.assistantReplyMessageAction
      )
    ).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('assistant-thinking-toggle-msg-2')
    );
    expect(screen.getByText('Queried active workspace board')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('assistant-tool-toggle-t-safe'));
    expect(screen.getByText('Board: Engineering')).toBeTruthy();

    expect(screen.getByTestId('assistant-tool-host-t-safe')).toBeTruthy();
    expect(screen.getByText('tuturuuu.com')).toBeTruthy();

    // Non-https, private IPv4, IPv6 local, and local names must not render links.
    expect(screen.queryByTestId('assistant-tool-link-t-http')).toBeNull();
    expect(screen.queryByTestId('assistant-tool-link-t-js')).toBeNull();
    expect(screen.queryByTestId('assistant-tool-link-t-lan')).toBeNull();
    expect(
      screen.queryByTestId('assistant-tool-link-t-ipv6-loopback')
    ).toBeNull();
    expect(
      screen.queryByTestId('assistant-tool-link-t-ipv6-linklocal')
    ).toBeNull();
    expect(
      screen.queryByTestId('assistant-tool-link-t-ipv6-mapped')
    ).toBeNull();
    expect(screen.queryByTestId('assistant-tool-link-t-local-name')).toBeNull();

    // Host must be shown in confirmation dialog before onOpenToolUrl runs.
    await fireEvent.press(screen.getByTestId('assistant-tool-link-t-safe'));
    expect(onOpenToolUrl).not.toHaveBeenCalled();
    const linkDialog = screen.getByTestId('assistant-tool-link-dialog');
    expect(
      within(linkDialog).getByText(
        formatMessage(
          en.assistantToolLinkConfirmDescription,
          { host: 'tuturuuu.com' },
          'en'
        )
      )
    ).toBeTruthy();

    await fireEvent.press(within(linkDialog).getByText(en.commonCancel));
    expect(onOpenToolUrl).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('assistant-tool-link-t-safe'));
    await fireEvent.press(
      within(screen.getByTestId('assistant-tool-link-dialog')).getByText(
        en.commonOpen
      )
    );
    expect(onOpenToolUrl).toHaveBeenCalledWith('https://tuturuuu.com/tasks');

    await fireEvent.press(screen.getByTestId('assistant-retry-msg-3'));
    expect(onRetryMessage).toHaveBeenCalledWith('msg-3');
  });

  it('resets draft, reply, report sheet, and link dialog on scopeKey change and on conversationId change', async () => {
    const sendDeferred = createDeferred<void>();
    const onSendMessage = jest.fn(() => sendDeferred.promise);

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        conversationId="c-1"
        status="ready"
        messages={MESSAGES}
        models={MODELS}
        defaultModelId="m-fast"
        onSendMessage={onSendMessage}
        onReportMessage={jest.fn()}
        onOpenToolUrl={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('assistant-composer-input'),
      'Unsent prompt'
    );
    await fireEvent.press(screen.getByTestId('assistant-reply-msg-2'));
    expect(screen.getByTestId('assistant-reply-banner')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-report-msg-2'));
    expect(screen.getByTestId('assistant-report-sheet')).toBeTruthy();

    // Switching conversation in the same workspace clears draft, reply, and report.
    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          conversationId="c-2"
          status="ready"
          messages={MESSAGES}
          models={MODELS}
          defaultModelId="m-fast"
          onSendMessage={onSendMessage}
          onReportMessage={jest.fn()}
          onOpenToolUrl={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('assistant-composer-input').props.value).toBe('');
    expect(screen.queryByTestId('assistant-reply-banner')).toBeNull();
    expect(screen.queryByTestId('assistant-report-sheet')).toBeNull();

    // Start an async send, open tool link dialog, then switch scopeKey; late rejection must be ignored.
    await fireEvent.changeText(
      screen.getByTestId('assistant-composer-input'),
      'In-flight prompt'
    );
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    await fireEvent.press(screen.getByTestId('assistant-tool-link-t-safe'));
    expect(screen.getByTestId('assistant-tool-link-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u2:ws2"
          conversationId="c-3"
          status="ready"
          messages={MESSAGES}
          models={MODELS}
          defaultModelId="m-fast"
          onSendMessage={onSendMessage}
          onReportMessage={jest.fn()}
          onOpenToolUrl={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('assistant-composer-input').props.value).toBe('');
    expect(screen.queryByTestId('assistant-tool-link-dialog')).toBeNull();

    await act(async () => {
      sendDeferred.reject(new Error('late failure'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('assistant-send-error')).toBeNull();
  });

  it('preserves typing during in-flight send, prevents double-send, keeps chosen model, and shows error on failure', async () => {
    const firstSend = createDeferred<void>();
    const secondSend = createDeferred<void>();
    const onSendMessage = jest
      .fn()
      .mockReturnValueOnce(firstSend.promise)
      .mockReturnValueOnce(secondSend.promise);

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        conversationId="c-1"
        status="ready"
        messages={MESSAGES}
        models={MODELS}
        defaultModelId={null}
        onSendMessage={onSendMessage}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-model-select'));
    await fireEvent.press(screen.getByText('Pro'));

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          conversationId="c-1"
          status="ready"
          messages={MESSAGES}
          models={MODELS}
          defaultModelId="m-fast"
          onSendMessage={onSendMessage}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('assistant-composer-input'),
      'Summarize'
    );
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    expect(onSendMessage).toHaveBeenCalledWith({
      text: 'Summarize',
      modelId: 'm-pro',
      replyToId: null,
    });

    // Type new text while first send is still in flight; resolving must preserve it.
    await fireEvent.changeText(
      screen.getByTestId('assistant-composer-input'),
      'Follow-up question'
    );
    await act(async () => {
      firstSend.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('assistant-composer-input').props.value).toBe(
      'Follow-up question'
    );

    // Failed send shows error where the user is and keeps what they typed.
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    await act(async () => {
      secondSend.reject(new Error('server error'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('assistant-send-error')).toBeTruthy();
    expect(screen.getByTestId('assistant-composer-input').props.value).toBe(
      'Follow-up question'
    );
  });

  it('blocks send and retry during creationOutcomeUnknown hold and cloud offline, but allows offline local mode', async () => {
    const onSendMessage = jest.fn();
    const onRetryMessage = jest.fn();

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        status="ready"
        creationOutcomeUnknown
        messages={MESSAGES}
        onSendMessage={onSendMessage}
        onRetryMessage={onRetryMessage}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('assistant-composer-input'),
      'Should not send'
    );
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    await fireEvent.press(screen.getByTestId('assistant-retry-msg-3'));
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(onRetryMessage).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          isLocalMode={false}
          messages={MESSAGES}
          onSendMessage={onSendMessage}
          onRetryMessage={onRetryMessage}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    await fireEvent.press(screen.getByTestId('assistant-retry-msg-3'));
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(onRetryMessage).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="ready"
          offline
          isLocalMode
          messages={MESSAGES}
          onSendMessage={onSendMessage}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('assistant-send-button'));
    expect(onSendMessage).toHaveBeenCalledTimes(1);
  });

  it('locks report sheet while submitting, requires a reason, shows inline error, and asks before discarding details', async () => {
    const en = getMessages('en');
    const reportDeferred = createDeferred<void>();
    const onReportMessage = jest.fn(() => reportDeferred.promise);

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        conversationId="c-1"
        status="ready"
        messages={MESSAGES}
        onReportMessage={onReportMessage}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-report-msg-2'));
    const submitButton = screen.getByTestId('assistant-report-submit');
    expect(submitButton.props.accessibilityState?.disabled).toBe(true);

    await fireEvent.press(screen.getByTestId('assistant-report-reason-select'));
    await fireEvent.press(screen.getByText(en.miraReportReasonHarmful));
    await fireEvent.changeText(
      screen.getByTestId('assistant-report-details-input'),
      'Unsafe suggestion'
    );

    await fireEvent.press(screen.getByTestId('assistant-report-submit'));
    expect(onReportMessage).toHaveBeenCalledTimes(1);

    // Mid-submit: close button must be disabled and sheet must stay open.
    const closeButtons = screen.getAllByLabelText(en.commonClose);
    for (const btn of closeButtons) {
      await fireEvent.press(btn);
    }
    expect(screen.getByTestId('assistant-report-sheet')).toBeTruthy();

    // Rejection displays error inside the sheet and preserves typed details.
    await act(async () => {
      reportDeferred.reject(new Error('rate limited'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('assistant-report-error')).toBeTruthy();
    expect(
      screen.getByTestId('assistant-report-details-input').props.value
    ).toBe('Unsafe suggestion');

    // Closing with unsaved details prompts before discarding.
    const sheetClose = within(
      screen.getByTestId('assistant-report-sheet')
    ).getByLabelText(en.commonClose);
    await fireEvent.press(sheetClose);
    expect(screen.getByTestId('assistant-report-discard-dialog')).toBeTruthy();
    await fireEvent.press(
      within(screen.getByTestId('assistant-report-discard-dialog')).getByText(
        en.officeDiscard
      )
    );
    expect(screen.queryByTestId('assistant-report-sheet')).toBeNull();
  });

  it('asks before leaving with unsaved draft on back button and Android hardware back', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, cb) => {
        hardwareBackCallback = cb as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const screen = await renderWithTheme(
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="ready"
          messages={[]}
          starterPrompts={STARTERS}
          onSendMessage={jest.fn()}
          onBack={onBack}
        />
      );

      // Empty greeting renders cleanly with valid heading variant.
      expect(
        screen.getByText(
          formatMessage(en.assistantEmptyGreeting, { name: 'Mira' }, 'en')
        )
      ).toBeTruthy();

      await fireEvent.press(screen.getByTestId('assistant-starter-s-1'));
      expect(screen.getByTestId('assistant-composer-input').props.value).toBe(
        'Plan my day'
      );

      await fireEvent.press(screen.getByLabelText(en.navBack));
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('assistant-discard-dialog')).toBeTruthy();
      await fireEvent.press(
        within(screen.getByTestId('assistant-discard-dialog')).getByText(
          en.commonCancel
        )
      );

      await act(async () => {
        const handled = hardwareBackCallback?.();
        expect(handled).toBe(true);
      });
      expect(screen.getByTestId('assistant-discard-dialog')).toBeTruthy();

      await fireEvent.press(
        within(screen.getByTestId('assistant-discard-dialog')).getByText(
          en.officeDiscard
        )
      );
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      backSpy.mockRestore();
    }
  });

  it('hides custom name, header buttons, composer, and cached transcript on no-permission, and supports vi offline', async () => {
    const en = getMessages('en');
    const vi = getMessages('vi');

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        canManage
        assistantName="Secret Workspace Bot"
        messages={MESSAGES}
        onSendMessage={jest.fn()}
        onNewConversation={jest.fn()}
        onOpenConversations={jest.fn()}
        onOpenSettings={jest.fn()}
      />
    );

    expect(screen.getByText(en.navAssistant)).toBeTruthy();
    expect(screen.queryByText('Secret Workspace Bot')).toBeNull();
    expect(screen.queryByTestId('assistant-open-conversations')).toBeNull();
    expect(screen.queryByTestId('assistant-new-chat')).toBeNull();
    expect(screen.queryByTestId('assistant-open-settings')).toBeNull();
    expect(screen.queryByTestId('assistant-composer-dock')).toBeNull();
    expect(screen.queryByText('You have 3 open tasks.')).toBeNull();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          canManage={false}
          messages={MESSAGES}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByText(vi.screenOfflineTitle)).toBeTruthy();
    expect(screen.getByText('You have 3 open tasks.')).toBeTruthy();
    expect(screen.queryByTestId('assistant-composer-dock')).toBeNull();
  });

  it('renders loading, empty, error with retry, and full offline states', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <AssistantConversationScreen
        scopeKey="u1:ws1"
        status="loading"
        messages={[]}
        onNewConversation={jest.fn()}
      />
    );
    expect(
      screen.getByTestId('assistant-new-chat').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="empty"
          messages={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantHistoryEmpty)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="error"
          messages={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <AssistantConversationScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          messages={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.screenOfflineTitle)).toBeTruthy();
  });
});
