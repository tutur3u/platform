import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { PictureHosts, ThemeProvider } from '../../ui';
import { TimeRequestActivitySection } from './TimeRequestActivitySection';
import {
  MAX_REQUEST_REASON_LENGTH,
  TimeRequestDecisionBar,
  TimeRequestLastModifiedRow,
} from './TimeRequestMetaAndActions';
import type { TimeRequestActivityItem } from './partsTypes';

const activities: TimeRequestActivityItem[] = [
  {
    id: 'act-1',
    requestId: 'req-1',
    actionType: 'created',
    actorId: 'u-1',
    actorDisplayName: 'Linh',
    actorAvatarUrl: 'https://cdn.example.com/linh.png',
    createdTitle: 'Client workshop',
    createdAt: '2026-12-25T10:00:00Z',
  },
  {
    id: 'act-2',
    requestId: 'req-1',
    actionType: 'status_changed',
    actorId: 'u-2',
    actorDisplayName: 'Minh',
    actorAvatarUrl: 'http://insecure.example.com/avatar.png',
    previousStatus: 'pending',
    newStatus: 'needs_info',
    feedbackReason: 'Attach meeting screenshot',
    createdAt: '2026-12-25T10:30:00Z',
  },
  {
    id: 'act-3',
    requestId: 'req-1',
    actionType: 'content_updated',
    actorId: 'u-1',
    actorDisplayName: 'Linh',
    changedFields: {
      title: { old: 'Draft', new: 'Client workshop' },
      start_time: {
        old: '2026-12-25T08:00:00Z',
        new: '2026-12-25T09:00:00Z',
      },
    },
    createdAt: '2026-12-25T10:45:00Z',
  },
  {
    id: 'act-4',
    requestId: 'req-1',
    actionType: 'comment_deleted',
    actorId: 'u-1',
    actorHandle: '@linh',
    commentContent: 'Old note',
    createdAt: '2026-12-25T10:50:00Z',
  },
];

