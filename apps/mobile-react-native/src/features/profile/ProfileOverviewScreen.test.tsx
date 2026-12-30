import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ProfileOverviewScreen } from './ProfileOverviewScreen';
import type {
  ProfileCreditsState,
  ProfileFocusTimeState,
  ProfileOverviewIdentity,
  ProfileTimelineItem,
  ProfileTimelinePreviewState,
} from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOW = new Date('2026-11-18T18:00:00Z');

const PROFILE_A: ProfileOverviewIdentity = {
  id: 'u-1',
  displayName: 'Minh An',
  fullName: 'Tran Minh An',
  email: 'minhan@example.test',
  bio: 'Designs calm tools.',
  avatarUrl: 'https://cdn.example.test/minhan.png',
};

const FOCUS_LOADED: ProfileFocusTimeState = {
  status: 'ready',
  stats: { todayTime: 45 * 60, weekTime: 2 * 3600, monthTime: 3600 + 5 * 60 },
};

const TIMELINE_ITEMS: readonly ProfileTimelineItem[] = [
  {
    id: 't-1',
    type: 'task',
    createdAt: '2026-11-18T17:50:00Z',
    scope: 'personal',
    title: 'Prepare roadmap',
    boardId: 'b-1',
  },
  {
    id: 'ev-1',
    type: 'calendar',
    createdAt: '2026-11-18T16:00:00Z',
    scope: 'workspace',
    title: 'Design sync',
  },
  {
    id: 'u-x',
    type: 'future-kind',
    createdAt: '2026-11-18T15:00:00Z',
    scope: 'personal',
    title: 'Inert record',
  },
];

const TIMELINE_LOADED: ProfileTimelinePreviewState = {
  status: 'ready',
  items: TIMELINE_ITEMS,
};

const CREDITS_LOADED: ProfileCreditsState = {
  status: 'ready',
  credits: {
    remaining: 120,
    totalAllocated: 500,
    totalUsed: 380,
    tier: 'PLUS',
    periodEnd: '2026-12-31T00:00:00Z',
  },
};

