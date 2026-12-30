import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  AssistantLiveCallScreen,
  type AssistantLiveCallScreenProps,
} from './AssistantLiveCallScreen';
import {
  deriveLiveCallPhase,
  isLiveEligibilityBlocked,
  type AssistantLiveUiState,
} from './callTypes';
import { useLiveCallMediaLifecycle } from './useLiveCallMediaLifecycle';

type HostedLiveCallProps = Omit<
  AssistantLiveCallScreenProps,
  'mediaLifecycle'
> & {
  showFullScreen?: boolean;
  onStartMicrophone?: () => void | Promise<void>;
  onStopMicrophone?: () => void | Promise<void>;
  onStartCamera?: () => void | Promise<void>;
  onStopCamera?: () => void | Promise<void>;
  onStartScreenShare?: () => void | Promise<void>;
  onStopScreenShare?: () => void | Promise<void>;
  onEndCall?: () => void | Promise<void>;
  onCallAgain?: () => void | Promise<void>;
};

function HostedLiveCall({
  showFullScreen = true,
  onStartMicrophone,
  onStopMicrophone,
  onStartCamera,
  onStopCamera,
  onStartScreenShare,
  onStopScreenShare,
  onEndCall,
  onCallAgain,
  ...screenProps
}: HostedLiveCallProps) {
  const phase = deriveLiveCallPhase(
    screenProps.connectionStatus,
    screenProps.awaitingStart ?? false
  );
  const mediaLifecycle = useLiveCallMediaLifecycle({
    scopeKey: screenProps.scopeKey,
    conversationId: screenProps.conversationId ?? null,
    screenStatus: screenProps.screenStatus ?? 'ready',
    connectionStatus: screenProps.connectionStatus,
    phase,
    offline: screenProps.offline ?? false,
    locale: screenProps.locale ?? 'en',
    isMicrophoneActive: screenProps.isMicrophoneActive ?? false,
    isCameraActive: screenProps.isCameraActive ?? false,
    isScreenActive: Boolean(
      screenProps.isScreenSharing || screenProps.isScreenSharingPending
    ),
    screenShareRequiresMicrophone:
      screenProps.screenShareRequiresMicrophone ?? false,
    blocked: isLiveEligibilityBlocked(screenProps.blocked ?? null),
    onStartMicrophone,
    onStopMicrophone,
    onStartCamera,
    onStopCamera,
    onStartScreenShare,
    onStopScreenShare,
    onEndCall,
    onCallAgain,
    onRetry: screenProps.onRetry,
  });

  if (!showFullScreen) return null;
  return (
    <AssistantLiveCallScreen {...screenProps} mediaLifecycle={mediaLifecycle} />
  );
}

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

const INFO_UI_STATE: AssistantLiveUiState = {
  kind: 'live',
  tone: 'positive',
  workspaceTier: 'PRO',
  activeTier: 'PRO',
  creditSource: 'workspace',
  isEligible: true,
  isVisibleLiveSession: true,
};