describe('TimeRequestActivitySection and TimeRequestMetaAndActions', () => {
  test('TimeRequestLastModifiedRow shows approved/rejected/needs_info attribution and hides for pending', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestLastModifiedRow
          meta={{ status: 'pending' }}
          timeZone="UTC"
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-last-modified-row')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestLastModifiedRow
          meta={{
            status: 'approved',
            approvedByName: 'Minh',
            approvedAt: '2026-12-25T11:30:00Z',
          }}
          timeZone="UTC"
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('time-request-last-modified-value')
    ).toHaveTextContent('Approved by Minh on 12/25/2026 11:30');

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestLastModifiedRow
          meta={{
            status: 'rejected',
            rejectedByName: 'An',
            rejectedAt: '2026-12-25T12:00:00Z',
          }}
          timeZone="UTC"
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('time-request-last-modified-value')
    ).toHaveTextContent('Rejected by An on 12/25/2026 12:00');

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestLastModifiedRow
          meta={{
            status: 'needs_info',
            needsInfoRequestedByName: 'Minh',
          }}
          timeZone="UTC"
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('time-request-last-modified-value')
    ).toHaveTextContent('Info requested by Minh');
  });

  test('TimeRequestDecisionBar gates approve/reject behind canManageRequests, states requester and duration first, and checks grace period', async () => {
    const en = getMessages('en');
    const onDecision = jest
      .fn()
      .mockRejectedValueOnce(new Error('Already decided'))
      .mockResolvedValueOnce(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestDecisionBar
          scopeKey="u-1:ws-1"
          requestId="req-1"
          requesterName="Linh"
          durationSeconds={5400}
          status="pending"
          canManageRequests={false}
          onDecision={onDecision}
        />
      </ThemeProvider>
    );

    // Without right prop, no approve/reject controls render.
    expect(screen.queryByTestId('time-request-decision-bar')).toBeNull();

    // Grant manage_time_tracking_requests right.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestDecisionBar
          scopeKey="u-1:ws-1"
          requestId="req-1"
          requesterName="Linh"
          durationSeconds={5400}
          status="pending"
          canManageRequests
          onDecision={onDecision}
        />
      </ThemeProvider>
    );

    // Summary names requester and duration first.
    expect(
      screen.getByTestId('time-request-decision-summary')
    ).toHaveTextContent('Linh · 1h 30m');

    // Pressing Approve opens confirmation naming requester & duration before submitting.
    await fireEvent.press(screen.getByTestId('time-request-decision-approve'));
    expect(
      screen.getByTestId('time-request-decision-dialog')
    ).toBeOnTheScreen();
    expect(screen.getByText('Request by Linh for 1h 30m.')).toBeOnTheScreen();
    expect(onDecision).not.toHaveBeenCalled();

    // Failed approve keeps dialog open and shows error.
    await fireEvent.press(
      within(screen.getByTestId('time-request-decision-dialog')).getByRole(
        'button',
        { name: en.timerApprove }
      )
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(
      screen.getByTestId('time-request-decision-dialog-error')
    ).toBeOnTheScreen();
    expect(screen.getByText('Already decided')).toBeOnTheScreen();

    // Retry succeeds with exact server payload.
    await fireEvent.press(
      within(screen.getByTestId('time-request-decision-dialog')).getByRole(
        'button',
        { name: en.timerApprove }
      )
    );
    await Promise.resolve();
    expect(onDecision).toHaveBeenLastCalledWith('req-1', { action: 'approve' });

    // Reject requires a non-empty reason <= 500 chars and keeps typed text when refused.
    await fireEvent.press(screen.getByTestId('time-request-decision-reject'));
    const reasonInput = screen.getByTestId(
      'time-request-decision-reason-input'
    );
    expect(reasonInput.props.placeholder).toBe(en.timerRequestRejectionReason);
    await fireEvent.press(
      within(screen.getByTestId('time-request-decision-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    expect(onDecision).toHaveBeenCalledTimes(2);
    expect(screen.getByText(en.commonRequired)).toBeOnTheScreen();

    const tooLong = 'x'.repeat(MAX_REQUEST_REASON_LENGTH + 1);
    await fireEvent.changeText(reasonInput, tooLong);
    await fireEvent.press(
      within(screen.getByTestId('time-request-decision-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    expect(onDecision).toHaveBeenCalledTimes(2);
    expect(
      screen.getByTestId('time-request-decision-reason-input').props.value
    ).toBe(tooLong);

    await fireEvent.changeText(reasonInput, 'Missing screenshot');
    await fireEvent.press(
      within(screen.getByTestId('time-request-decision-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    await Promise.resolve();
    expect(onDecision).toHaveBeenLastCalledWith('req-1', {
      action: 'reject',
      rejection_reason: 'Missing screenshot',
    });

    // Approved request past grace window hides revert button.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestDecisionBar
          scopeKey="u-1:ws-1"
          requestId="req-1"
          requesterName="Linh"
          durationSeconds={5400}
          status="approved"
          canManageRequests
          approvedAt="2026-12-25T10:00:00Z"
          statusChangeGracePeriodMinutes={15}
          now={() => new Date('2026-12-25T10:20:00Z')}
          onDecision={onDecision}
        />
      </ThemeProvider>
    );
    expect(
      screen.queryByTestId('time-request-decision-revert-rejected')
    ).toBeNull();
  });

  test('TimeRequestActivitySection expands, renders all actions, blocks non-https avatars, paginates, and handles error/no-permission/scopeKey reset', async () => {
    const onPageChange = jest.fn();
    const onRetry = jest.fn();

    const { rerender } = await render(
      <PictureHosts value={['cdn.example.com']}>
        <ThemeProvider reducedMotion>
          <TimeRequestActivitySection
            scopeKey="u-1:ws-1"
            requestId="req-1"
            status="ready"
            timeZone="UTC"
            now={() => new Date('2026-12-25T11:00:00Z')}
            activities={activities}
            totalCount={10}
            page={1}
            pageSize={5}
            onPageChange={onPageChange}
            onRetry={onRetry}
          />
        </ThemeProvider>
      </PictureHosts>
    );

    // Collapsed by default; expand it.
    expect(screen.queryByTestId('time-request-activity-item-act-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('time-request-activity-toggle'));

    expect(
      screen.getByTestId('time-request-activity-item-act-1')
    ).toBeOnTheScreen();
    expect(screen.getByText('Attach meeting screenshot')).toBeOnTheScreen();
    expect(screen.getByText('Old note')).toBeOnTheScreen();

    // Verified https avatar renders image; insecure http avatar falls back to initials (no image).
    expect(
      screen.getByTestId('time-request-activity-avatar-act-1-image')
    ).toBeOnTheScreen();
    expect(
      screen.queryByTestId('time-request-activity-avatar-act-2-image')
    ).toBeNull();

    // Pagination page 1 of 2 -> Next calls onPageChange(2).
    expect(
      screen.getByTestId('time-request-activity-page-info')
    ).toHaveTextContent('Page 1 of 2');
    await fireEvent.press(screen.getByTestId('time-request-activity-next'));
    expect(onPageChange).toHaveBeenCalledWith(2);

    // Switching scopeKey collapses accordion back to default.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestActivitySection
          scopeKey="u-2:ws-2"
          requestId="req-1"
          status="ready"
          activities={activities}
          totalCount={10}
          page={1}
          onPageChange={onPageChange}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-activity-item-act-1')).toBeNull();

    // Error state offers retry; no-permission hides entries and count.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestActivitySection
          scopeKey="u-2:ws-2"
          requestId="req-1"
          status="error"
          initialExpanded
          activities={[]}
          totalCount={0}
          page={1}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestActivitySection
          scopeKey="u-2:ws-2"
          requestId="req-1"
          status="no-permission"
          initialExpanded
          activities={activities}
          totalCount={10}
          page={1}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-activity-count')).toBeNull();
    expect(screen.queryByTestId('time-request-activity-item-act-1')).toBeNull();
  });
});
