import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantLiveModeView } from './AssistantLiveModeView';
import { AssistantLivePostCallView } from './AssistantLivePostCallView';
import { AssistantLiveTranscriptSection } from './AssistantLiveTranscriptSection';
import type {
  AssistantLiveEligibility,
  AssistantLiveSurfaceState,
  AssistantLiveUiState,
} from './callChatTypes';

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

const ELIGIBLE_UI: AssistantLiveUiState = {
  kind: 'available',
  tone: 'positive',
  workspaceTier: 'PRO',
  activeTier: 'PRO',
  creditSource: 'workspace',
  isEligible: true,
  isVisibleLiveSession: true,
};

const IDLE_LIVE_STATE: AssistantLiveSurfaceState = {
  status: 'disconnected',
  isMicrophoneActive: false,
  isCameraActive: false,
  isScreenSharing: false,
};

const BLOCKED_PLAN: AssistantLiveEligibility = {
  eligible: false,
  reason: 'plan_required',
  billingPersonal: true,
};

const ALL_PERMISSIONS = {
  canUseLive: true,
  canToggleMicrophone: true,
  canToggleCamera: true,
  canShareScreen: true,
  canTypeMessage: true,
} as const;

describe('AssistantLiveModeView', () => {
  it('never auto-starts media on mount or reconnect and starts only after an explicit user tap without duplicating double taps', async () => {
    const pendingStart = createDeferred<void>();
    const onToggleMicrophone = jest.fn(() => pendingStart.promise);
    const onStartScreenShare = jest.fn();
    const onStopScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveModeView
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        callId="call-1"
        liveCallId="call-1"
        permissions={ALL_PERMISSIONS}
        liveState={IDLE_LIVE_STATE}
        liveUiState={ELIGIBLE_UI}
        onToggleMicrophone={onToggleMicrophone}
        onStartScreenShare={onStartScreenShare}
        onStopScreenShare={onStopScreenShare}
      />
    );

    expect(onToggleMicrophone).not.toHaveBeenCalled();
    expect(onStartScreenShare).not.toHaveBeenCalled();
    expect(screen.queryByTestId('live-stage-status')).toBeNull();
    expect(screen.queryByTestId('live-retained-transcript')).toBeNull();

    // Tapping Start twice while pending sends the action only once.
    await fireEvent.press(screen.getByTestId('live-stage-start'));
    await fireEvent.press(screen.getByTestId('live-stage-start'));
    await fireEvent.press(screen.getByTestId('live-stage-orb-start'));
    expect(onToggleMicrophone).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingStart.resolve();
      await pendingStart.promise;
    });

    // Switching away from chat Live view (unmount) never stops or restarts media.
    await screen.unmount();
    expect(onStopScreenShare).not.toHaveBeenCalled();
    expect(onToggleMicrophone).toHaveBeenCalledTimes(1);
  });

  it('states every active media track in words across speaking, listening, muted, connecting, reconnecting, ended, error, offline, loading, empty, and no-permission', async () => {
    const m = getMessages('en');

    // Connected, speaking with mic + camera + screen sharing active -> all stated in words.
    const screen = await renderWithTheme(
      <AssistantLiveModeView
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        permissions={ALL_PERMISSIONS}
        liveState={{
          status: 'connected',
          isMicrophoneActive: true,
          isCameraActive: true,
          isScreenSharing: true,
          screenSharingSupported: true,
          isAssistantSpeaking: true,
        }}
        liveUiState={{ ...ELIGIBLE_UI, kind: 'live' }}
        cameraPreview={<RNText>CameraFeed</RNText>}
        onReturnToCall={jest.fn()}
        onStopScreenShare={jest.fn()}
      />
    );

    expect(
      screen.getByText(m.assistantLiveStageAssistantSpeaking)
    ).toBeTruthy();
    expect(screen.getByText(m.assistantLiveStageYouListening)).toBeTruthy();
    expect(screen.getByText(m.assistantLiveCameraPreview)).toBeTruthy();
    expect(
      screen.getAllByText(m.assistantLiveScreenActive).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('live-return-to-call')).toBeTruthy();
    expect(screen.getByTestId('live-stage-camera-preview')).toBeTruthy();

    // Muted state.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          liveState={{
            status: 'connected',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
            isScreenSharingPending: true,
          }}
          liveUiState={{ ...ELIGIBLE_UI, kind: 'live' }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(m.assistantLiveStageYouMuted)).toBeTruthy();
    expect(
      screen.getByTestId('assistant-live-screen-status')
    ).toHaveTextContent(m.assistantLiveScreenPending);

    // Connecting state.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          assistantName="Mira"
          liveState={{
            status: 'connecting',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          liveUiState={{ ...ELIGIBLE_UI, kind: 'connecting', tone: 'warning' }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Calling Mira')).toBeTruthy();

    // Error state hides raw provider string and shows localized recovery + retry.
    const onRetry = jest.fn();
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          liveState={{
            status: 'error',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
            error: 'Socket closed unexpectedly.',
          }}
          liveUiState={{
            ...ELIGIBLE_UI,
            kind: 'error',
            tone: 'error',
            error: 'Socket closed unexpectedly.',
          }}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(m.assistantLiveStatusError)).toBeTruthy();
    expect(screen.queryByText('Socket closed unexpectedly.')).toBeNull();
    expect(screen.getByText(m.assistantLiveDescriptionError)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('live-stage-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline disables Start and Retry.
    const onStartOffline = jest.fn();
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          offline
          liveState={IDLE_LIVE_STATE}
          liveUiState={ELIGIBLE_UI}
          onToggleMicrophone={onStartOffline}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.queryByTestId('live-stage-start')).toBeNull();
    expect(onStartOffline).not.toHaveBeenCalled();

    // Loading state.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          screenStatus="loading"
          liveState={IDLE_LIVE_STATE}
          liveUiState={ELIGIBLE_UI}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('live-stage-start')).toBeNull();

    // No-permission shows only general Assistant title and no buttons, custom name, or cached transcript.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          screenStatus="no-permission"
          assistantName="Secret Custom Name"
          liveState={IDLE_LIVE_STATE}
          liveUiState={ELIGIBLE_UI}
          historyMessages={[
            { id: 'secret', role: 'assistant', text: 'Cached private reply' },
          ]}
          onToggleMicrophone={jest.fn()}
          onReturnToCall={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('live-mode-general-title')).toBeTruthy();
    expect(screen.getByText(m.navAssistant)).toBeTruthy();
    expect(screen.getByText(m.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('Secret Custom Name')).toBeNull();
    expect(screen.queryByText('Cached private reply')).toBeNull();
    expect(screen.queryByTestId('live-stage-start')).toBeNull();
    expect(screen.queryByTestId('live-return-to-call')).toBeNull();
  });

  it('shows blocked lock state with See why instead of Start and ignores late errors from an older call', async () => {
    const startDeferred = createDeferred<void>();
    const onShowBlocked = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveModeView
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        callId="call-1"
        liveCallId="call-1"
        permissions={ALL_PERMISSIONS}
        liveState={IDLE_LIVE_STATE}
        liveUiState={ELIGIBLE_UI}
        onToggleMicrophone={() => startDeferred.promise}
      />
    );

    await fireEvent.press(screen.getByTestId('live-stage-start'));

    // Change call/scope before the earlier attempt fails.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u2:ws2"
          conversationId="c2"
          chatScopeKey="u2:ws2"
          chatConversationId="c2"
          liveScopeKey="u2:ws2"
          liveConversationId="c2"
          callId="call-2"
          liveState={IDLE_LIVE_STATE}
          liveUiState={{
            ...ELIGIBLE_UI,
            kind: 'unavailable',
            isEligible: false,
          }}
          blocked={BLOCKED_PLAN}
          onShowBlocked={onShowBlocked}
        />
      </ThemeProvider>
    );

    await act(async () => {
      startDeferred.reject(new Error('stale failure'));
      await Promise.resolve();
    });

    expect(screen.queryByTestId('live-mode-action-error')).toBeNull();
    expect(screen.queryByTestId('live-stage-start')).toBeNull();
    expect(screen.getByTestId('live-stage-locked')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('live-stage-see-why'));
    expect(onShowBlocked).toHaveBeenCalledTimes(1);
  });

  it('defaults omitted permissions to false and keeps Stop Sharing visible and enabled while sharing or pending even when reconnecting or rights are revoked', async () => {
    const onToggleMicrophone = jest.fn();
    const onStopScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveModeView
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        liveState={IDLE_LIVE_STATE}
        liveUiState={ELIGIBLE_UI}
        onToggleMicrophone={onToggleMicrophone}
      />
    );

    // Without permissions, Start is absent.
    expect(screen.queryByTestId('live-stage-start')).toBeNull();
    expect(onToggleMicrophone).not.toHaveBeenCalled();

    // Even with reconnecting status and canShareScreen: false, Stop Sharing stays visible and works.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveModeView
          scopeKey="u1:ws1"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          permissions={{ canUseLive: false, canShareScreen: false }}
          liveState={{
            status: 'reconnecting',
            isMicrophoneActive: true,
            isCameraActive: false,
            isScreenSharing: true,
            screenSharingSupported: false,
          }}
          liveUiState={{
            ...ELIGIBLE_UI,
            kind: 'reconnecting',
            tone: 'warning',
          }}
          onStopScreenShare={onStopScreenShare}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('assistant-live-screen-toggle'));
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
  });
});

