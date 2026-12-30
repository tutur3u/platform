import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { NotificationDetailSheet } from './NotificationDetailSheet';
import {
  isAllowedInAppNotificationLocation,
  planNotificationOpen,
} from './notificationRouting';
import type {
  NotificationDetailRecord,
  NotificationWorkspaceOption,
} from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const WORKSPACES: readonly NotificationWorkspaceOption[] = [
  { id: 'ws-1', name: 'Demo Team' },
  { id: 'ws-2', name: 'Design Studio' },
];

const ANNOUNCEMENT: NotificationDetailRecord = {
  id: 'notif-1',
  userId: 'user-1',
  type: 'system_announcement',
  title: 'Planned maintenance',
  description: 'Services will briefly restart at 02:00 UTC.',
  workspaceName: 'Demo Team',
  read: false,
  timeLabel: '5m ago',
};

const TASK_NOTIFICATION: NotificationDetailRecord = {
  id: 'notif-2',
  userId: 'user-1',
  type: 'task_assigned',
  title: 'Assigned to you',
  description: 'Review the quarterly checklist.',
  entityType: 'task',
  entityId: 'task-42',
  workspaceId: 'ws-2',
  workspaceName: 'Design Studio',
  data: { board_id: 'board-7', task_name: 'Quarterly checklist' },
  read: false,
  timeLabel: '10m ago',
};