beforeEach(() => {
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AssistantLiveCallScreen media lifecycle', () => {
  it('never auto-starts media on mount, reconnect, or foreground return; stops call on background but not inactive', async () => {
    const onStartMicrophone = jest.fn();
    const onStartCamera = jest.fn();
    const onStartScreenShare = jest.fn();
    const onStopMicrophone = jest.fn();
    const onStopCamera = jest.fn();
    const onStopScreenShare = jest.fn();
    const onEndCall = jest.fn();

    let appStateListener: ((state: string) => void) | undefined;
    const addSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener as (state: string) => void;
        return { remove: jest.fn() };
      });

    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive={false}
        isCameraActive={false}
        isScreenSharing={false}
        screenSharingSupported
        onStartMicrophone={onStartMicrophone}
        onStopMicrophone={onStopMicrophone}
        onStartCamera={onStartCamera}
        onStopCamera={onStopCamera}
        onStartScreenShare={onStartScreenShare}
        onStopScreenShare={onStopScreenShare}
        onEndCall={onEndCall}
      />
    );

    expect(onStartMicrophone).not.toHaveBeenCalled();
    expect(onStartCamera).not.toHaveBeenCalled();
    expect(onStartScreenShare).not.toHaveBeenCalled();

    // App inactive alone (Control Center, permission dialog, screen picker) does not end the call.
    await screen.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c1"
          connectionStatus="connected"
          isMicrophoneActive
          isCameraActive={false}
          isScreenSharing
          screenSharingSupported
          onStartMicrophone={onStartMicrophone}
          onStopMicrophone={onStopMicrophone}
          onStartCamera={onStartCamera}
          onStopCamera={onStopCamera}
          onStartScreenShare={onStartScreenShare}
          onStopScreenShare={onStopScreenShare}
          onEndCall={onEndCall}
        />
      </ThemeProvider>
    );
    await act(async () => {
      appStateListener?.('inactive');
    });
    expect(onStopMicrophone).not.toHaveBeenCalled();
    expect(onStopScreenShare).not.toHaveBeenCalled();
    expect(onEndCall).not.toHaveBeenCalled();

    // Moving to background ends the call and stops all active media once.
    await act(async () => {
      appStateListener?.('background');
    });
    expect(onStopMicrophone).toHaveBeenCalledTimes(1);
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
    expect(onEndCall).toHaveBeenCalledTimes(1);

    // Returning to active never auto-starts anything.
    await act(async () => {
      appStateListener?.('active');
    });
    expect(onStartMicrophone).not.toHaveBeenCalled();
    expect(onStartCamera).not.toHaveBeenCalled();
    expect(onStartScreenShare).not.toHaveBeenCalled();

    // Explicit user taps start each media track (screen share requires privacy confirmation).
    await screen.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c2"
          connectionStatus="connected"
          isMicrophoneActive={false}
          isCameraActive={false}
          isScreenSharing={false}
          screenSharingSupported
          onStartMicrophone={onStartMicrophone}
          onStartCamera={onStartCamera}
          onStartScreenShare={onStartScreenShare}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('assistant-live-call-mic'));
    expect(onStartMicrophone).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('assistant-live-call-camera'));
    expect(onStartCamera).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('assistant-live-screen-toggle'));
    expect(onStartScreenShare).not.toHaveBeenCalled();
    const privacyDialog = screen.getByTestId(
      'assistant-live-screen-privacy-dialog'
    );
    await fireEvent.press(
      within(privacyDialog).getByRole('button', {
        name: getMessages('en').assistantLiveShareScreen,
      })
    );
    expect(onStartScreenShare).toHaveBeenCalledTimes(1);

    addSpy.mockRestore();
  });

  it('stops screen sharing on reconnecting while keeping Stop Sharing visible and enabled whenever sharing or pending', async () => {
    const onStopScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isScreenSharing
        screenSharingSupported
        onStopScreenShare={onStopScreenShare}
      />
    );

    await screen.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c1"
          connectionStatus="reconnecting"
          isMicrophoneActive
          isScreenSharing
          screenSharingSupported={false}
          onStopScreenShare={onStopScreenShare}
        />
      </ThemeProvider>
    );

    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
    // Stop Sharing stays rendered even during reconnecting and even if screenSharingSupported is false.
    expect(screen.getByTestId('assistant-live-screen-toggle')).toBeTruthy();
  });

  it('prevents concurrent camera and screen sharing starts and stops late starts immediately', async () => {
    const camStart = createDeferred<void>();
    const onStartCamera = jest.fn(() => camStart.promise);
    const onStopCamera = jest.fn();
    const onStartScreenShare = jest.fn();
    const onStopScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        screenSharingSupported
        onStartCamera={onStartCamera}
        onStopCamera={onStopCamera}
        onStartScreenShare={onStartScreenShare}
        onStopScreenShare={onStopScreenShare}
      />
    );

    // Start camera (still pending).
    await fireEvent.press(screen.getByTestId('assistant-live-call-camera'));
    expect(onStartCamera).toHaveBeenCalledTimes(1);

    // Start screen share before camera finishes -> stops pending camera first, then starts screen share.
    await fireEvent.press(screen.getByTestId('assistant-live-screen-toggle'));
    const privacyDialog = screen.getByTestId(
      'assistant-live-screen-privacy-dialog'
    );
    await fireEvent.press(
      within(privacyDialog).getByRole('button', {
        name: getMessages('en').assistantLiveShareScreen,
      })
    );
    expect(onStopCamera).toHaveBeenCalledTimes(1);
    expect(onStartScreenShare).toHaveBeenCalledTimes(1);

    // Late camera start resolution is stopped immediately so camera and screen share never run together.
    await act(async () => {
      camStart.resolve();
      await camStart.promise;
    });
    expect(onStopCamera).toHaveBeenCalledTimes(2);
  });

  it('closing or unmounting AssistantLiveCallScreen does not end the call while host owner remains mounted', async () => {
    const onStopMicrophone = jest.fn();
    const onStopCamera = jest.fn();
    const onStopScreenShare = jest.fn();
    const onEndCall = jest.fn();
    const onMinimize = jest.fn();

    const screen = await renderWithTheme(
      <HostedLiveCall
        showFullScreen
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isCameraActive
        isScreenSharing
        onStopMicrophone={onStopMicrophone}
        onStopCamera={onStopCamera}
        onStopScreenShare={onStopScreenShare}
        onEndCall={onEndCall}
        onMinimize={onMinimize}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-live-call-minimize'));
    expect(onMinimize).toHaveBeenCalledTimes(1);

    // Unmount only the full-screen surface while host lifecycle stays mounted.
    await screen.rerender(
      <ThemeProvider>
        <HostedLiveCall
          showFullScreen={false}
          scopeKey="u1:ws1"
          conversationId="c1"
          connectionStatus="connected"
          isMicrophoneActive
          isCameraActive
          isScreenSharing
          onStopMicrophone={onStopMicrophone}
          onStopCamera={onStopCamera}
          onStopScreenShare={onStopScreenShare}
          onEndCall={onEndCall}
          onMinimize={onMinimize}
        />
      </ThemeProvider>
    );
    expect(onStopMicrophone).not.toHaveBeenCalled();
    expect(onStopCamera).not.toHaveBeenCalled();
    expect(onStopScreenShare).not.toHaveBeenCalled();
    expect(onEndCall).not.toHaveBeenCalled();

    // Unmounting the host owner stops each active track once.
    await screen.unmount();
    expect(onStopMicrophone).toHaveBeenCalledTimes(1);
    expect(onStopCamera).toHaveBeenCalledTimes(1);
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
  });

  it('stops microphone, camera, and screen sharing exactly once on End even if followed by error and host unmount', async () => {
    const onStopMicrophone = jest.fn();
    const onStopCamera = jest.fn();
    const onStopScreenShare = jest.fn();
    const onEndCall = jest.fn();

    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isCameraActive
        isScreenSharing
        onStopMicrophone={onStopMicrophone}
        onStopCamera={onStopCamera}
        onStopScreenShare={onStopScreenShare}
        onEndCall={onEndCall}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-live-call-end'));
    expect(onStopMicrophone).toHaveBeenCalledTimes(1);
    expect(onStopCamera).toHaveBeenCalledTimes(1);
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
    expect(onEndCall).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c1"
          connectionStatus="error"
          isMicrophoneActive
          isCameraActive
          isScreenSharing
          onStopMicrophone={onStopMicrophone}
          onStopCamera={onStopCamera}
          onStopScreenShare={onStopScreenShare}
          onEndCall={onEndCall}
        />
      </ThemeProvider>
    );
    await screen.unmount();

    expect(onStopMicrophone).toHaveBeenCalledTimes(1);
    expect(onStopCamera).toHaveBeenCalledTimes(1);
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);
  });

  it('stops active media once on account/workspace change, conversation change, and error', async () => {
    const stopMicB = jest.fn();
    const stopCamB = jest.fn();
    const stopScreenB = jest.fn();
    const screenB = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isCameraActive
        isScreenSharing
        initialCaptionsOpen
        infoUiState={INFO_UI_STATE}
        onStopMicrophone={stopMicB}
        onStopCamera={stopCamB}
        onStopScreenShare={stopScreenB}
      />
    );
    expect(screenB.getByTestId('assistant-live-call-captions')).toBeTruthy();

    await screenB.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u2:ws2"
          conversationId="c1"
          connectionStatus="connected"
          isMicrophoneActive={false}
          isCameraActive={false}
          isScreenSharing={false}
          infoUiState={INFO_UI_STATE}
          onStopMicrophone={jest.fn()}
          onStopCamera={jest.fn()}
          onStopScreenShare={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(stopMicB).toHaveBeenCalledTimes(1);
    expect(stopCamB).toHaveBeenCalledTimes(1);
    expect(stopScreenB).toHaveBeenCalledTimes(1);
    expect(screenB.queryByTestId('assistant-live-call-captions')).toBeNull();
    await screenB.unmount();

    const stopMicC = jest.fn();
    const stopCamC = jest.fn();
    const stopScreenC = jest.fn();
    const screenC = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isCameraActive
        isScreenSharingPending
        onStopMicrophone={stopMicC}
        onStopCamera={stopCamC}
        onStopScreenShare={stopScreenC}
      />
    );
    await screenC.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c2"
          connectionStatus="connected"
          isMicrophoneActive={false}
          isCameraActive={false}
          isScreenSharingPending={false}
          onStopMicrophone={stopMicC}
          onStopCamera={stopCamC}
          onStopScreenShare={stopScreenC}
        />
      </ThemeProvider>
    );
    expect(stopMicC).toHaveBeenCalledTimes(1);
    expect(stopCamC).toHaveBeenCalledTimes(1);
    expect(stopScreenC).toHaveBeenCalledTimes(1);
    await screenC.unmount();

    const stopMicD = jest.fn();
    const stopCamD = jest.fn();
    const stopScreenD = jest.fn();
    const screenD = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        isCameraActive
        isScreenSharing
        onStopMicrophone={stopMicD}
        onStopCamera={stopCamD}
        onStopScreenShare={stopScreenD}
      />
    );
    await screenD.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c1"
          connectionStatus="error"
          failure="live_server"
          isMicrophoneActive
          isCameraActive
          isScreenSharing
          onStopMicrophone={stopMicD}
          onStopCamera={stopCamD}
          onStopScreenShare={stopScreenD}
        />
      </ThemeProvider>
    );
    await screenD.unmount();
    expect(stopMicD).toHaveBeenCalledTimes(1);
    expect(stopCamD).toHaveBeenCalledTimes(1);
    expect(stopScreenD).toHaveBeenCalledTimes(1);
  });

  it('ignores late async answers after scopeKey/conversationId change and stops a track that starts after error or end', async () => {
    const startDeferred = createDeferred<void>();
    const onStartMicrophone = jest.fn(() => startDeferred.promise);
    const onStopMicrophone = jest.fn();

    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive={false}
        onStartMicrophone={onStartMicrophone}
        onStopMicrophone={onStopMicrophone}
        onEndCall={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-live-call-mic'));
    await fireEvent.press(screen.getByTestId('assistant-live-call-end'));
    expect(onStopMicrophone).toHaveBeenCalledTimes(1);

    await act(async () => {
      startDeferred.resolve();
      await startDeferred.promise;
    });
    expect(onStopMicrophone).toHaveBeenCalledTimes(2);

    const errDeferred = createDeferred<void>();
    const screen2 = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive={false}
        onStartMicrophone={() => errDeferred.promise}
        onStopMicrophone={jest.fn()}
      />
    );
    await fireEvent.press(screen2.getByTestId('assistant-live-call-mic'));
    await screen2.rerender(
      <ThemeProvider>
        <HostedLiveCall
          scopeKey="u1:ws1"
          conversationId="c2"
          connectionStatus="connected"
          isMicrophoneActive={false}
          onStartMicrophone={jest.fn()}
          onStopMicrophone={jest.fn()}
        />
      </ThemeProvider>
    );
    await act(async () => {
      errDeferred.reject(new Error('stale mic failure'));
      await Promise.resolve();
    });
    expect(screen2.queryByTestId('assistant-live-action-error')).toBeNull();
  });

  it('says when the microphone could not be stopped and tries again on the next tap', async () => {
    const onStopMicrophone = jest
      .fn()
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(undefined);
    const screen = await renderWithTheme(
      <HostedLiveCall
        scopeKey="u1:ws1"
        conversationId="c1"
        connectionStatus="connected"
        isMicrophoneActive
        onStopMicrophone={onStopMicrophone}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-live-call-mic'));
    expect(screen.getByTestId('assistant-live-action-error')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('assistant-live-call-mic'));
    expect(onStopMicrophone).toHaveBeenCalledTimes(2);
  });
});