describe('ProfileOverviewScreen', () => {
  it('renders identity, Focus Time, timeline preview, credits, and safe settings links without excluded auth actions', async () => {
    const onEditProfile = jest.fn();
    const onOpenTimerStats = jest.fn();
    const onOpenTimeline = jest.fn();
    const onOpenTimelineItem = jest.fn();
    const onOpenSettings = jest.fn();

    const { getByTestId, getByText, queryByText } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        canEditProfile
        profile={PROFILE_A}
        focusTime={FOCUS_LOADED}
        timeline={TIMELINE_LOADED}
        credits={CREDITS_LOADED}
        currentWorkspace={{ id: 'ws-team', name: 'Studio', tier: 'PRO' }}
        calendarIntegrationsEnabled
        now={NOW}
        timeZone="UTC"
        onEditProfile={onEditProfile}
        onOpenTimerStats={onOpenTimerStats}
        onOpenTimeline={onOpenTimeline}
        onOpenTimelineItem={onOpenTimelineItem}
        onOpenCalendarConnections={jest.fn()}
        onOpenWorkspaceSettings={jest.fn()}
        onOpenSettings={onOpenSettings}
        onOpenAppearance={jest.fn()}
        onOpenReminders={jest.fn()}
        onOpenFeedback={jest.fn()}
        onOpenAbout={jest.fn()}
      />
    );

    expect(getByText('Minh An')).toBeTruthy();
    expect(getByText('minhan@example.test')).toBeTruthy();
    expect(getByText('Designs calm tools.')).toBeTruthy();
    expect(getByText('45m')).toBeTruthy();
    expect(getByText('2h')).toBeTruthy();
    expect(getByText('1h 5m')).toBeTruthy();
    expect(getByText('120 remaining • PLUS')).toBeTruthy();
    expect(getByText('Studio')).toBeTruthy();
    expect(getByText('PRO')).toBeTruthy();

    // Excluded auth/account-deletion actions must never appear.
    expect(queryByText('Switch account')).toBeNull();
    expect(queryByText('Sign out')).toBeNull();
    expect(queryByText('Delete account')).toBeNull();
    expect(queryByText('Security and devices')).toBeNull();

    await fireEvent.press(getByTestId('profile-edit-identity'));
    expect(onEditProfile).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('profile-focus-time-see-all'));
    expect(onOpenTimerStats).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('profile-timeline-see-all'));
    expect(onOpenTimeline).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('profile-timeline-preview-task-t-1'));
    expect(onOpenTimelineItem).toHaveBeenCalledWith(
      TIMELINE_ITEMS[0],
      '/tasks/boards/b-1?taskId=t-1'
    );

    // Unknown timeline items stay inert.
    await fireEvent.press(
      getByTestId('profile-timeline-preview-future-kind-u-x')
    );
    expect(onOpenTimelineItem).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('profile-link-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('enforces actor isolation and verified personal workspace gate on account change', async () => {
    let rejectOldRefresh: ((err: Error) => void) | undefined;
    const onRefresh = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOldRefresh = reject;
        })
    );

    const { getByText, queryByText, queryByTestId, rerender } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        canEditProfile
        profile={PROFILE_A}
        focusTime={FOCUS_LOADED}
        timeline={TIMELINE_LOADED}
        credits={CREDITS_LOADED}
        onRefresh={onRefresh}
        onOpenTimeline={jest.fn()}
        onRetryTimeline={jest.fn()}
      />
    );

    expect(getByText('Minh An')).toBeTruthy();

    // Switch to u-2 whose workspaces have no personal workspace, while stale PROFILE_A is still passed.
    await rerender(
      <ThemeProvider mode="light">
        <ProfileOverviewScreen
          scopeKey="u-2:ws-team"
          actorId="u-2"
          hasVerifiedPersonalWorkspace={false}
          status="ready"
          profile={PROFILE_A}
          focusTime={FOCUS_LOADED}
          timeline={TIMELINE_LOADED}
          credits={CREDITS_LOADED}
          onRefresh={onRefresh}
          onOpenTimeline={jest.fn()}
          onRetryTimeline={jest.fn()}
        />
      </ThemeProvider>
    );

    // Previous user's identity is never rendered for u-2.
    expect(queryByText('Minh An')).toBeNull();
    expect(queryByText('minhan@example.test')).toBeNull();
    expect(queryByText('Designs calm tools.')).toBeNull();

    // Focus Time and Credits are omitted without a verified personal workspace.
    expect(queryByTestId('profile-focus-time')).toBeNull();
    expect(queryByTestId('profile-credits-summary')).toBeNull();

    // Timeline shows unavailable with no See all and no Retry.
    expect(getByText('Activity could not be refreshed.')).toBeTruthy();
    expect(queryByTestId('profile-timeline-see-all')).toBeNull();
    expect(queryByTestId('profile-timeline-preview-retry')).toBeNull();

    // A late failure from the previous account is ignored.
    await act(async () => {
      rejectOldRefresh?.(new Error('Old account error'));
      await Promise.resolve();
    });
    expect(queryByText('Old account error')).toBeNull();
  });

  it('collapses Focus Time when all figures are under 60 seconds', async () => {
    const onOpenTimerStats = jest.fn();
    const { getByTestId, getByText, queryByText } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        canEditProfile
        profile={PROFILE_A}
        focusTime={{
          status: 'ready',
          stats: { todayTime: 30, weekTime: 45, monthTime: 59 },
        }}
        timeline={TIMELINE_LOADED}
        credits={CREDITS_LOADED}
        onOpenTimerStats={onOpenTimerStats}
      />
    );

    expect(getByText('No time tracked')).toBeTruthy();
    expect(queryByText('0m')).toBeNull();

    await fireEvent.press(getByTestId('profile-focus-time-row'));
    expect(onOpenTimerStats).toHaveBeenCalledTimes(1);
  });

  it('hides all identity, cached data, and buttons on no-permission', async () => {
    const { getByText, queryByText, queryByTestId } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="no-permission"
        profile={PROFILE_A}
        focusTime={FOCUS_LOADED}
        timeline={TIMELINE_LOADED}
        credits={CREDITS_LOADED}
        onEditProfile={jest.fn()}
        onOpenSettings={jest.fn()}
      />
    );

    expect(getByText('Profile')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Minh An')).toBeNull();
    expect(queryByTestId('profile-edit-identity')).toBeNull();
    expect(queryByTestId('profile-focus-time')).toBeNull();
    expect(queryByTestId('profile-link-settings')).toBeNull();
  });

  it('supports offline saved content and error retry states', async () => {
    const onRetry = jest.fn();
    const { getByText, rerender } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        offline
        profile={PROFILE_A}
        focusTime={FOCUS_LOADED}
        timeline={TIMELINE_LOADED}
        credits={CREDITS_LOADED}
        onRetry={onRetry}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Minh An')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ProfileOverviewScreen
          scopeKey="u-1:ws-personal"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="error"
          profile={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    expect(getByText('Something went wrong')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('defaults canEditProfile to false when omitted', async () => {
    const { queryByTestId } = await wrap(
      <ProfileOverviewScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        profile={PROFILE_A}
        onEditProfile={jest.fn()}
      />
    );
    expect(queryByTestId('profile-edit-identity')).toBeNull();
  });
});
