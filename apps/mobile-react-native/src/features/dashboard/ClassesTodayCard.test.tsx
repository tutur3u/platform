import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  ClassesTodayCard,
  HomeOfflineStatusCard,
  type ClassSessionRow,
} from './ClassesTodayCard';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const SAMPLE_SESSIONS: readonly ClassSessionRow[] = [
  {
    id: 's-1',
    startTimeLabel: '09:00',
    endTimeLabel: '10:30',
    groupName: 'Math 101',
    title: 'Algebra',
    phase: 'inProgress',
  },
  {
    id: 's-2',
    startTimeLabel: '14:00',
    endTimeLabel: '15:00',
    groupName: null,
    title: null,
    phase: 'done',
  },
];

describe('ClassesTodayCard', () => {
  it('renders nothing when access is denied or still unknown', async () => {
    const denied = await renderWithTheme(
      <ClassesTodayCard access="denied" sessions={SAMPLE_SESSIONS} />
    );
    expect(denied.queryByTestId('classes-today-card')).toBeNull();

    const unknown = await renderWithTheme(
      <ClassesTodayCard access="unknown" sessions={null} />
    );
    expect(unknown.queryByTestId('classes-today-card')).toBeNull();
  });

  it('shows skeleton when granted with sessions === null even before loading flips true', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <ClassesTodayCard
        access="granted"
        loading={false}
        hasError={false}
        sessions={null}
      />
    );

    expect(screen.getByTestId('classes-today-skeleton')).toBeTruthy();
    expect(screen.queryByText(en.classesTodayEmpty)).toBeNull();
  });

  it('renders In progress only once per active session, supports 12-hour times, and shows stale warning on refresh error', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <ClassesTodayCard
        access="granted"
        hasError
        sessions={[
          {
            id: 's-12h',
            startTimeLabel: '10:30 AM',
            endTimeLabel: '12:00 PM',
            groupName: 'Math 101',
            title: 'Algebra',
            phase: 'inProgress',
          },
          SAMPLE_SESSIONS[1]!,
        ]}
      />
    );

    expect(screen.getByTestId('classes-session-s-12h')).toBeTruthy();
    expect(screen.getByText('10:30 AM')).toBeTruthy();
    expect(screen.getByText('Math 101')).toBeTruthy();
    expect(screen.getByText(`Algebra · ${en.classesInProgress}`)).toBeTruthy();
    // "In progress" must appear once in the subtitle with no duplicate trailing badge.
    expect(screen.getAllByText(new RegExp(en.classesInProgress))).toHaveLength(
      1
    );
    expect(screen.getByText(en.classesUntitled)).toBeTruthy();
    expect(screen.getByTestId('classes-today-stale-warning')).toBeTruthy();
  });

  it('toggles between mine and all scope when supported and falls back to all when unsupported', async () => {
    const en = getMessages('en');
    const onToggleScope = jest.fn();
    const screen = await renderWithTheme(
      <ClassesTodayCard
        access="granted"
        scopeSupported
        scope="mine"
        sessions={SAMPLE_SESSIONS}
        onToggleScope={onToggleScope}
      />
    );

    expect(screen.getByText(en.classesTodayTitle)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('classes-today-scope-toggle'));
    expect(onToggleScope).toHaveBeenCalledWith('all');

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <ClassesTodayCard
          access="granted"
          scopeSupported={false}
          scope="mine"
          sessions={SAMPLE_SESSIONS}
          onToggleScope={onToggleScope}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(en.classesTodayAllTitle)).toBeTruthy();
    expect(screen.queryByTestId('classes-today-scope-toggle')).toBeNull();
  });

  it('shows cold error when no cached sessions exist and empty state when sessions is empty array', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <ClassesTodayCard access="granted" hasError sessions={null} />
    );
    expect(screen.getByTestId('classes-today-cold-error')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <ClassesTodayCard access="granted" sessions={[]} />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('classes-today-cold-error')).toBeNull();
    expect(screen.getByText(en.classesTodayEmpty)).toBeTruthy();
  });
});

describe('HomeOfflineStatusCard', () => {
  it('renders never synced state with Not available offline badge in Vietnamese', async () => {
    const vi = getMessages('vi');
    const screen = await renderWithTheme(
      <HomeOfflineStatusCard offline lastSyncedLabel={null} locale="vi" />
    );

    expect(screen.getByText(vi.offlineStatusNeverSynced)).toBeTruthy();
    expect(screen.getByTestId('home-offline-badge')).toBeTruthy();
    expect(screen.getByText(vi.homeNotAvailableOffline)).toBeTruthy();
  });

  it('uses offline status copy instead of Not available offline when cached sync time exists', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <HomeOfflineStatusCard offline lastSyncedLabel="5m ago" locale="en" />
    );

    expect(screen.getByText(/5m ago/)).toBeTruthy();
    expect(screen.getByText(en.screenOfflineTitle)).toBeTruthy();
    expect(screen.queryByText(en.homeNotAvailableOffline)).toBeNull();
  });

  it('hides offline badge when online with last synced label', async () => {
    const screen = await renderWithTheme(
      <HomeOfflineStatusCard offline={false} lastSyncedLabel="5m ago" />
    );

    expect(screen.getByText(/5m ago/)).toBeTruthy();
    expect(screen.queryByTestId('home-offline-badge')).toBeNull();
  });
});
