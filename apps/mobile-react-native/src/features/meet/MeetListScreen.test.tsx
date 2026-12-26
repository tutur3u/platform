import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { MeetListScreen } from './MeetListScreen';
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

const MEETINGS: readonly MeetListItem[] = [
  {
    id: 'm-1',
    name: 'Weekly Sync',
    timeIso: '2026-12-26T09:00:00Z',
    timeLabel: 'Dec 26, 9:00 AM',
    recordingCount: 2,
    syncPending: true,
  },
];

describe('MeetListScreen', () => {
  it('renders syncPending badge without crashing, asks delete with meeting name, and gates controls on canManage', async () => {
    const en = getMessages('en');
    const onScheduleMeeting = jest.fn();
    const onDeleteMeeting = jest.fn();
    const screen = await renderWithTheme(
      <MeetListScreen
        scopeKey="u1:ws1"
        status="ready"
        meetings={MEETINGS}
        onOpenMeeting={jest.fn()}
        onStartInstantMeeting={jest.fn()}
        onScheduleMeeting={onScheduleMeeting}
        onDeleteMeeting={onDeleteMeeting}
      />
    );

    expect(screen.getByTestId('meet-sync-pending-m-1')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('meet-list-new'));
    await fireEvent.press(screen.getByTestId('meet-schedule-button'));
    expect(onScheduleMeeting).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('meet-delete-m-1'));
    const dialog = screen.getByTestId('meet-delete-dialog');
    expect(within(dialog).getByTestId('meet-delete-name').props.children).toBe(
      'Weekly Sync'
    );
    await fireEvent.press(within(dialog).getByText(en.commonDelete));
    expect(onDeleteMeeting).toHaveBeenCalledWith('m-1');

    await screen.rerender(
      <ThemeProvider>
        <MeetListScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          canManage={false}
          meetings={MEETINGS}
          onOpenMeeting={jest.fn()}
          onScheduleMeeting={onScheduleMeeting}
          onDeleteMeeting={onDeleteMeeting}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('meet-row-m-1')).toBeTruthy();
    expect(screen.queryByTestId('meet-list-new')).toBeNull();
    expect(screen.queryByTestId('meet-delete-m-1')).toBeNull();
  });

  it('hides header action, meetings, and cached content on no-permission even when offline', async () => {
    const screen = await renderWithTheme(
      <MeetListScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        meetings={MEETINGS}
        onOpenMeeting={jest.fn()}
        onStartInstantMeeting={jest.fn()}
        onScheduleMeeting={jest.fn()}
        onDeleteMeeting={jest.fn()}
      />
    );

    expect(screen.queryByTestId('meet-list-new')).toBeNull();
    expect(screen.queryByTestId('meet-row-m-1')).toBeNull();
    expect(screen.queryByTestId('meet-list-search')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('Weekly Sync');
  });

  it('locks sheet dismissal while submitting, shows errors inside open sheet and delete dialog, and prevents duplicate sends', async () => {
    const en = getMessages('en');
    const instantDeferred = createDeferred<void>();
    const onStartInstantMeeting = jest.fn(() => instantDeferred.promise);
    const deleteDeferred = createDeferred<void>();
    const onDeleteMeeting = jest.fn(() => deleteDeferred.promise);

    const screen = await renderWithTheme(
      <MeetListScreen
        scopeKey="u1:ws1"
        status="ready"
        meetings={MEETINGS}
        onOpenMeeting={jest.fn()}
        onStartInstantMeeting={onStartInstantMeeting}
        onScheduleMeeting={jest.fn()}
        onDeleteMeeting={onDeleteMeeting}
      />
    );

    // Double press on instant meeting sends once and blocks closing while in flight.
    await fireEvent.press(screen.getByTestId('meet-list-new'));
    await fireEvent.press(screen.getByTestId('meet-instant-button'));
    await fireEvent.press(screen.getByTestId('meet-instant-button'));
    expect(onStartInstantMeeting).toHaveBeenCalledTimes(1);

    await fireEvent.press(
      within(screen.getByTestId('meet-new-sheet')).getByLabelText(
        en.commonClose
      )
    );
    expect(screen.getByTestId('meet-new-sheet')).toBeTruthy();

    await act(async () => {
      instantDeferred.reject(new Error('network'));
      await Promise.resolve();
    });
    expect(
      within(screen.getByTestId('meet-new-sheet')).getByTestId('meet-new-error')
    ).toBeTruthy();

    // Close sheet, open delete dialog; double press sends once; rejection renders inside dialog.
    await fireEvent.press(
      within(screen.getByTestId('meet-new-sheet')).getByLabelText(
        en.commonClose
      )
    );
    await fireEvent.press(screen.getByTestId('meet-delete-m-1'));
    const confirmBtn = within(
      screen.getByTestId('meet-delete-dialog')
    ).getByText(en.commonDelete);
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onDeleteMeeting).toHaveBeenCalledTimes(1);

    await act(async () => {
      deleteDeferred.reject(new Error('forbidden'));
      await Promise.resolve();
    });
    expect(
      within(screen.getByTestId('meet-delete-dialog')).getByTestId(
        'meet-delete-error'
      )
    ).toBeTruthy();
  });

  it('resets search, closes open sheets/dialogs, and ignores late errors when scopeKey changes', async () => {
    const instantDeferred = createDeferred<void>();
    const onStartInstantMeeting = jest.fn(() => instantDeferred.promise);

    const screen = await renderWithTheme(
      <MeetListScreen
        scopeKey="u1:ws1"
        status="ready"
        meetings={MEETINGS}
        onOpenMeeting={jest.fn()}
        onStartInstantMeeting={onStartInstantMeeting}
        onScheduleMeeting={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('meet-list-search'),
      'Weekly'
    );
    await fireEvent.press(screen.getByTestId('meet-list-new'));
    await fireEvent.press(screen.getByTestId('meet-instant-button'));
    expect(screen.getByTestId('meet-new-sheet')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <MeetListScreen
          scopeKey="u2:ws2"
          status="ready"
          meetings={MEETINGS}
          onOpenMeeting={jest.fn()}
          onStartInstantMeeting={jest.fn()}
          onScheduleMeeting={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      instantDeferred.reject(new Error('late error'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('meet-list-search').props.value).toBe('');
    expect(screen.queryByTestId('meet-new-sheet')).toBeNull();
    expect(screen.queryByTestId('meet-new-error')).toBeNull();
    expect(screen.queryByTestId('meet-list-error')).toBeNull();
  });
});
