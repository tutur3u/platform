import React from 'react';
import { AppState, Text as RNText, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetCallRoomScreen } from './MeetCallRoomScreen';
import type { MeetCallAdmission, MeetCallParticipant } from './callTypes';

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
const ROOM_CODE = 'abcdefghi-123456789-abcdefgh';

const PARTICIPANTS: readonly MeetCallParticipant[] = [
  {
    id: 'u-self',
    name: 'Linh Tran',
    role: 'host',
    micEnabled: true,
    cameraEnabled: true,
    isLocal: true,
  },
  {
    id: 'u-guest',
    name: 'Minh Le',
    role: 'participant',
    micEnabled: false,
    handRaised: true,
    recentReaction: 'clap',
  },
];

beforeEach(() => {
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('MeetCallRoomScreen', () => {
  it.each<{
    label: string;
    admission: MeetCallAdmission;
    status: 'ready' | 'no-permission';
    expectedKey:
      | 'meetWaitingForHost'
      | 'meetAccessDenied'
      | 'meetRemovedFromCall'
      | 'meetCallEnded';
  }>([
    {
      label: 'waiting',
      admission: 'waiting',
      status: 'ready',
      expectedKey: 'meetWaitingForHost',
    },
    {
      label: 'declined',
      admission: 'declined',
      status: 'ready',
      expectedKey: 'meetAccessDenied',
    },
    {
      label: 'removed',
      admission: 'removed',
      status: 'ready',
      expectedKey: 'meetRemovedFromCall',
    },
    {
      label: 'ended',
      admission: 'ended',
      status: 'ready',
      expectedKey: 'meetCallEnded',
    },
    {
      label: 'no-permission',
      admission: 'admitted',
      status: 'no-permission',
      expectedKey: 'meetAccessDenied',
    },
  ])(
    'shows only general title and one matching sentence with no leaks when $label',
    async ({ admission, status, expectedKey }) => {
      const en = getMessages('en');
      const screen = await renderWithTheme(
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission={admission}
          status={status}
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          meetingTitle="Secret Quarterly Review"
          selfUserId="u-self"
          participants={PARTICIPANTS}
          screenTiles={[
            {
              id: 'scr-1',
              participantId: 'u-guest',
              participantName: 'Minh Le',
            },
          ]}
          waitingParticipants={[{ id: 'w-1', name: 'Waiting Visitor' }]}
          messages={[
            {
              id: 'msg-1',
              userId: 'u-guest',
              displayName: 'Minh Le',
              body: 'Private agenda link https://docs.example.test/q4',
            },
          ]}
          unreadChatCount={4}
          micEnabled
          cameraEnabled
          screenShareEnabled
          permissions={{
            canAdmitWaiting: true,
            canDeclineWaiting: true,
            canMuteParticipant: true,
            canRemoveParticipant: true,
            canEndForAll: true,
            canShareScreen: true,
          }}
          onOpenCollaboration={jest.fn()}
          onShareInvite={jest.fn()}
          onEndForEveryone={jest.fn()}
          onSetMicrophone={jest.fn()}
          onSetCamera={jest.fn()}
          onSetScreenShare={jest.fn()}
        />
      );

      expect(screen.getByText(en.meetTitle)).toBeTruthy();
      expect(screen.getByText(en[expectedKey])).toBeTruthy();
      expect(screen.queryByTestId('meet-call-grid')).toBeNull();
      expect(screen.queryByTestId('meet-call-controls')).toBeNull();
      expect(screen.queryByTestId('meet-call-participants-btn')).toBeNull();
      expect(screen.queryByTestId('meet-call-host-menu-btn')).toBeNull();

      const serialized = JSON.stringify(screen.toJSON());
      expect(serialized).not.toContain('Secret Quarterly Review');
      expect(serialized).not.toContain('Linh Tran');
      expect(serialized).not.toContain('Minh Le');
      expect(serialized).not.toContain('Waiting Visitor');
      expect(serialized).not.toContain('Private agenda');
      expect(serialized).not.toContain(ROOM_CODE);
      expect(serialized).not.toContain(en.meetCollaboration);
      expect(serialized).not.toContain(en.meetInvitePeople);
      expect(serialized).not.toContain(en.meetChat);
      expect(screen.queryByTestId('meet-chat-unread-badge')).toBeNull();
      expect(screen.queryByText('4')).toBeNull();
      expect(screen.queryByLabelText(`${en.meetChat} (4)`)).toBeNull();
    }
  );

  it('clears call data, closes open sheets, ignores late results, and stops mic/camera/sharing exactly once when leaving admitted', async () => {
    const en = getMessages('en');
    const onSetMicrophone = jest.fn();
    const onSetCamera = jest.fn();
    const onSetScreenShare = jest.fn();
    const endDeferred = createDeferred<void>();
    const onEndForEveryone = jest.fn(() => endDeferred.promise);

    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        roomCode={ROOM_CODE}
        meetingTitle="Design Sync"
        selfUserId="u-self"
        participants={PARTICIPANTS}
        waitingParticipants={[{ id: 'w-1', name: 'Guest One' }]}
        messages={[
          {
            id: 'm1',
            userId: 'u-guest',
            displayName: 'Minh Le',
            body: 'Hello team',
          },
        ]}
        unreadChatCount={2}
        micEnabled
        cameraEnabled
        screenShareEnabled
        permissions={{
          canAdmitWaiting: true,
          canEndForAll: true,
          canShareScreen: true,
        }}
        onSetMicrophone={onSetMicrophone}
        onSetCamera={onSetCamera}
        onSetScreenShare={onSetScreenShare}
        onEndForEveryone={onEndForEveryone}
        onSendMessage={jest.fn()}
      />
    );

    // Open chat and type a draft message, then open exit sheet and start ending.
    await fireEvent.press(screen.getByTestId('meet-control-chat'));
    await fireEvent.changeText(
      screen.getByTestId('meet-room-chat-input'),
      'Unsent call draft'
    );
    await fireEvent.press(screen.getByTestId('meet-control-leave'));
    await fireEvent.press(screen.getByTestId('meet-exit-end-all'));
    expect(onEndForEveryone).toHaveBeenCalledTimes(1);

    // Stop being admitted -> removed.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="removed"
          status="ready"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          meetingTitle="Design Sync"
          selfUserId="u-self"
          participants={PARTICIPANTS}
          waitingParticipants={[{ id: 'w-1', name: 'Guest One' }]}
          messages={[
            {
              id: 'm1',
              userId: 'u-guest',
              displayName: 'Minh Le',
              body: 'Hello team',
            },
          ]}
          unreadChatCount={2}
          micEnabled
          cameraEnabled
          screenShareEnabled
          permissions={{ canAdmitWaiting: true, canEndForAll: true }}
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
          onEndForEveryone={onEndForEveryone}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(onSetMicrophone).toHaveBeenCalledTimes(1);
    expect(onSetMicrophone).toHaveBeenCalledWith(false);
    expect(onSetCamera).toHaveBeenCalledTimes(1);
    expect(onSetCamera).toHaveBeenCalledWith(false);
    expect(onSetScreenShare).toHaveBeenCalledTimes(1);
    expect(onSetScreenShare).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('meet-exit-choice-sheet')).toBeNull();
    expect(screen.queryByTestId('meet-chat-sheet')).toBeNull();

    // Rerender again with ended -> stop callbacks must NOT fire a second time.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="ended"
          status="ready"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          meetingTitle="Design Sync"
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled
          cameraEnabled
          screenShareEnabled
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
          onEndForEveryone={onEndForEveryone}
        />
      </ThemeProvider>
    );

    // Late rejection from before must do nothing.
    await act(async () => {
      endDeferred.reject(new Error('stale failure'));
      await Promise.resolve();
    });

    expect(onSetMicrophone).toHaveBeenCalledTimes(1);
    expect(onSetCamera).toHaveBeenCalledTimes(1);
    expect(onSetScreenShare).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('meet-exit-error')).toBeNull();

    // Re-entering admitted starts with cleared unread badge and empty draft.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          connectionState="open"
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          meetingTitle="Design Sync"
          selfUserId="u-self"
          participants={PARTICIPANTS}
          unreadChatCount={2}
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled={false}
          onSendMessage={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('meet-chat-unread-badge')).toBeNull();
    await fireEvent.press(screen.getByTestId('meet-control-chat'));
    expect(screen.getByTestId('meet-room-chat-input').props.value).toBe('');
  });

  it('stops microphone, camera, and sharing when the meeting changes or the screen closes', async () => {
    const call = (scopeKey: string, stop: jest.Mock) => (
      <MeetCallRoomScreen
        scopeKey={scopeKey}
        admission="admitted"
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        roomCode={ROOM_CODE}
        meetingTitle="Design Sync"
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled
        cameraEnabled
        screenShareEnabled
        onSetMicrophone={(enabled) => stop('mic', enabled)}
        onSetCamera={(enabled) => stop('camera', enabled)}
        onSetScreenShare={(enabled) => stop('screen', enabled)}
      />
    );
    const allStopped = [
      ['mic', false],
      ['camera', false],
      ['screen', false],
    ];
    const first = jest.fn();
    const second = jest.fn();

    const screen = await renderWithTheme(call('u1:ws1:m1', first));
    expect(first).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>{call('u1:ws1:m2', second)}</ThemeProvider>
    );
    expect(first.mock.calls).toEqual(allStopped);
    expect(second).not.toHaveBeenCalled();

    await screen.unmount();
    expect(first).toHaveBeenCalledTimes(3);
    expect(second.mock.calls).toEqual(allStopped);
  });

  it('stops a microphone that comes on only after the call has ended', async () => {
    const start = createDeferred<void>();
    const onSetMicrophone = jest.fn((enabled: boolean) =>
      enabled ? start.promise : undefined
    );
    const call = (admission: MeetCallAdmission) => (
      <MeetCallRoomScreen
        cameraEnabled={false}
        screenShareEnabled={false}
        scopeKey="u1:ws1:m1"
        admission={admission}
        status="ready"
        connectionState="open"
        meetOrigin={MEET_ORIGIN}
        roomCode={ROOM_CODE}
        meetingTitle="Design Sync"
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled={false}
        onSetMicrophone={onSetMicrophone}
      />
    );

    const screen = await renderWithTheme(call('admitted'));
    await fireEvent.press(screen.getByTestId('meet-control-mic'));
    expect(onSetMicrophone).toHaveBeenLastCalledWith(true);

    await screen.rerender(<ThemeProvider>{call('ended')}</ThemeProvider>);
    await act(async () => {
      start.resolve();
      await start.promise;
    });
    expect(onSetMicrophone).toHaveBeenLastCalledWith(false);
  });

  it('never auto-starts media after reconnecting or app resume, states active media in words, and offers phone settings for permission errors', async () => {
    const en = getMessages('en');
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const addListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListener = handler;
        return { remove: jest.fn() };
      });

    const onSetMicrophone = jest.fn();
    const onSetCamera = jest.fn();
    const onSetScreenShare = jest.fn();
    const onOpenAppSettings = jest.fn();

    try {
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
          phonePermissionIssue="microphone"
          permissions={{ canShareScreen: true }}
          renderVideoView={(slot) => (
            <RNText testID={`video-${slot.kind}-${slot.participantId}`}>
              video
            </RNText>
          )}
          onSetMicrophone={onSetMicrophone}
          onSetCamera={onSetCamera}
          onSetScreenShare={onSetScreenShare}
          onOpenAppSettings={onOpenAppSettings}
        />
      );

      // Words describe active mic, camera, and screen share (not only color).
      expect(screen.getByTestId('meet-status-mic-on')).toBeTruthy();
      expect(screen.getByTestId('meet-status-camera-on')).toBeTruthy();
      expect(screen.getByTestId('meet-status-screen-on')).toBeTruthy();
      expect(screen.getByText(en.meetScreenShareOnStatus)).toBeTruthy();
      expect(screen.getByTestId('video-local-u-self')).toBeTruthy();

      // Phone permission banner explains why and offers phone settings.
      expect(screen.getByText(en.meetMicPermissionReason)).toBeTruthy();
      await fireEvent.press(
        within(screen.getByTestId('meet-phone-permission-banner')).getByText(
          en.meetOpenPhoneSettings
        )
      );
      expect(onOpenAppSettings).toHaveBeenCalledTimes(1);

      // Transition to reconnecting stops active screen share once, never starts mic/camera.
      await screen.rerender(
        <ThemeProvider>
          <MeetCallRoomScreen
            scopeKey="u1:ws1:m1"
            admission="admitted"
            status="ready"
            connectionState="reconnecting"
            meetOrigin={MEET_ORIGIN}
            selfUserId="u-self"
            participants={PARTICIPANTS}
            micEnabled={false}
            cameraEnabled={false}
            screenShareEnabled
            permissions={{ canShareScreen: true }}
            onSetMicrophone={onSetMicrophone}
            onSetCamera={onSetCamera}
            onSetScreenShare={onSetScreenShare}
          />
        </ThemeProvider>
      );
      expect(screen.getByTestId('meet-reconnecting-banner')).toBeTruthy();
      expect(onSetScreenShare).toHaveBeenCalledTimes(1);
      expect(onSetScreenShare).toHaveBeenCalledWith(false);

      // Returning to open and returning app from background -> active never auto-starts any media.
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
            permissions={{ canShareScreen: true }}
            onSetMicrophone={onSetMicrophone}
            onSetCamera={onSetCamera}
            onSetScreenShare={onSetScreenShare}
          />
        </ThemeProvider>
      );
      await act(async () => {
        appStateListener?.('background');
        appStateListener?.('active');
      });

      expect(onSetMicrophone).not.toHaveBeenCalled();
      expect(onSetCamera).not.toHaveBeenCalled();
      expect(onSetScreenShare).toHaveBeenCalledTimes(1);

      // Starting screen share requires confirmation dialog first.
      await fireEvent.press(screen.getByTestId('meet-control-screen-share'));
      expect(screen.getByTestId('meet-screen-share-confirm')).toBeTruthy();
      expect(onSetScreenShare).toHaveBeenCalledTimes(1);
      await fireEvent.press(
        within(screen.getByTestId('meet-screen-share-confirm')).getByRole(
          'button',
          { name: en.meetShareScreen }
        )
      );
      expect(onSetScreenShare).toHaveBeenCalledWith(true);
    } finally {
      addListenerSpy.mockRestore();
    }
  });

  it('supports joining, device-choice, error, offline, host exit double-tap lock, and scopeKey reset', async () => {
    const en = getMessages('en');
    const onChooseDevice = jest.fn();
    const endCall = createDeferred();
    const onEndForEveryone = jest.fn(() => endCall.promise);
    const onLeaveCall = jest.fn();
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <MeetCallRoomScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        connectionState="joining"
        meetOrigin={MEET_ORIGIN}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        micEnabled={false}
        cameraEnabled={false}
        screenShareEnabled={false}
        onChooseDevice={onChooseDevice}
        onRetry={onRetry}
      />
    );
    expect(screen.getByTestId('meet-call-joining')).toBeTruthy();

    // Device choice
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          connectionState="device-choice"
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled={false}
          onChooseDevice={onChooseDevice}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('meet-switch-device-btn'));
    expect(onChooseDevice).toHaveBeenCalledWith('switch');

    // Error state with retry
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
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled={false}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(
      within(screen.getByTestId('meet-call-error')).getByText(en.commonRetry)
    );
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Non-host leave goes directly without exit sheet.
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
          permissions={{ canEndForAll: false }}
          onLeaveCall={onLeaveCall}
          onEndForEveryone={onEndForEveryone}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('meet-call-host-menu-btn')).toBeNull();
    await fireEvent.press(screen.getByTestId('meet-control-leave'));
    expect(onLeaveCall).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('meet-exit-choice-sheet')).toBeNull();

    // Host leave asks Leave or End; second tap on End never fires twice.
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
          permissions={{ canEndForAll: true }}
          onLeaveCall={onLeaveCall}
          onEndForEveryone={onEndForEveryone}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('meet-control-leave'));
    await fireEvent.press(screen.getByTestId('meet-exit-end-all'));
    await fireEvent.press(screen.getByTestId('meet-exit-end-all'));
    expect(onEndForEveryone).toHaveBeenCalledTimes(1);
    await act(async () => {
      endCall.resolve();
      await endCall.promise;
    });
    expect(screen.queryByTestId('meet-exit-choice-sheet')).toBeNull();

    // Open participants sheet then change scopeKey -> sheet closes.
    await fireEvent.press(screen.getByTestId('meet-call-participants-btn'));
    expect(screen.getByTestId('meet-participants-sheet')).toBeTruthy();
    await screen.rerender(
      <ThemeProvider>
        <MeetCallRoomScreen
          scopeKey="u2:ws2:m2"
          admission="admitted"
          status="ready"
          connectionState="open"
          offline
          meetOrigin={MEET_ORIGIN}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          micEnabled={false}
          cameraEnabled={false}
          screenShareEnabled={false}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('meet-participants-sheet')).toBeNull();
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
  });
});
