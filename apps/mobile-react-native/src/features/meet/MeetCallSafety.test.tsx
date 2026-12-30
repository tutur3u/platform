import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetCallRoomScreen } from './MeetCallRoomScreen';
import type { MeetCallParticipant } from './callTypes';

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

const MEET_ORIGIN = 'https://tuturuuu.com/meet';

const PARTICIPANTS: readonly MeetCallParticipant[] = [
  {
    id: 'u-self',
    name: 'Linh Tran',
    role: 'participant',
    micEnabled: true,
    cameraEnabled: true,
    isLocal: true,
  },
  {
    id: 'u-guest',
    name: 'Minh Le',
    role: 'participant',
    micEnabled: false,
  },
];

describe('MeetCallRoomScreen lifecycle, controls, and waiting-notice safety', () => {
  it('keeps participants and controls visible on transient loading/error while connection is open, and stops all media once on connectionState error', async () => {
    const onSetMicrophone = jest.fn();
    const onSetCamera = jest.fn();
    const onSetScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled
        cameraEnabled
        screenShareEnabled
        permissions={{ canShareScreen: true }}
        onSetMicrophone={onSetMicrophone}
        onSetCamera={onSetCamera}
        onSetScreenShare={onSetScreenShare}
      />
    );

    // Transient page reload (`loading` while connection stays open) keeps grid & controls visible and stops nothing.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="loading"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled
          cameraEnabled
          screenShareEnabled
          permissions={{ canShareScreen: true }}
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('meet-call-grid')).toBeTruthy();
    expect(screen.getByTestId('meet-call-controls')).toBeTruthy();
    expect(onSetMicrophone).not.toHaveBeenCalled();
    expect(onSetCamera).not.toHaveBeenCalled();
    expect(onSetScreenShare).not.toHaveBeenCalled();

    // Transient `status="error"` while connection stays open keeps grid & controls visible and stops nothing.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="error"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled
          cameraEnabled
          screenShareEnabled
          permissions={{ canShareScreen: true }}
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('meet-call-grid')).toBeTruthy();
    expect(screen.getByTestId('meet-call-controls')).toBeTruthy();
    expect(onSetMicrophone).not.toHaveBeenCalled();
    expect(onSetCamera).not.toHaveBeenCalled();
    expect(onSetScreenShare).not.toHaveBeenCalled();

    // Terminal `connectionState="error"` stops mic, camera, and screen share once.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          connectionState="error"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled
          cameraEnabled
          screenShareEnabled
          permissions={{ canShareScreen: true }}
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
        />
      </ThemeProvider>
    );
    expect(onSetMicrophone).toHaveBeenCalledTimes(1);
    expect(onSetMicrophone).toHaveBeenCalledWith(false);
    expect(onSetCamera).toHaveBeenCalledTimes(1);
    expect(onSetCamera).toHaveBeenCalledWith(false);
    expect(onSetScreenShare).toHaveBeenCalledTimes(1);
    expect(onSetScreenShare).toHaveBeenCalledWith(false);

    // Subsequent unmount does not repeat stops.
    await screen.unmount();
    expect(onSetMicrophone).toHaveBeenCalledTimes(1);
    expect(onSetCamera).toHaveBeenCalledTimes(1);
    expect(onSetScreenShare).toHaveBeenCalledTimes(1);
  });

  it('keeps Stop Sharing visible and usable when canShareScreen is revoked, and stops screen share automatically', async () => {
    const onSetScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled={false}
        cameraEnabled={false}
        screenShareEnabled
        permissions={{ canShareScreen: true }}
        onSetScreenShare={onSetScreenShare}
      />
    );

    // Revoking canShareScreen triggers stop once and keeps the Stop Sharing button visible and tappable while still active.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled
          permissions={{ canShareScreen: false }}
          onSetScreenShare={onSetScreenShare}
        />
      </ThemeProvider>
    );
    expect(onSetScreenShare).toHaveBeenCalledTimes(1);
    expect(onSetScreenShare).toHaveBeenCalledWith(false);

    await fireEvent.press(screen.getByTestId('meet-control-screen-share'));
    expect(onSetScreenShare).toHaveBeenCalledTimes(2);
    expect(onSetScreenShare).toHaveBeenLastCalledWith(false);
  });

  it('prevents camera and screen sharing from running together and stops late starts immediately', async () => {
    const en = getMessages('en');
    const camStart = createDeferred<void>();
    const onSetCamera = jest.fn((enabled: boolean) =>
      enabled ? camStart.promise : undefined
    );
    const onSetScreenShare = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled={false}
        cameraEnabled={false}
        screenShareEnabled={false}
        permissions={{ canShareScreen: true }}
        onSetCamera={onSetCamera}
        onSetScreenShare={onSetScreenShare}
      />
    );

    await fireEvent.press(screen.getByTestId('meet-control-camera'));
    expect(onSetCamera).toHaveBeenCalledWith(true);

    // Start screen share while camera start is still pending -> stops camera first, then starts screen share.
    await fireEvent.press(screen.getByTestId('meet-control-screen-share'));
    await fireEvent.press(
      within(screen.getByTestId('meet-screen-share-confirm')).getByRole(
        'button',
        { name: en.meetShareScreen }
      )
    );
    expect(onSetCamera).toHaveBeenCalledWith(false);
    expect(onSetScreenShare).toHaveBeenCalledWith(true);

    // Late camera resolution is stopped immediately.
    await act(async () => {
      camStart.resolve();
      await camStart.promise;
    });
    expect(
      onSetCamera.mock.calls.filter(([enabled]) => enabled === false).length
    ).toBeGreaterThanOrEqual(2);
  });

  it('hides waiting-room notice names from non-hosts and shows them only to hosts who can admit', async () => {
    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled={false}
        cameraEnabled={false}
        screenShareEnabled={false}
        latestNotice={{
          id: 'n-wait-1',
          kind: 'waiting',
          name: 'Secret Waiting Guest',
        }}
        permissions={{ canAdmitWaiting: false, canDeclineWaiting: false }}
      />
    );

    expect(screen.queryByTestId('meet-live-notice-banner')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain(
      'Secret Waiting Guest'
    );

    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled={false}
          latestNotice={{
            id: 'n-wait-1',
            kind: 'waiting',
            name: 'Secret Waiting Guest',
          }}
          permissions={{ canAdmitWaiting: true }}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('meet-live-notice-banner')).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).toContain('Secret Waiting Guest');
  });
});