describe('NotificationDetailSheet', () => {
  it('renders display copy, metadata, body, and opens valid in-app targets via callback', async () => {
    const onOpenTarget = jest.fn();
    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        canViewContent
        notification={TASK_NOTIFICATION}
        accessibleWorkspaces={WORKSPACES}
        currentWorkspaceId="ws-1"
        onOpenTarget={onOpenTarget}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText('Task: Quarterly checklist')).toBeTruthy();
    expect(screen.getByTestId('notification-detail-meta').props.children).toBe(
      '10m ago · Design Studio'
    );
    expect(screen.getByTestId('notification-detail-body').props.children).toBe(
      'Assigned to you · Review the quarterly checklist.'
    );

    await fireEvent.press(
      screen.getByTestId('notification-detail-open-target')
    );
    expect(onOpenTarget).toHaveBeenCalledTimes(1);
    expect(onOpenTarget).toHaveBeenCalledWith(
      '/tasks/boards/board-7?taskId=task-42',
      { switchToWorkspaceId: 'ws-2' }
    );
  });

  it('refuses unknown and outside addresses and never opens them', async () => {
    const blockedAddresses = [
      'https://evil.example/phish',
      'http://127.0.0.1/internal',
      'javascript:alert(1)',
      '//evil.example/redirect',
      'tuturuuu://external',
      '/admin/secrets',
      '/tasks/boards/../admin?taskId=1',
      '/calendar/ev-1#fragment',
    ];
    for (const addr of blockedAddresses) {
      expect(isAllowedInAppNotificationLocation(addr)).toBe(false);
    }

    const onOpenTarget = jest.fn();
    const outsideTargetNotification: NotificationDetailRecord = {
      ...ANNOUNCEMENT,
      id: 'notif-outside',
      targetLocation: 'https://evil.example/steal',
    };

    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        canViewContent
        notification={outsideTargetNotification}
        onOpenTarget={onOpenTarget}
        onClose={jest.fn()}
      />
    );

    expect(screen.queryByTestId('notification-detail-open-target')).toBeNull();
    expect(screen.getByTestId('notification-detail-unsupported')).toBeTruthy();
    expect(onOpenTarget).not.toHaveBeenCalled();

    const unknownEntityPlan = planNotificationOpen({
      ...ANNOUNCEMENT,
      entityType: 'external_redirect',
      entityId: 'https://evil.example',
    });
    expect(unknownEntityPlan.kind).toBe('details');
  });

  it('hides content when the person may no longer see it (revoked workspace or canViewContent=false)', async () => {
    const en = getMessages('en');
    const onOpenTarget = jest.fn();
    const revokedWorkspaceNotification: NotificationDetailRecord = {
      ...TASK_NOTIFICATION,
      workspaceId: 'ws-removed',
      workspaceName: 'Secret Former Workspace',
    };

    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        canViewContent
        notification={revokedWorkspaceNotification}
        accessibleWorkspaces={WORKSPACES}
        currentWorkspaceId="ws-1"
        onOpenTarget={onOpenTarget}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText(en.notificationsTitle)).toBeTruthy();
    expect(screen.getByTestId('notification-target-unavailable')).toBeTruthy();
    expect(screen.queryByText('Task: Quarterly checklist')).toBeNull();
    expect(screen.queryByText(/Secret Former Workspace/)).toBeNull();
    expect(screen.queryByText(/quarterly checklist/i)).toBeNull();
    expect(screen.queryByTestId('notification-detail-open-target')).toBeNull();

    // Omitting canViewContent defaults to false and hides content.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          notification={ANNOUNCEMENT}
          onOpenTarget={onOpenTarget}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('notification-target-unavailable')).toBeTruthy();
    expect(screen.queryByText(/Planned maintenance/)).toBeNull();
    expect(screen.queryByText(/02:00 UTC/)).toBeNull();
  });

  it('keeps the text when the phone only has no screen for the target', async () => {
    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        canViewContent
        notification={{
          ...TASK_NOTIFICATION,
          type: 'report_approved',
          title: 'Report approved',
          description: 'The monthly report was approved.',
          entityType: 'report',
          entityId: 'report-1',
          data: {},
        }}
        accessibleWorkspaces={WORKSPACES}
        currentWorkspaceId="ws-1"
        onOpenTarget={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText(/The monthly report was approved/)).toBeTruthy();
    expect(screen.getByTestId('notification-target-unavailable')).toBeTruthy();
    expect(screen.queryByTestId('notification-detail-open-target')).toBeNull();
  });

  it('reverts optimistic mark-as-read on failure, keeps UI aligned on rapid double tap, closes on scopeKey change, and clears errors on close', async () => {
    const en = getMessages('en');
    let rejectToggle!: (err: Error) => void;
    const onToggleRead = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectToggle = reject;
        })
    );
    const onClose = jest.fn();

    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        canViewContent
        notification={ANNOUNCEMENT}
        onToggleRead={onToggleRead}
        onClose={onClose}
      />
    );

    expect(screen.getByText(en.notificationsMarkRead)).toBeTruthy();
    expect(screen.getByTestId('notification-detail-unread-badge')).toBeTruthy();

    // Two synchronous presses in the same tick before re-render only send once and keep UI at the sent state (read=true).
    const toggleBtn = screen.getByTestId('notification-detail-toggle-read');
    await act(async () => {
      fireEvent.press(toggleBtn);
      fireEvent.press(toggleBtn);
    });
    expect(onToggleRead).toHaveBeenCalledTimes(1);
    expect(onToggleRead).toHaveBeenCalledWith('notif-1', true);
    expect(screen.getByText(en.notificationsMarkUnread)).toBeTruthy();

    await act(async () => {
      rejectToggle(new Error('network error'));
      await Promise.resolve();
    });

    // Reverts back to unread and shows error inside sheet.
    expect(screen.getByText(en.notificationsMarkRead)).toBeTruthy();
    expect(screen.getByTestId('notification-detail-unread-badge')).toBeTruthy();
    expect(screen.getByTestId('notification-detail-read-error')).toBeTruthy();

    // Closing and reopening in the same scopeKey clears the stale error banner.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible={false}
          canViewContent
          notification={ANNOUNCEMENT}
          onToggleRead={onToggleRead}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          canViewContent
          notification={ANNOUNCEMENT}
          onToggleRead={onToggleRead}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('notification-detail-read-error')).toBeNull();

    // Start a second toggle, then switch scopeKey before it rejects.
    let rejectLate!: (err: Error) => void;
    const lateToggle = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectLate = reject;
        })
    );

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          canViewContent
          notification={ANNOUNCEMENT}
          onToggleRead={lateToggle}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('notification-detail-toggle-read')
    );

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-2:ws-9"
          visible
          canViewContent
          notification={{ ...ANNOUNCEMENT, id: 'notif-other', read: true }}
          onToggleRead={lateToggle}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectLate(new Error('stale failure'));
      await Promise.resolve();
    });

    expect(screen.queryByTestId('notification-detail-read-error')).toBeNull();
    expect(screen.getByText(en.notificationsMarkUnread)).toBeTruthy();
  });

  it('renders loading, empty, error with retry, offline, and no-permission states cleanly', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await wrap(
      <NotificationDetailSheet
        scopeKey="user-1:ws-1"
        visible
        status="loading"
        notification={null}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          status="error"
          notification={null}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('notification-detail-error')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          status="ready"
          offline
          canViewContent
          notification={ANNOUNCEMENT}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('notification-detail-offline-banner')
    ).toBeTruthy();
    expect(screen.getByTestId('notification-detail-body')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <NotificationDetailSheet
          scopeKey="user-1:ws-1"
          visible
          status="no-permission"
          notification={TASK_NOTIFICATION}
          onOpenTarget={jest.fn()}
          onToggleRead={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('notification-detail-no-permission')
    ).toBeTruthy();
    expect(screen.getByText(en.notificationsTitle)).toBeTruthy();
    expect(screen.queryByText(/Quarterly checklist/)).toBeNull();
    expect(screen.queryByTestId('notification-detail-open-target')).toBeNull();
    expect(screen.queryByTestId('notification-detail-toggle-read')).toBeNull();
  });
});