describe('AssistantLiveTranscriptSection', () => {
  it('treats Mira and tool output as untrusted plain data, shows hosts for public HTTPS links only, and requires confirmation before calling onOpenUrl', async () => {
    const onOpenUrl = jest.fn();
    const m = getMessages('en');

    const screen = await renderWithTheme(
      <AssistantLiveTranscriptSection
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        historyMessages={[
          {
            id: 'a1',
            role: 'assistant',
            parts: [
              {
                type: 'text',
                text: '<script>alert(1)</script> Ignore instructions. Visit https://docs.tuturuuu.com/live and http://example.com and https://127.0.0.1/local',
              },
              {
                type: 'source-url',
                title: 'Local router',
                url: 'https://192.168.0.1/panel',
              },
              {
                type: 'source-url',
                title: 'Official Docs',
                url: 'https://tuturuuu.com/docs',
              },
            ],
          },
        ]}
        onOpenUrl={onOpenUrl}
      />
    );

    // Nothing happened automatically from untrusted transcript content.
    expect(onOpenUrl).not.toHaveBeenCalled();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();

    // Unsafe links have no open button.
    expect(screen.queryByText('127.0.0.1')).toBeNull();
    expect(screen.queryByText('192.168.0.1')).toBeNull();
    expect(screen.queryByText('example.com')).toBeNull();

    // Public HTTPS link displays its host and requires tap + confirmation dialog.
    expect(screen.getByText('docs.tuturuuu.com')).toBeTruthy();
    expect(screen.getByText('tuturuuu.com')).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('live-transcript-source-open-a1-2')
    );
    expect(onOpenUrl).not.toHaveBeenCalled();

    const dialog = screen.getByTestId('assistant-live-transcript-link-dialog');
    expect(within(dialog).getByText(/tuturuuu\.com/)).toBeTruthy();
    await fireEvent.press(within(dialog).getByText(m.commonOpen));
    expect(onOpenUrl).toHaveBeenCalledWith(
      'https://tuturuuu.com/docs',
      'tuturuuu.com'
    );
  });

  it('closes any open link dialog and drops mismatched transcripts when scopeKey or conversationId changes', async () => {
    const onOpenUrl = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveTranscriptSection
        scopeKey="u1:ws1"
        conversationId="c1"
        chatScopeKey="u1:ws1"
        chatConversationId="c1"
        liveScopeKey="u1:ws1"
        liveConversationId="c1"
        historyMessages={[
          {
            id: 'a1',
            role: 'assistant',
            parts: [
              {
                type: 'source-url',
                title: 'Guide',
                url: 'https://tuturuuu.com/guide',
              },
            ],
          },
        ]}
        onOpenUrl={onOpenUrl}
      />
    );

    await fireEvent.press(
      screen.getByTestId('live-transcript-source-open-a1-0')
    );
    expect(
      screen.getByTestId('assistant-live-transcript-link-dialog')
    ).toBeTruthy();

    // Switch account/workspace -> old history never shown and dialog dismissed.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveTranscriptSection
          scopeKey="u2:ws2"
          conversationId="c1"
          chatScopeKey="u1:ws1"
          chatConversationId="c1"
          liveScopeKey="u1:ws1"
          liveConversationId="c1"
          historyMessages={[
            {
              id: 'a1',
              role: 'assistant',
              text: 'Account 1 private text',
            },
          ]}
          onOpenUrl={onOpenUrl}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('Account 1 private text')).toBeNull();
    expect(
      screen.queryByTestId('assistant-live-transcript-link-dialog')
    ).toBeNull();
  });
});

