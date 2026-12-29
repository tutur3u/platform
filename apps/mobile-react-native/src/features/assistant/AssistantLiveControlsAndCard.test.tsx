import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantLiveCallControls } from './AssistantLiveCallControls';
import { AssistantLiveStageCard } from './AssistantLiveStageCard';
import type { AssistantLiveConnectionStatus } from './callChatTypes';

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

const ALL_PERMISSIONS = {
  canUseLive: true,
  canToggleMicrophone: true,
  canToggleCamera: true,
  canShareScreen: true,
  canTypeMessage: true,
} as const;

describe('AssistantLiveCallControls', () => {
  it('excludes duplicate taps, states active media in words, and never starts or stops media on unmount', async () => {
    const pendingMic = createDeferred<void>();
    const onMicrophone = jest.fn(() => pendingMic.promise);
    const onCamera = jest.fn();
    const onText = jest.fn();
    const onDisconnect = jest.fn();
    const m = getMessages('en');

    const screen = await renderWithTheme(
      <AssistantLiveCallControls
        scopeKey="u1:ws1"
        conversationId="c1"
        callId="call-1"
        permissions={ALL_PERMISSIONS}
        state={{
          status: 'connected',
          isMicrophoneActive: true,
          isCameraActive: true,
          isScreenSharing: true,
        }}
        onMicrophone={onMicrophone}
        onCamera={onCamera}
        onText={onText}
        onDisconnect={onDisconnect}
      />
    );

    // Worded indicators for every active track.
    expect(screen.getByText(m.assistantLiveStageYouListening)).toBeTruthy();
    expect(screen.getByText(m.assistantLiveCameraPreview)).toBeTruthy();
    expect(screen.getByText(m.assistantLiveScreenActive)).toBeTruthy();

    // Double tap sends once.
    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    expect(onMicrophone).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingMic.resolve();
      await pendingMic.promise;
    });

    // Unmounting when switching to full screen or chat composer never invokes any callback.
    await screen.unmount();
    expect(onMicrophone).toHaveBeenCalledTimes(1);
    expect(onCamera).not.toHaveBeenCalled();
    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it('retires older in-flight attempts on disconnect/error/scope change and keeps replacement attempt owned', async () => {
    const oldDeferred = createDeferred<void>();
    const replacementDeferred = createDeferred<void>();
    let calls = 0;
    const onMicrophone = jest.fn(() => {
      calls += 1;
      if (calls === 1) return oldDeferred.promise;
      if (calls === 2) return replacementDeferred.promise;
      return Promise.resolve();
    });

    const screen = await renderWithTheme(
      <AssistantLiveCallControls
        scopeKey="u1:ws1"
        conversationId="c1"
        callId="call-1"
        permissions={ALL_PERMISSIONS}
        state={{
          status: 'connected',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        }}
        onMicrophone={onMicrophone}
        onCamera={jest.fn()}
        onText={jest.fn()}
        onDisconnect={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    expect(calls).toBe(1);

    // Disconnect then reconnect retires old attempt.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveCallControls
          scopeKey="u1:ws1"
          conversationId="c1"
          callId="call-1"
          permissions={ALL_PERMISSIONS}
          state={{
            status: 'disconnected',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onMicrophone={onMicrophone}
          onCamera={jest.fn()}
          onText={jest.fn()}
          onDisconnect={jest.fn()}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveCallControls
          scopeKey="u1:ws1"
          conversationId="c1"
          callId="call-2"
          permissions={ALL_PERMISSIONS}
          state={{
            status: 'connected',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onMicrophone={onMicrophone}
          onCamera={jest.fn()}
          onText={jest.fn()}
          onDisconnect={jest.fn()}
        />
      </ThemeProvider>
    );

    // New call can start immediately.
    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    expect(calls).toBe(2);

    // Late rejection of old call neither unlocks replacement nor shows an error.
    await act(async () => {
      oldDeferred.reject(new Error('stale old call'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('live-controls-action-error')).toBeNull();

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    expect(calls).toBe(2);

    await act(async () => {
      replacementDeferred.resolve();
      await replacementDeferred.promise;
    });

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    expect(calls).toBe(3);
  });

  it('permits stopping active media while reconnecting or offline, blocks starting inactive media, and hides on no-permission', async () => {
    const onMicrophone = jest.fn();
    const onCamera = jest.fn();
    const onText = jest.fn();
    const onDisconnect = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveCallControls
        scopeKey="u1:ws1"
        conversationId="c1"
        offline
        state={{
          status: 'reconnecting',
          isMicrophoneActive: true,
          isCameraActive: true,
          isScreenSharing: false,
        }}
        onMicrophone={onMicrophone}
        onCamera={onCamera}
        onText={onText}
        onDisconnect={onDisconnect}
      />
    );

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    await fireEvent.press(screen.getByTestId('live-control-camera'));
    expect(onMicrophone).toHaveBeenCalledTimes(1);
    expect(onCamera).toHaveBeenCalledTimes(1);

    // Inactive media cannot start while offline or when permission is revoked.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveCallControls
          scopeKey="u1:ws1"
          conversationId="c1"
          offline
          state={{
            status: 'connected',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onMicrophone={onMicrophone}
          onCamera={onCamera}
          onText={onText}
          onDisconnect={onDisconnect}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    await fireEvent.press(screen.getByTestId('live-control-camera'));
    expect(onMicrophone).toHaveBeenCalledTimes(1);
    expect(onCamera).toHaveBeenCalledTimes(1);

    // No-permission hides all controls.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveCallControls
          scopeKey="u1:ws1"
          conversationId="c1"
          screenStatus="no-permission"
          state={{
            status: 'connected',
            isMicrophoneActive: true,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onMicrophone={onMicrophone}
          onCamera={onCamera}
          onText={onText}
          onDisconnect={onDisconnect}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('live-control-microphone')).toBeNull();
    expect(screen.queryByTestId('live-control-exit')).toBeNull();
  });

  it('maps callbacks accurately for every connection status', async () => {
    const statuses: readonly AssistantLiveConnectionStatus[] = [
      'disconnected',
      'preparing',
      'connecting',
      'connected',
      'reconnecting',
      'error',
    ];

    for (const status of statuses) {
      const onMicrophone = jest.fn();
      const onCamera = jest.fn();
      const onText = jest.fn();
      const onDisconnect = jest.fn();

      const screen = await renderWithTheme(
        <AssistantLiveCallControls
          scopeKey="u1:ws1"
          conversationId="c1"
          permissions={ALL_PERMISSIONS}
          state={{
            status,
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onMicrophone={onMicrophone}
          onCamera={onCamera}
          onText={onText}
          onDisconnect={onDisconnect}
        />
      );

      await fireEvent.press(screen.getByTestId('live-control-microphone'));
      await fireEvent.press(screen.getByTestId('live-control-camera'));
      await fireEvent.press(screen.getByTestId('live-control-keyboard'));
      await fireEvent.press(screen.getByTestId('live-control-exit'));

      const isBusy =
        status === 'preparing' ||
        status === 'connecting' ||
        status === 'reconnecting';
      expect(onMicrophone).toHaveBeenCalledTimes(isBusy ? 0 : 1);
      expect(onCamera).toHaveBeenCalledTimes(status === 'connected' ? 1 : 0);
      expect(onText).toHaveBeenCalledTimes(1);
      expect(onDisconnect).toHaveBeenCalledTimes(1);

      await screen.unmount();
    }
  });

  it('defaults omitted permissions to false and allows stopping active camera in disconnected or error state', async () => {
    const onMicrophone = jest.fn();
    const onCamera = jest.fn();
    const onText = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveCallControls
        scopeKey="u1:ws1"
        conversationId="c1"
        state={{
          status: 'connected',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        }}
        onMicrophone={onMicrophone}
        onCamera={onCamera}
        onText={onText}
        onDisconnect={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('live-control-microphone'));
    await fireEvent.press(screen.getByTestId('live-control-camera'));
    await fireEvent.press(screen.getByTestId('live-control-keyboard'));
    expect(onMicrophone).not.toHaveBeenCalled();
    expect(onCamera).not.toHaveBeenCalled();
    expect(onText).not.toHaveBeenCalled();

    // Active camera remains stoppable in disconnected and error states regardless of permissions.
    for (const status of ['disconnected', 'error'] as const) {
      await screen.rerender(
        <ThemeProvider>
          <AssistantLiveCallControls
            scopeKey="u1:ws1"
            conversationId="c1"
            state={{
              status,
              isMicrophoneActive: false,
              isCameraActive: true,
              isScreenSharing: false,
            }}
            onCamera={onCamera}
          />
        </ThemeProvider>
      );
      await fireEvent.press(screen.getByTestId('live-control-camera'));
    }
    expect(onCamera).toHaveBeenCalledTimes(2);
  });
});

describe('AssistantLiveStageCard', () => {
  it('states active media in words, shows compact camera preview and stop-sharing button, and never stops media on unmount', async () => {
    const m = getMessages('en');
    const pendingOpen = createDeferred<void>();
    const onOpenLiveMode = jest.fn(() => pendingOpen.promise);
    const onStopScreenShare = jest.fn();
    const onCameraToggle = jest.fn();
    const onDisconnect = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveStageCard
        scopeKey="u1:ws1"
        conversationId="c1"
        callId="call-1"
        liveState={{
          status: 'connected',
          isMicrophoneActive: true,
          isCameraActive: true,
          isScreenSharing: true,
        }}
        cameraPreview={<RNText>ThumbCam</RNText>}
        onOpenLiveMode={onOpenLiveMode}
        onStopScreenShare={onStopScreenShare}
        onCameraToggle={onCameraToggle}
        onDisconnect={onDisconnect}
      />
    );

    expect(screen.getByText(m.assistantLiveStageYouListening)).toBeTruthy();
    expect(screen.getByText(m.assistantLiveCameraPreview)).toBeTruthy();
    expect(screen.getByText(m.assistantLiveScreenActive)).toBeTruthy();
    expect(screen.getByTestId('live-stage-card-camera-preview')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('live-stage-card-stop-screen'));
    expect(onStopScreenShare).toHaveBeenCalledTimes(1);

    // Double-tap on Open Live sends once.
    await fireEvent.press(screen.getByTestId('live-stage-card-open-live'));
    await fireEvent.press(screen.getByTestId('live-stage-card-open-live'));
    expect(onOpenLiveMode).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingOpen.resolve();
      await pendingOpen.promise;
    });

    // Unmounting card (moving to full screen) does not end or restart the call.
    await screen.unmount();
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(onCameraToggle).not.toHaveBeenCalled();
  });

  it('renders muted, error with retry, offline, loading, and no-permission without leaking cached info', async () => {
    const m = getMessages('en');
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveStageCard
        scopeKey="u1:ws1"
        conversationId="c1"
        liveState={{
          status: 'connected',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        }}
        onOpenLiveMode={jest.fn()}
        onCameraToggle={jest.fn()}
        onDisconnect={jest.fn()}
      />
    );

    expect(screen.getByTestId('live-stage-card-muted')).toBeTruthy();
    expect(screen.getByText(m.assistantLiveCallMuted)).toBeTruthy();

    // Error shows retry action and hides raw provider error string.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveStageCard
          scopeKey="u1:ws1"
          conversationId="c1"
          liveState={{
            status: 'error',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
            error: 'raw internal provider failure',
          }}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('raw internal provider failure')).toBeNull();
    expect(screen.getByText(m.assistantLiveDescriptionError)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('live-stage-card-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline disables retry.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveStageCard
          scopeKey="u1:ws1"
          conversationId="c1"
          offline
          liveState={{
            status: 'error',
            isMicrophoneActive: false,
            isCameraActive: false,
            isScreenSharing: false,
          }}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('live-stage-card-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // No-permission hides all buttons, camera preview, and cached state.
    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveStageCard
          scopeKey="u1:ws1"
          conversationId="c1"
          screenStatus="no-permission"
          liveState={{
            status: 'connected',
            isMicrophoneActive: true,
            isCameraActive: true,
            isScreenSharing: true,
          }}
          cameraPreview={<RNText>PrivateCam</RNText>}
          onOpenLiveMode={jest.fn()}
          onCameraToggle={jest.fn()}
          onDisconnect={jest.fn()}
          onStopScreenShare={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(m.navAssistant)).toBeTruthy();
    expect(screen.getByText(m.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('PrivateCam')).toBeNull();
    expect(screen.queryByTestId('live-stage-card-open-live')).toBeNull();
    expect(screen.queryByTestId('live-stage-card-disconnect')).toBeNull();
    expect(screen.queryByTestId('live-stage-card-stop-screen')).toBeNull();
  });

  it('defaults omitted permissions to false and allows stopping active camera in disconnected or error state', async () => {
    const onCameraToggle = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLiveStageCard
        scopeKey="u1:ws1"
        conversationId="c1"
        liveState={{
          status: 'connected',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        }}
        onCameraToggle={onCameraToggle}
      />
    );

    await fireEvent.press(screen.getByTestId('live-stage-card-camera'));
    expect(onCameraToggle).not.toHaveBeenCalled();

    for (const status of ['disconnected', 'error'] as const) {
      await screen.rerender(
        <ThemeProvider>
          <AssistantLiveStageCard
            scopeKey="u1:ws1"
            conversationId="c1"
            liveState={{
              status,
              isMicrophoneActive: false,
              isCameraActive: true,
              isScreenSharing: false,
            }}
            onCameraToggle={onCameraToggle}
            onRetry={jest.fn()}
          />
        </ThemeProvider>
      );
      await fireEvent.press(screen.getByTestId('live-stage-card-camera'));
    }
    expect(onCameraToggle).toHaveBeenCalledTimes(2);
  });
});
