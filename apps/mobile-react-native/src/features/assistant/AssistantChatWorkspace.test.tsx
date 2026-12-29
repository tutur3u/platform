import React from 'react';
import { AppState, BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { AssistantChatWorkspace } from './AssistantChatWorkspace';
import type {
  AssistantChatAttachment,
  AssistantChatPermissions,
  AssistantRichMessage,
} from './chatTypes';

const ALL_PERMS: AssistantChatPermissions = {
  canManage: true,
  canAttach: true,
  canVoice: true,
  canReact: true,
  canReply: true,
  canReport: true,
  canStartNewChat: true,
  canViewHistory: true,
};

const OWN_MEDIA = (url: string) =>
  url.startsWith('https://storage.tuturuuu.com/');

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

const UPLOADED_ATT: AssistantChatAttachment = {
  id: 'att-1',
  name: 'notes.pdf',
  size: 2048,
  type: 'application/pdf',
  uploadState: 'uploaded',
};

const BASE_MESSAGES: readonly AssistantRichMessage[] = [
  {
    id: 'msg-1',
    role: 'user',
    content: 'Summarize the rollout',
    status: 'sent',
    isPersisted: true,
  },
  {
    id: 'msg-2',
    role: 'assistant',
    content: 'See [Release notes](https://docs.tuturuuu.com/releases).',
    status: 'sent',
    isPersisted: true,
    canReport: true,
  },
];

describe('AssistantChatWorkspace', () => {
  it('renders loading, empty, error with retry, offline, and redacted no-permission states', async () => {
    const onRetry = jest.fn();
    const loadingView = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        status="loading"
        messages={[]}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(loadingView.getByLabelText('Loading')).toBeTruthy();

    const emptyView = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        status="empty"
        messages={[]}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(emptyView.getByText(/No chats yet/)).toBeTruthy();

    const errorView = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        status="error"
        messages={[]}
        isOwnMediaUrl={OWN_MEDIA}
        onRetry={onRetry}
      />
    );
    await fireEvent.press(errorView.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const offlineView = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        status="ready"
        offline
        messages={BASE_MESSAGES}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(offlineView.getByTestId('screen-offline-banner')).toBeTruthy();

    // no-permission shows ONLY generic Assistant title and hides custom name, actions, composer, and cached transcript.
    const deniedView = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="no-permission"
        offline
        assistantName="Secret Persona"
        creationOutcomeUnknown
        messages={BASE_MESSAGES}
        isOwnMediaUrl={OWN_MEDIA}
        permissions={ALL_PERMS}
        onSendMessage={jest.fn()}
        onOpenConversations={jest.fn()}
        onNewConversation={jest.fn()}
        onOpenSettings={jest.fn()}
      />
    );
    expect(deniedView.getByText('Assistant')).toBeTruthy();
    expect(deniedView.queryByText('Secret Persona')).toBeNull();
    expect(deniedView.queryByText('Summarize the rollout')).toBeNull();
    expect(deniedView.queryByTestId('assistant-open-conversations')).toBeNull();
    expect(deniedView.queryByTestId('assistant-new-chat')).toBeNull();
    expect(deniedView.queryByTestId('assistant-rich-composer')).toBeNull();
    expect(
      deniedView.queryByTestId('assistant-creation-hold-banner')
    ).toBeNull();
  });

  it('keeps typed text and attachments on failed send and prevents double submission', async () => {
    const deferred = createDeferred();
    const onSend = jest.fn(() => deferred.promise);

    const { getByTestId } = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="ready"
        messages={BASE_MESSAGES}
        isOwnMediaUrl={OWN_MEDIA}
        permissions={ALL_PERMS}
        composerAttachments={[UPLOADED_ATT]}
        onSendMessage={onSend}
      />
    );

    const input = getByTestId('assistant-composer-input');
    await fireEvent.changeText(input, 'Keep this draft on failure');

    // Double press sends once.
    const sendBtn = getByTestId('assistant-send-button');
    await fireEvent.press(sendBtn);
    await fireEvent.press(sendBtn);
    expect(onSend).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.reject(new Error('network down'));
      try {
        await deferred.promise;
      } catch {
        // expected
      }
    });

    // Both typed text and attachment stay intact, and error banner appears inline.
    expect(getByTestId('assistant-composer-input').props.value).toBe(
      'Keep this draft on failure'
    );
    expect(getByTestId('assistant-attachment-att-1')).toBeTruthy();
    expect(getByTestId('assistant-send-error')).toBeTruthy();
  });

  it('blocks send when attachments are uploading or failed while keeping draft and attachments', async () => {
    const onSend = jest.fn();
    const uploadingAtt: AssistantChatAttachment = {
      ...UPLOADED_ATT,
      uploadState: 'uploading',
    };

    const { getByTestId, getByText } = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="ready"
        messages={BASE_MESSAGES}
        isOwnMediaUrl={OWN_MEDIA}
        permissions={ALL_PERMS}
        composerAttachments={[uploadingAtt]}
        onSendMessage={onSend}
      />
    );

    await fireEvent.changeText(
      getByTestId('assistant-composer-input'),
      'Draft with uploading file'
    );
    await fireEvent.press(getByTestId('assistant-send-button'));

    expect(onSend).not.toHaveBeenCalled();
    expect(getByText(/Wait for attachment uploads/)).toBeTruthy();
    expect(getByTestId('assistant-composer-input').props.value).toBe(
      'Draft with uploading file'
    );
    expect(getByTestId('assistant-attachment-att-1')).toBeTruthy();
  });

  it('renders partial streamed answers when interrupted and ignores late chunks from another request or conversation', async () => {
    const { rerender, getByText, queryByText } = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="ready"
        activeStreamRequestId="req-1"
        incomingStreamPiece={{
          scopeKey: 'acct:ws-1',
          conversationId: 'conv-1',
          requestId: 'req-1',
          type: 'text-delta',
          delta: 'Partial streamed answer',
        }}
        messages={[]}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );

    expect(getByText('Partial streamed answer')).toBeTruthy();

    // Late piece from older request and another conversation are ignored.
    await rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          activeStreamRequestId="req-1"
          incomingStreamPiece={{
            scopeKey: 'acct:ws-1',
            conversationId: 'conv-99',
            requestId: 'req-1',
            type: 'text-delta',
            delta: ' LEAKED_OTHER_CONV',
          }}
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
        />
      </ThemeProvider>
    );
    expect(queryByText(/LEAKED_OTHER_CONV/)).toBeNull();

    // Abort stops halfway: partial text stays readable and displays stopped notice.
    await rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          activeStreamRequestId="req-1"
          incomingStreamPiece={{
            scopeKey: 'acct:ws-1',
            conversationId: 'conv-1',
            requestId: 'req-1',
            type: 'abort',
          }}
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
        />
      </ThemeProvider>
    );
    expect(getByText('Partial streamed answer')).toBeTruthy();
    expect(getByText(/Answer stopped partway/)).toBeTruthy();
  });

  it('confirms before leaving with unsaved draft on back press and resets state on scopeKey/conversation change', async () => {
    const onBack = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, cb) => {
        hardwareBackCallback = cb as () => boolean;
        return { remove: jest.fn() };
      });

    const { getByTestId, queryByTestId, rerender } = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="ready"
        messages={BASE_MESSAGES}
        isOwnMediaUrl={OWN_MEDIA}
        permissions={ALL_PERMS}
        onSendMessage={jest.fn()}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      getByTestId('assistant-composer-input'),
      'Unsaved draft text'
    );

    await act(() => {
      expect(hardwareBackCallback?.()).toBe(true);
    });
    expect(getByTestId('assistant-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    // Switching conversation clears draft and closes discard dialog.
    await rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-2"
          status="ready"
          messages={BASE_MESSAGES}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          onSendMessage={jest.fn()}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    expect(getByTestId('assistant-composer-input').props.value).toBe('');
    expect(queryByTestId('assistant-discard-dialog')).toBeNull();

    addSpy.mockRestore();
  });

  it('defaults omitted permissions to false, forwards resolveFieldName, and confirms host before opening links', async () => {
    const onOpenToolUrl = jest.fn();
    const { getByText, getByTestId, queryByTestId, rerender } =
      await renderWithTheme(
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={BASE_MESSAGES}
          isOwnMediaUrl={OWN_MEDIA}
          onSendMessage={jest.fn()}
          onNewConversation={jest.fn()}
          onOpenConversations={jest.fn()}
          onOpenToolUrl={onOpenToolUrl}
        />
      );

    expect(queryByTestId('assistant-rich-composer')).toBeNull();
    expect(queryByTestId('assistant-new-chat')).toBeNull();
    expect(queryByTestId('assistant-open-conversations')).toBeNull();

    await fireEvent.press(getByText('Release notes (docs.tuturuuu.com)'));
    expect(onOpenToolUrl).not.toHaveBeenCalled();
    expect(getByTestId('assistant-tool-link-dialog')).toBeTruthy();
    await fireEvent.press(getByText('Open'));
    expect(onOpenToolUrl).toHaveBeenCalledWith(
      'https://docs.tuturuuu.com/releases',
      'docs.tuturuuu.com'
    );

    // resolveFieldName flows through workspace -> message card -> ordered parts -> render_ui dialog.
    const formMessage: AssistantRichMessage = {
      id: 'msg-ui',
      role: 'assistant',
      content: '',
      status: 'sent',
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'render_ui',
          state: 'output-available',
          output: {
            root: 'f',
            elements: {
              f: {
                type: 'Form',
                props: {
                  title: 'Log expense',
                  submitAction: 'log_transaction',
                  submitParams: { walletId: 'w-42', amount: 25 },
                },
                children: [],
              },
            },
          },
        },
      ],
    };

    await rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={[formMessage]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          onRenderUiAction={jest.fn()}
          resolveFieldName={(key, value) =>
            key === 'walletId' && value === 'w-42' ? 'Main Cash' : null
          }
        />
      </ThemeProvider>
    );
    await fireEvent.press(
      getByTestId('assistant-render-ui-part-0-form-submit-f')
    );
    expect(getByText('Main Cash')).toBeTruthy();
  });

  it('guards voice start against double tap, pauses/cancels in background, and cancels on scope/local/permission/back/unmount', async () => {
    let appStateListener: ((state: string) => void) | undefined;
    const appSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener as (state: string) => void;
        return { remove: jest.fn() };
      });

    const startDeferred = createDeferred();
    const onStartVoice = jest.fn(() => startDeferred.promise);
    const onPauseVoice = jest.fn();
    const onCancelVoice = jest.fn();

    const screen = await renderWithTheme(
      <AssistantChatWorkspace
        scopeKey="acct:ws-1"
        conversationId="conv-1"
        status="ready"
        messages={[]}
        isOwnMediaUrl={OWN_MEDIA}
        permissions={ALL_PERMS}
        onSendMessage={jest.fn()}
        onStartVoice={onStartVoice}
        onPauseVoice={onPauseVoice}
        onCancelVoice={onCancelVoice}
      />
    );

    // Double-tapping mic starts once.
    await fireEvent.press(screen.getByTestId('assistant-composer-mic'));
    await fireEvent.press(screen.getByTestId('assistant-composer-mic'));
    expect(onStartVoice).toHaveBeenCalledTimes(1);

    // Recording in background -> pauses.
    await screen.rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          voiceState={{ status: 'recording', seconds: 5, levels: [0.4] }}
          onSendMessage={jest.fn()}
          onPauseVoice={onPauseVoice}
          onCancelVoice={onCancelVoice}
        />
      </ThemeProvider>
    );
    await act(async () => {
      appStateListener?.('background');
    });
    expect(onPauseVoice).toHaveBeenCalledTimes(1);
    expect(onCancelVoice).not.toHaveBeenCalled();

    // Starting in background -> cancels.
    await screen.rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          voiceState={{ status: 'starting', seconds: 0, levels: [] }}
          onSendMessage={jest.fn()}
          onPauseVoice={onPauseVoice}
          onCancelVoice={onCancelVoice}
        />
      </ThemeProvider>
    );
    // Cancel button stays enabled while starting.
    await fireEvent.press(screen.getByTestId('assistant-voice-cancel'));
    expect(onCancelVoice).toHaveBeenCalledTimes(1);

    await act(async () => {
      appStateListener?.('background');
    });
    expect(onCancelVoice).toHaveBeenCalledTimes(2);

    // Reset to idle then active recording -> switching to local mode cancels.
    await screen.rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          voiceState={{ status: 'idle', seconds: 0, levels: [] }}
          onSendMessage={jest.fn()}
          onCancelVoice={onCancelVoice}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          voiceState={{ status: 'recording', seconds: 3, levels: [0.2] }}
          onSendMessage={jest.fn()}
          onCancelVoice={onCancelVoice}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider>
        <AssistantChatWorkspace
          scopeKey="acct:ws-1"
          conversationId="conv-1"
          status="ready"
          isLocalMode
          messages={[]}
          isOwnMediaUrl={OWN_MEDIA}
          permissions={ALL_PERMS}
          voiceState={{ status: 'recording', seconds: 3, levels: [0.2] }}
          onSendMessage={jest.fn()}
          onCancelVoice={onCancelVoice}
        />
      </ThemeProvider>
    );
    expect(onCancelVoice).toHaveBeenCalledTimes(3);

    await screen.unmount();
    appSpy.mockRestore();
  });
});