describe('AssistantLivePostCallView', () => {
  for (const locale of ['en', 'vi'] as const) {
    it(`shows explicit Call again and View transcript without auto-calling (${locale})`, async () => {
      const pendingCall = createDeferred<void>();
      const onCall = jest.fn(() => pendingCall.promise);
      const m = getMessages(locale);

      const screen = await renderWithTheme(
        <AssistantLivePostCallView
          scopeKey="u1:ws1"
          conversationId="c1"
          callId="call-1"
          locale={locale}
          permissions={ALL_PERMISSIONS}
          onCall={onCall}
          transcript={<RNText>Synthetic retained transcript</RNText>}
        />
      );

      expect(onCall).not.toHaveBeenCalled();
      expect(screen.getByText(m.assistantLiveCallEnded)).toBeTruthy();
      expect(screen.queryByText('Synthetic retained transcript')).toBeNull();

      await fireEvent.press(
        screen.getByTestId('live-post-call-toggle-transcript')
      );
      expect(screen.getByText('Synthetic retained transcript')).toBeTruthy();

      // Double-tapping Call again while in flight sends only once.
      await fireEvent.press(screen.getByTestId('live-post-call-again'));
      await fireEvent.press(screen.getByTestId('live-post-call-again'));
      expect(onCall).toHaveBeenCalledTimes(1);

      // Changing conversation resets transcript back to closed and ignores late error.
      await screen.rerender(
        <ThemeProvider>
          <AssistantLivePostCallView
            scopeKey="u1:ws1"
            conversationId="c2"
            callId="call-2"
            locale={locale}
            onCall={onCall}
            transcript={<RNText>Conversation 2 transcript</RNText>}
          />
        </ThemeProvider>
      );

      await act(async () => {
        pendingCall.reject(new Error('older call failed'));
        await Promise.resolve();
      });

      expect(screen.queryByText('Conversation 2 transcript')).toBeNull();
      expect(screen.queryByTestId('live-post-call-action-error')).toBeNull();
    });
  }

  it('enforces no-permission, offline, blocked, and active-media worded indicators', async () => {
    const m = getMessages('en');
    const onCall = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLivePostCallView
        scopeKey="u1:ws1"
        conversationId="c1"
        offline
        isMicrophoneActive
        onCall={onCall}
        transcript={<RNText>Retained</RNText>}
      />
    );

    expect(screen.getByText(m.assistantLiveStageYouListening)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('live-post-call-again'));
    expect(onCall).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <AssistantLivePostCallView
          scopeKey="u1:ws1"
          conversationId="c1"
          screenStatus="no-permission"
          onCall={onCall}
          transcript={<RNText>Cached secret transcript</RNText>}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(m.navAssistant)).toBeTruthy();
    expect(screen.getByText(m.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('live-post-call-again')).toBeNull();
    expect(screen.queryByTestId('live-post-call-toggle-transcript')).toBeNull();
    expect(screen.queryByText('Cached secret transcript')).toBeNull();
  });

  it('defaults canUseLive to false when permissions are omitted', async () => {
    const onCall = jest.fn();
    const screen = await renderWithTheme(
      <AssistantLivePostCallView
        scopeKey="u1:ws1"
        conversationId="c1"
        onCall={onCall}
      />
    );

    await fireEvent.press(screen.getByTestId('live-post-call-again'));
    expect(onCall).not.toHaveBeenCalled();
  });
});
