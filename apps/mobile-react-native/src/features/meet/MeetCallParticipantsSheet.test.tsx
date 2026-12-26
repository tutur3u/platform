import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetCallParticipantsSheet } from './MeetCallParticipantsSheet';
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
  { id: 'u-self', name: 'Linh Tran', role: 'host', micEnabled: true },
  { id: 'u-other', name: 'Minh Le', role: 'participant', micEnabled: true },
];

describe('MeetCallParticipantsSheet', () => {
  it.each<{
    admission: Exclude<MeetCallAdmission, 'admitted'>;
    expectedKey:
      | 'meetWaitingForHost'
      | 'meetAccessDenied'
      | 'meetRemovedFromCall'
      | 'meetCallEnded';
  }>([
    { admission: 'waiting', expectedKey: 'meetWaitingForHost' },
    { admission: 'declined', expectedKey: 'meetAccessDenied' },
    { admission: 'removed', expectedKey: 'meetRemovedFromCall' },
    { admission: 'ended', expectedKey: 'meetCallEnded' },
  ])(
    'shows only title and one matching sentence with no people, invite, or waiting list when $admission',
    async ({ admission, expectedKey }) => {
      const en = getMessages('en');
      const screen = await renderWithTheme(
        <MeetCallParticipantsSheet
          scopeKey="u1:ws1:m1"
          admission={admission}
          visible
          onClose={jest.fn()}
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          waitingParticipants={[{ id: 'w-1', name: 'Guest Waiting' }]}
          approvedParticipants={[{ id: 'a-1', name: 'Approved Guest' }]}
          canAdmitWaiting
          canDeclineWaiting
          canMuteParticipant
          canRemoveParticipant
          canForgetApproval
          onShareInvite={jest.fn()}
          onAdmitWaiting={jest.fn()}
          onDeclineWaiting={jest.fn()}
          onMuteParticipant={jest.fn()}
          onRemoveParticipant={jest.fn()}
          onForgetApproval={jest.fn()}
        />
      );

      expect(screen.getByText(en.meetParticipants)).toBeTruthy();
      expect(screen.getByText(en[expectedKey])).toBeTruthy();
      expect(screen.queryByTestId('meet-participants-invite')).toBeNull();
      expect(screen.queryByTestId('meet-call-participant-u-other')).toBeNull();
      expect(screen.queryByTestId('meet-call-waiting-w-1')).toBeNull();

      const serialized = JSON.stringify(screen.toJSON());
      expect(serialized).not.toContain('Linh Tran');
      expect(serialized).not.toContain('Minh Le');
      expect(serialized).not.toContain('Guest Waiting');
      expect(serialized).not.toContain('Approved Guest');
      expect(serialized).not.toContain(ROOM_CODE);
    }
  );

  it('gates each host action on its matching permission prop, names the person, and prevents double taps', async () => {
    const onAdmitWaiting = jest.fn();
    const onDeclineWaiting = jest.fn();
    const onMuteParticipant = jest.fn();
    const onRemoveParticipant = jest.fn();
    const onForgetApproval = jest.fn();
    const onShareInvite = jest.fn();

    // Without host permissions, no moderation, waiting, or approved controls appear.
    const screen = await renderWithTheme(
      <MeetCallParticipantsSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={jest.fn()}
        meetOrigin={MEET_ORIGIN}
        roomCode={ROOM_CODE}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        waitingParticipants={[{ id: 'w-1', name: 'Guest Waiting' }]}
        approvedParticipants={[{ id: 'a-1', name: 'Approved Guest' }]}
        onShareInvite={onShareInvite}
        onAdmitWaiting={onAdmitWaiting}
        onDeclineWaiting={onDeclineWaiting}
        onMuteParticipant={onMuteParticipant}
        onRemoveParticipant={onRemoveParticipant}
        onForgetApproval={onForgetApproval}
      />
    );

    expect(screen.queryByTestId('meet-participant-actions-u-other')).toBeNull();
    expect(screen.queryByTestId('meet-call-waiting-w-1')).toBeNull();
    expect(screen.queryByTestId('meet-call-approved-a-1')).toBeNull();

    // Invite builds HTTPS URL from meetOrigin + roomCode.
    await fireEvent.press(screen.getByTestId('meet-participants-invite'));
    expect(onShareInvite).toHaveBeenCalledWith(
      `${MEET_ORIGIN}/r/${ROOM_CODE}?openInBrowser=1`
    );

    // Enable host permissions.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallParticipantsSheet
          scopeKey="u1:ws1:m1"
          admission="admitted"
          visible
          onClose={jest.fn()}
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          waitingParticipants={[{ id: 'w-1', name: 'Guest Waiting' }]}
          approvedParticipants={[{ id: 'a-1', name: 'Approved Guest' }]}
          canAdmitWaiting
          canDeclineWaiting
          canMuteParticipant
          canRemoveParticipant
          canForgetApproval
          onShareInvite={onShareInvite}
          onAdmitWaiting={onAdmitWaiting}
          onDeclineWaiting={onDeclineWaiting}
          onMuteParticipant={onMuteParticipant}
          onRemoveParticipant={onRemoveParticipant}
          onForgetApproval={onForgetApproval}
        />
      </ThemeProvider>
    );

    // Self never gets moderation menu.
    expect(screen.queryByTestId('meet-participant-actions-u-self')).toBeNull();

    // Double-tap on Admit invokes once even for synchronous callback.
    await fireEvent.press(screen.getByTestId('meet-call-admit-w-1'));
    await fireEvent.press(screen.getByTestId('meet-call-admit-w-1'));
    expect(onAdmitWaiting).toHaveBeenCalledTimes(1);
    expect(onAdmitWaiting).toHaveBeenCalledWith('w-1');

    // Open moderation sheet for Minh Le: displays person's name and double-tap on mute sends once.
    await fireEvent.press(
      screen.getByTestId('meet-participant-actions-u-other')
    );
    const modSheet = screen.getByTestId('meet-participant-moderation-sheet');
    expect(within(modSheet).getByText('Minh Le')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('meet-moderate-mute-u-other'));
    expect(onMuteParticipant).toHaveBeenCalledTimes(1);
    expect(onMuteParticipant).toHaveBeenCalledWith('u-other');

    // Double-tap on Forget approval invokes once.
    await fireEvent.press(screen.getByTestId('meet-call-forget-a-1'));
    await fireEvent.press(screen.getByTestId('meet-call-forget-a-1'));
    expect(onForgetApproval).toHaveBeenCalledTimes(1);
  });

  it('closes moderation sheet on permission revocation or scopeKey change and ignores late errors', async () => {
    const removeDeferred = createDeferred<void>();
    const onRemoveParticipant = jest.fn(() => removeDeferred.promise);

    const screen = await renderWithTheme(
      <MeetCallParticipantsSheet
        scopeKey="u1:ws1:m1"
        admission="admitted"
        visible
        onClose={jest.fn()}
        meetOrigin={MEET_ORIGIN}
        roomCode={ROOM_CODE}
        selfUserId="u-self"
        participants={PARTICIPANTS}
        canRemoveParticipant
        onRemoveParticipant={onRemoveParticipant}
      />
    );

    await fireEvent.press(
      screen.getByTestId('meet-participant-actions-u-other')
    );
    await fireEvent.press(screen.getByTestId('meet-moderate-remove-u-other'));
    await fireEvent.press(screen.getByTestId('meet-moderate-remove-u-other'));
    expect(onRemoveParticipant).toHaveBeenCalledTimes(1);

    // Switch scopeKey before promise settles -> sheet closes and late error is ignored.
    await screen.rerender(
      <ThemeProvider>
        <MeetCallParticipantsSheet
          scopeKey="u2:ws2:m2"
          admission="admitted"
          visible
          onClose={jest.fn()}
          meetOrigin={MEET_ORIGIN}
          roomCode={ROOM_CODE}
          selfUserId="u-self"
          participants={PARTICIPANTS}
          canRemoveParticipant={false}
          onRemoveParticipant={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      removeDeferred.reject(new Error('late error'));
      await Promise.resolve();
    });

    expect(
      screen.queryByTestId('meet-participant-moderation-sheet')
    ).toBeNull();
    expect(screen.queryByTestId('meet-participants-error')).toBeNull();
  });
});
