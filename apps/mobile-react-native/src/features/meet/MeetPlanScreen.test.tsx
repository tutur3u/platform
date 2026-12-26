import React from 'react';
import { BackHandler } from 'react-native';
import {
  act,
  fireEvent,
  render,
  within,
  waitFor,
} from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetPlanScreen } from './MeetPlanScreen';
import type { MeetListItem } from './types';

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

const EXISTING_MEETING: MeetListItem = {
  id: 'm-1',
  name: 'Retrospective',
  timeIso: '2026-12-26T10:00:00Z',
  timeLabel: 'Dec 26, 10:00 AM',
  extraFields: { calendarEventId: 'cal-99', roomRegion: 'ap-se1' },
};

const SECOND_MEETING: MeetListItem = {
  id: 'm-2',
  name: 'Design Review',
  timeIso: '2026-12-27T14:00:00Z',
  timeLabel: 'Dec 27, 2:00 PM',
};

describe('MeetPlanScreen', () => {
  it('formats local start time, validates empty name and invalid nowIso, and sends scheduleEndTimeIso on create', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <MeetPlanScreen
        scopeKey="u1:ws1"
        status="ready"
        meeting={null}
        defaultStartTimeIso="2026-12-25T10:00:00Z"
        nowIso="2026-12-25T12:00:00Z"
        onSave={onSave}
        onPickStartTime={jest.fn()}
      />
    );

    // DateField displays localized local time, never raw UTC ISO.
    const startField = screen.getByTestId('meet-plan-start-time');
    expect(startField.props.accessibilityValue?.text).not.toContain(
      '2026-12-25T10:00:00Z'
    );

    // Empty name is rejected.
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(screen.getByText(en.commonRequired)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    // Past start time is rejected; string-valued Select works for duration.
    await fireEvent.changeText(screen.getByTestId('meet-plan-name'), 'Kickoff');
    await fireEvent.press(screen.getByTestId('meet-plan-duration'));
    await fireEvent.press(
      screen.getByText(formatMessage(en.meetMinutes, { count: 90 }, 'en'))
    );
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(screen.getByText(en.meetFutureStartRequired)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    // Invalid nowIso must NOT bypass the future-start check.
    await screen.rerender(
      <ThemeProvider>
        <MeetPlanScreen
          scopeKey="u1:ws1"
          status="ready"
          meeting={null}
          defaultStartTimeIso="2026-12-28T10:00:00Z"
          nowIso="invalid-now"
          onSave={onSave}
          onPickStartTime={async () => '2026-12-26T15:00:00Z'}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('meet-plan-start-time'));
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(onSave).not.toHaveBeenCalled();

    // Valid future time saves with scheduleEndTimeIso = start + 90m while preserving touched name/duration.
    await screen.rerender(
      <ThemeProvider>
        <MeetPlanScreen
          scopeKey="u1:ws1"
          status="ready"
          meeting={null}
          defaultStartTimeIso="2026-12-29T10:00:00Z"
          nowIso="2026-12-25T12:00:00Z"
          onSave={onSave}
          onPickStartTime={async () => '2026-12-26T15:00:00Z'}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Kickoff',
        startTimeIso: '2026-12-26T15:00:00Z',
        durationMinutes: 90,
        scheduleEndTimeIso: '2026-12-26T16:30:00.000Z',
      })
    );
  });

  it('keeps touched fields when fresh data arrives, blocks double save and back while saving, and preserves draft on error', async () => {
    const en = getMessages('en');
    const saveDeferred = createDeferred<void>();
    const onSave = jest.fn(() => saveDeferred.promise);
    const onBack = jest.fn();

    const screen = await renderWithTheme(
      <MeetPlanScreen
        scopeKey="u1:ws1"
        status="ready"
        meeting={EXISTING_MEETING}
        nowIso="2026-12-25T12:00:00Z"
        onSave={onSave}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('meet-plan-name'),
      'Retrospective Q4'
    );

    // Fresh server time arrives while user typed name: keep touched name, update untouched start time.
    await screen.rerender(
      <ThemeProvider>
        <MeetPlanScreen
          scopeKey="u1:ws1"
          status="ready"
          meeting={{
            ...EXISTING_MEETING,
            name: 'Server Renamed',
            timeIso: '2026-12-26T11:30:00Z',
          }}
          nowIso="2026-12-25T12:00:00Z"
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('meet-plan-name').props.value).toBe(
      'Retrospective Q4'
    );

    // Double press save sends once and blocks navigating back while in flight.
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'm-1',
        name: 'Retrospective Q4',
        startTimeIso: '2026-12-26T11:30:00Z',
        extraFields: { calendarEventId: 'cal-99', roomRegion: 'ap-se1' },
      })
    );

    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('meet-plan-discard-dialog')).toBeNull();

    // Failed save keeps typed draft and shows inline error banner.
    await act(async () => {
      saveDeferred.reject(new Error('save failed'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('meet-plan-save-error')).toBeTruthy();
    expect(screen.getByTestId('meet-plan-name').props.value).toBe(
      'Retrospective Q4'
    );
  });

  it('asks before discarding unsaved edits on Back, after Done, and on Android hardware back', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    const captured: {
      handler: (() => boolean | null | undefined) | null;
    } = { handler: null };
    const spy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_eventName, handler) => {
        captured.handler = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    try {
      const screen = await renderWithTheme(
        <MeetPlanScreen
          scopeKey="u1:ws1"
          status="ready"
          meeting={EXISTING_MEETING}
          nowIso="2026-12-25T12:00:00Z"
          onSave={jest.fn()}
          onBack={onBack}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('meet-plan-name'),
        'Unsaved Edit'
      );
      await fireEvent(screen.getByTestId('meet-plan-name'), 'submitEditing');

      // Header back opens discard dialog.
      await fireEvent.press(screen.getByLabelText(en.navBack));
      expect(screen.getByTestId('meet-plan-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();

      // Cancel discard dialog, then trigger Android hardware back.
      await fireEvent.press(
        within(screen.getByTestId('meet-plan-discard-dialog')).getByText(
          en.commonCancel
        )
      );
      expect(screen.queryByTestId('meet-plan-discard-dialog')).toBeNull();

      await act(async () => {
        expect(captured.handler?.()).toBe(true);
      });
      expect(screen.getByTestId('meet-plan-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();

      // Confirm discard leaves.
      await fireEvent.press(
        within(screen.getByTestId('meet-plan-discard-dialog')).getByText(
          en.guestDiscardAction
        )
      );
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('resets state and ignores late picker answers when switching meetings in the same scopeKey or changing scopeKey', async () => {
    const en = getMessages('en');
    const pickDeferred = createDeferred<string | null>();
    const onPickStartTime = jest.fn(() => pickDeferred.promise);
    const onSave = jest.fn();

    const screen = await renderWithTheme(
      <MeetPlanScreen
        scopeKey="u1:ws1"
        status="ready"
        meeting={EXISTING_MEETING}
        nowIso="2026-12-25T12:00:00Z"
        onSave={onSave}
        onPickStartTime={onPickStartTime}
        onBack={jest.fn()}
      />
    );

    // Trigger empty-name error, open discard dialog, and start async time pick.
    await fireEvent.changeText(screen.getByTestId('meet-plan-name'), '');
    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(screen.getByText(en.commonRequired)).toBeTruthy();
    const picker = fireEvent.press(screen.getByTestId('meet-plan-start-time'));
    await waitFor(() => expect(onPickStartTime).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(screen.getByTestId('meet-plan-discard-dialog')).toBeTruthy();

    // Switch to another meeting in the SAME scopeKey.
    await screen.rerender(
      <ThemeProvider>
        <MeetPlanScreen
          scopeKey="u1:ws1"
          status="ready"
          meeting={SECOND_MEETING}
          nowIso="2026-12-25T12:00:00Z"
          onSave={onSave}
          onPickStartTime={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );

    // Late picker response from m-1 must be ignored.
    await act(async () => {
      pickDeferred.resolve('2026-12-30T18:00:00Z');
      await picker;
    });

    expect(screen.getByTestId('meet-plan-name').props.value).toBe(
      'Design Review'
    );
    expect(screen.queryByText(en.commonRequired)).toBeNull();
    expect(screen.queryByTestId('meet-plan-discard-dialog')).toBeNull();

    await fireEvent.press(screen.getByTestId('meet-plan-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'm-2',
        name: 'Design Review',
        startTimeIso: '2026-12-27T14:00:00Z',
      })
    );

    // Switch scopeKey -> resets to empty new meeting draft.
    await fireEvent.changeText(screen.getByTestId('meet-plan-name'), 'Dirty');
    await screen.rerender(
      <ThemeProvider>
        <MeetPlanScreen
          scopeKey="u2:ws2"
          status="ready"
          meeting={null}
          nowIso="2026-12-25T12:00:00Z"
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('meet-plan-name').props.value).toBe('');
  });

  it('shows only general title and hides meeting details on no-permission even when offline', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <MeetPlanScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        meeting={EXISTING_MEETING}
        nowIso="2026-12-25T12:00:00Z"
        onSave={jest.fn()}
      />
    );

    expect(screen.getByText(en.meetTitle)).toBeTruthy();
    expect(screen.queryByText(en.meetEditMeeting)).toBeNull();
    expect(screen.queryByTestId('meet-plan-name')).toBeNull();
    expect(screen.queryByTestId('meet-plan-save')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('Retrospective');
  });
});
