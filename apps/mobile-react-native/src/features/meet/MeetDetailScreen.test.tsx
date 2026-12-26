import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetDetailScreen } from './MeetDetailScreen';
import type { MeetDetailData } from './types';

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

const HOST_DETAIL: MeetDetailData = {
  id: 'm-1',
  roomCode: 'abcdefghi-123456789-abcdefgh',
  name: 'Architecture Review',
  phase: 'lobby',
  role: 'host',
  timeRemainingLabel: '42 min left',
  participants: [{ id: 'p-1', name: 'An Nguyen', role: 'host', muted: false }],
  waitingParticipants: [{ id: 'w-1', name: 'Guest Waiting' }],
  settings: {
    lockRoom: false,
    saveChat: true,
    shareNotes: true,
    shareRecordings: false,
    allowParticipantRecording: false,
    extraFields: { customSfuProfile: 'low-latency' },
  },
  estimatedCosts: {
    sfuEgressLabel: '$0.001200',
    durableRequestsLabel: '$0.000100',
    miraCostLabel: '$0.002000',
    liveCostLabel: '$0.000000',
  },
};

const SECOND_DETAIL: MeetDetailData = {
  ...HOST_DETAIL,
  id: 'm-2',
  roomCode: 'zyxwvutsr-987654321-zyxwvuts',
  name: 'Sprint Planning',
  settings: {
    lockRoom: true,
    saveChat: false,
    shareNotes: false,
    shareRecordings: false,
    allowParticipantRecording: false,
  },
};

describe('MeetDetailScreen', () => {
  it('builds invite URL only from meetOrigin + roomCode, ignores untrusted server URLs, and gates host controls on role and canManage', async () => {
    const onShareInvite = jest.fn();
    const onSaveSettings = jest.fn();
    const untrustedDetail = {
      ...HOST_DETAIL,
      roomInviteUrl: 'https://evil.example/hijacked',
    } as MeetDetailData;

    const screen = await renderWithTheme(
      <MeetDetailScreen
        scopeKey="u1:ws1"
        meetOrigin={MEET_ORIGIN}
        status="ready"
        detail={untrustedDetail}
        onShareInvite={onShareInvite}
        onSaveSettings={onSaveSettings}
        onAdmitWaiting={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('meet-detail-invite'));
    expect(onShareInvite).toHaveBeenCalledWith(
      'https://tuturuuu.com/meet/r/abcdefghi-123456789-abcdefgh?openInBrowser=1'
    );

    await fireEvent.press(screen.getByTestId('meet-detail-settings-btn'));
    await fireEvent.press(screen.getByTestId('meet-settings-save'));
    expect(onSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        saveChat: true,
        extraFields: { customSfuProfile: 'low-latency' },
      })
    );

    // Non-https meetOrigin hides invite; canManage=false hides host controls.
    await screen.rerender(
      <ThemeProvider>
        <MeetDetailScreen
          scopeKey="u1:ws1"
          meetOrigin="http://insecure.example/meet"
          status="ready"
          canManage={false}
          detail={HOST_DETAIL}
          onShareInvite={onShareInvite}
          onSaveSettings={onSaveSettings}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('meet-detail-invite')).toBeNull();
    expect(screen.queryByTestId('meet-detail-settings-btn')).toBeNull();
    expect(screen.queryByTestId('meet-detail-costs-btn')).toBeNull();
    expect(screen.queryByTestId('meet-waiting-w-1')).toBeNull();
  });

  it.each([
    { label: 'waiting', status: 'ready' as const, phase: 'waiting' as const },
    { label: 'denied', status: 'ready' as const, phase: 'denied' as const },
    {
      label: 'no-permission',
      status: 'no-permission' as const,
      phase: 'lobby' as const,
    },
  ])(
    'shows no title, people, invite, header actions, or leaking labels when $label',
    async ({ status, phase }) => {
      const en = getMessages('en');
      const screen = await renderWithTheme(
        <MeetDetailScreen
          scopeKey="u1:ws1"
          meetOrigin={MEET_ORIGIN}
          status={status}
          offline
          canManage
          detail={{ ...HOST_DETAIL, phase }}
          onShareInvite={jest.fn()}
          onSaveSettings={jest.fn()}
          onAdmitWaiting={jest.fn()}
          onJoinCall={jest.fn()}
        />
      );

      expect(screen.getByText(en.meetTitle)).toBeTruthy();
      expect(screen.queryByTestId('meet-detail-invite')).toBeNull();
      expect(screen.queryByTestId('meet-detail-settings-btn')).toBeNull();
      expect(screen.queryByTestId('meet-detail-costs-btn')).toBeNull();
      expect(screen.queryByTestId('meet-waiting-w-1')).toBeNull();
      expect(screen.queryByTestId('meet-participant-p-1')).toBeNull();

      const serialized = JSON.stringify(screen.toJSON());
      expect(serialized).not.toContain('Architecture Review');
      expect(serialized).not.toContain('42 min left');
      expect(serialized).not.toContain('An Nguyen');
      expect(serialized).not.toContain('Guest Waiting');
      expect(serialized).not.toContain('abcdefghi-123456789-abcdefgh');
      expect(serialized).not.toContain(MEET_ORIGIN);
      expect(serialized).not.toContain(en.meetInvitePeople);
    }
  );

  it('renders ended review decisions, action items, open questions, and refresh action without invite or active roster', async () => {
    const onRefreshReview = jest.fn();
    const screen = await renderWithTheme(
      <MeetDetailScreen
        scopeKey="u1:ws1"
        meetOrigin={MEET_ORIGIN}
        status="ready"
        detail={{
          ...HOST_DETAIL,
          phase: 'ended',
          canReadNotes: true,
          reviewSessions: [
            {
              id: 's-1',
              title: 'Meeting notes 1',
              summary: 'Aligned on rollout.',
              decisions: ['Ship mobile meet in Q1'],
              actionItems: ['Update test plan'],
              openQuestions: ['Confirm region latency'],
            },
          ],
        }}
        onShareInvite={jest.fn()}
        onRefreshReview={onRefreshReview}
      />
    );

    expect(screen.getByText('Aligned on rollout.')).toBeTruthy();
    expect(
      screen.getByTestId('meet-review-s-1-decision-0').props.children
    ).toBe('Ship mobile meet in Q1');
    expect(screen.getByTestId('meet-review-s-1-action-0').props.children).toBe(
      'Update test plan'
    );
    expect(
      screen.getByTestId('meet-review-s-1-question-0').props.children
    ).toBe('Confirm region latency');
    expect(screen.queryByTestId('meet-detail-invite')).toBeNull();
    expect(screen.queryByTestId('meet-participant-p-1')).toBeNull();

    await fireEvent.press(screen.getByTestId('meet-review-refresh'));
    expect(onRefreshReview).toHaveBeenCalledTimes(1);
  });

  it('drops cancelled settings edits on reopen, locks dismissal during save, keeps touched switches on fresh data, and renders errors inside sheet', async () => {
    const en = getMessages('en');
    const saveDeferred = createDeferred<void>();
    const onSaveSettings = jest.fn(() => saveDeferred.promise);

    const screen = await renderWithTheme(
      <MeetDetailScreen
        scopeKey="u1:ws1"
        meetOrigin={MEET_ORIGIN}
        status="ready"
        detail={HOST_DETAIL}
        onSaveSettings={onSaveSettings}
      />
    );

    // Open settings, toggle lockRoom, close without saving -> reopen must show original false.
    await fireEvent.press(screen.getByTestId('meet-detail-settings-btn'));
    await fireEvent.press(screen.getByTestId('meet-setting-lock'));
    expect(
      screen.getByTestId('meet-setting-lock').props.accessibilityState?.checked
    ).toBe(true);

    await fireEvent.press(
      within(screen.getByTestId('meet-settings-sheet')).getByLabelText(
        en.commonClose
      )
    );
    expect(screen.queryByTestId('meet-settings-sheet')).toBeNull();

    await fireEvent.press(screen.getByTestId('meet-detail-settings-btn'));
    expect(
      screen.getByTestId('meet-setting-lock').props.accessibilityState?.checked
    ).toBe(false);

    // Toggle lockRoom; fresh settings update untouched shareRecordings while preserving touched lockRoom.
    await fireEvent.press(screen.getByTestId('meet-setting-lock'));
    await screen.rerender(
      <ThemeProvider>
        <MeetDetailScreen
          scopeKey="u1:ws1"
          meetOrigin={MEET_ORIGIN}
          status="ready"
          detail={{
            ...HOST_DETAIL,
            settings: {
              ...HOST_DETAIL.settings,
              lockRoom: false,
              shareRecordings: true,
            },
          }}
          onSaveSettings={onSaveSettings}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('meet-setting-lock').props.accessibilityState?.checked
    ).toBe(true);
    expect(
      screen.getByTestId('meet-setting-recordings').props.accessibilityState
        ?.checked
    ).toBe(true);

    // Trigger failing save: double press sends once, close is blocked while saving, error shows inside sheet.
    await fireEvent.press(screen.getByTestId('meet-settings-save'));
    await fireEvent.press(screen.getByTestId('meet-settings-save'));
    expect(onSaveSettings).toHaveBeenCalledTimes(1);

    await fireEvent.press(
      within(screen.getByTestId('meet-settings-sheet')).getByLabelText(
        en.commonClose
      )
    );
    expect(screen.getByTestId('meet-settings-sheet')).toBeTruthy();

    await act(async () => {
      saveDeferred.reject(new Error('server error'));
      await Promise.resolve();
    });
    expect(
      within(screen.getByTestId('meet-settings-sheet')).getByTestId(
        'meet-settings-error'
      )
    ).toBeTruthy();
    expect(
      screen.getByTestId('meet-setting-lock').props.accessibilityState?.checked
    ).toBe(true);
  });

  it('resets lobby toggles, closes sheets, and ignores late errors when switching rooms in same scopeKey or changing scopeKey', async () => {
    const saveDeferred = createDeferred<void>();
    const onSaveSettings = jest.fn(() => saveDeferred.promise);

    const screen = await renderWithTheme(
      <MeetDetailScreen
        scopeKey="u1:ws1"
        meetOrigin={MEET_ORIGIN}
        status="ready"
        detail={HOST_DETAIL}
        onSaveSettings={onSaveSettings}
      />
    );

    // Flip lobby toggles and start saving settings.
    await fireEvent.press(screen.getByTestId('meet-lobby-mic'));
    await fireEvent.press(screen.getByTestId('meet-lobby-camera'));
    expect(
      screen.getByTestId('meet-lobby-mic').props.accessibilityState?.checked
    ).toBe(false);
    expect(
      screen.getByTestId('meet-lobby-camera').props.accessibilityState?.checked
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('meet-detail-settings-btn'));
    await fireEvent.press(screen.getByTestId('meet-settings-save'));

    // Switch to another room in the SAME scopeKey.
    await screen.rerender(
      <ThemeProvider>
        <MeetDetailScreen
          scopeKey="u1:ws1"
          meetOrigin={MEET_ORIGIN}
          status="ready"
          detail={SECOND_DETAIL}
          onSaveSettings={jest.fn()}
        />
      </ThemeProvider>
    );

    // Late rejection from m-1 must be ignored.
    await act(async () => {
      saveDeferred.reject(new Error('late error'));
      await Promise.resolve();
    });

    expect(screen.queryByTestId('meet-settings-sheet')).toBeNull();
    expect(screen.queryByTestId('meet-settings-error')).toBeNull();
    expect(screen.queryByTestId('meet-detail-error')).toBeNull();
    expect(
      screen.getByTestId('meet-lobby-mic').props.accessibilityState?.checked
    ).toBe(true);
    expect(
      screen.getByTestId('meet-lobby-camera').props.accessibilityState?.checked
    ).toBe(false);

    // Open costs sheet, then switch scopeKey -> sheet closes.
    await fireEvent.press(screen.getByTestId('meet-detail-costs-btn'));
    expect(screen.getByTestId('meet-costs-sheet')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <MeetDetailScreen
          scopeKey="u2:ws2"
          meetOrigin={MEET_ORIGIN}
          status="ready"
          detail={SECOND_DETAIL}
          onSaveSettings={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('meet-costs-sheet')).toBeNull();
  });
});
