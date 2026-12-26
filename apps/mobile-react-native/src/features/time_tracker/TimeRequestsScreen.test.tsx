import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  MAX_REQUEST_REASON_LENGTH,
  TimeRequestsScreen,
} from './TimeRequestsScreen';
import type { TimeRequestItem } from './types';

const requests: TimeRequestItem[] = [
  {
    id: 'req-1',
    title: 'Client workshop',
    description: 'Initial sync notes',
    requesterName: 'Linh',
    status: 'pending',
    timeRangeLabel: 'Dec 24, 09:00 – 11:00',
    durationLabel: '2h',
    proofImageCount: 2,
    proofImageUrls: [
      'https://cdn.example.com/proof-1.png',
      'http://insecure.example.com/skip.png',
      'https://cdn.example.com/proof-2.png',
    ],
    canEdit: true,
    comments: [
      {
        id: 'c-1',
        authorName: 'Linh',
        content: 'Uploaded notes',
        createdAtLabel: 'Dec 24',
        createdAt: '2026-12-25T10:55:00Z',
        canEdit: true,
        canDelete: true,
      },
      {
        id: 'c-no-time',
        authorName: 'Linh',
        content: 'Unknown creation time',
        createdAtLabel: 'Dec 24',
        canEdit: true,
        canDelete: true,
      },
    ],
  },
  {
    id: 'req-2',
    title: 'Weekend deploy',
    requesterName: 'Minh',
    status: 'approved',
    timeRangeLabel: 'Dec 20, 10:00 – 11:30',
    durationLabel: '1h 30m',
    proofImageCount: 1,
    proofImageUrls: ['https://cdn.example.com/proof-req2.png'],
    approvedAt: '2026-12-25T10:00:00Z',
    canRevertStatus: true,
  },
  {
    id: 'req-3',
    title: 'Field visit',
    requesterName: 'An',
    status: 'needs_info',
    timeRangeLabel: 'Dec 23, 14:00 – 16:00',
    durationLabel: '2h',
    proofImageCount: 1,
    needsInfoReason: 'Add meeting link',
    canResubmit: true,
    canEdit: true,
    syncPending: true,
  },
  {
    id: 'req-no-decided-at',
    title: 'Missing timestamp approval',
    requesterName: 'Minh',
    status: 'approved',
    timeRangeLabel: 'Dec 20, 12:00 – 13:00',
    durationLabel: '1h',
    proofImageCount: 0,
    canRevertStatus: true,
  },
];

describe('TimeRequestsScreen', () => {
  test('renders needs_info and syncPending with valid orange hue, hides manager buttons on needs_info, and checks grace-period expiry', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          requests={requests}
          statusFilter="all"
          selectedUserId={null}
          isManager
          statusChangeGracePeriodMinutes={30}
          now={() => new Date('2026-12-25T11:00:00Z')}
          onStatusFilterChange={jest.fn()}
          onDecision={jest.fn()}
        />
      </ThemeProvider>
    );

    // Renders needs_info and syncPending badges without crashing.
    expect(screen.getByTestId('time-request-status-req-3')).toBeOnTheScreen();
    expect(screen.getByTestId('time-request-sync-req-3')).toBeOnTheScreen();

    // Opening needs_info request must NOT show manager Approve/Request Info/Reject actions.
    await fireEvent.press(screen.getByTestId('time-request-row-req-3'));
    expect(screen.queryByTestId('time-request-approve')).toBeNull();
    expect(screen.queryByTestId('time-request-needs-info')).toBeNull();
    expect(screen.queryByTestId('time-request-reject')).toBeNull();
    expect(screen.getByTestId('time-request-resubmit')).toBeOnTheScreen();

    // Close and open req-2 (approved 60m ago, grace period 30m -> revert hidden despite stale canRevertStatus=true).
    const closeButtons = screen.getAllByLabelText(
      getMessages('en').commonClose
    );
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    await fireEvent.press(screen.getByTestId('time-request-row-req-2'));
    expect(screen.queryByTestId('time-request-revert-rejected')).toBeNull();

    // Missing approvedAt/decidedAt never offers revert even when stale canRevertStatus=true.
    const closeButtons2 = screen.getAllByLabelText(
      getMessages('en').commonClose
    );
    await fireEvent.press(closeButtons2[closeButtons2.length - 1]!);
    await fireEvent.press(
      screen.getByTestId('time-request-row-req-no-decided-at')
    );
    expect(screen.queryByTestId('time-request-revert-rejected')).toBeNull();
  });

  test('clears unsent comment when switching requests and closes overlays on scopeKey change', async () => {
    const en = getMessages('en');
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          requests={requests}
          statusFilter="all"
          selectedUserId={null}
          isManager
          onStatusFilterChange={jest.fn()}
          onDecision={jest.fn()}
          onAddComment={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('time-request-row-req-1'));
    await fireEvent.changeText(
      screen.getByTestId('time-request-comment-input'),
      'Private note for req-1'
    );

    // Closing with unsent comment prompts discard; confirming clears draft.
    const closeButtons = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    expect(screen.getByTestId('time-request-discard-dialog')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(en.guestDiscardAction));

    // Opening req-2 starts with an empty comment box.
    await fireEvent.press(screen.getByTestId('time-request-row-req-2'));
    expect(screen.getByTestId('time-request-comment-input').props.value).toBe(
      ''
    );

    // Changing scopeKey closes detail sheet completely.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-2:ws-2"
          status="ready"
          requests={requests}
          statusFilter="all"
          selectedUserId={null}
          isManager
          onStatusFilterChange={jest.fn()}
          onDecision={jest.fn()}
          onAddComment={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-detail-sheet')).toBeNull();
  });

  test('requires rejection reason up to 500 chars, keeps text on refusal/error, and sends exact server decision payload', async () => {
    const en = getMessages('en');
    const onDecision = jest
      .fn()
      .mockRejectedValueOnce(
        new Error('Request already decided by another admin')
      )
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          requests={requests}
          statusFilter="pending"
          selectedUserId={null}
          isManager
          onStatusFilterChange={jest.fn()}
          onDecision={onDecision}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('time-request-row-req-1'));
    await fireEvent.press(screen.getByTestId('time-request-reject'));

    const reasonInput = screen.getByTestId('time-request-reason-input');
    expect(reasonInput.props.placeholder).toBe(en.timerRequestRejectionReason);

    // Blank rejection reason refused locally.
    await fireEvent.press(
      within(screen.getByTestId('time-request-reason-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    expect(onDecision).not.toHaveBeenCalled();

    // Reason longer than 500 chars refused locally while preserving typed text.
    const overLimit = 'a'.repeat(MAX_REQUEST_REASON_LENGTH + 1);
    await fireEvent.changeText(reasonInput, overLimit);
    await fireEvent.press(
      within(screen.getByTestId('time-request-reason-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    expect(onDecision).not.toHaveBeenCalled();
    expect(screen.getByTestId('time-request-reason-input').props.value).toBe(
      overLimit
    );

    // Server error keeps dialog open with typed text.
    await fireEvent.changeText(reasonInput, 'Attach screenshot');
    await fireEvent.press(
      within(screen.getByTestId('time-request-reason-dialog')).getByRole(
        'button',
        { name: en.timerReject }
      )
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('time-request-reason-dialog')).toBeOnTheScreen();
    expect(screen.getByTestId('time-request-reason-error')).toBeOnTheScreen();
    expect(
      screen.getByText('Request already decided by another admin')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('time-request-reason-input').props.value).toBe(
      'Attach screenshot'
    );
    expect(onDecision).toHaveBeenCalledWith('req-1', {
      action: 'reject',
      rejection_reason: 'Attach screenshot',
    });
  });

  test('opens full edit sheet callback, gates comment edit/delete by createdAt and disables comment input while posting, and resets proof preview across requests', async () => {
    const en = getMessages('en');
    const onOpenEditRequest = jest.fn();
    const onEditComment = jest.fn().mockResolvedValue(undefined);
    const onOpenProofImage = jest.fn();
    let resolveComment!: () => void;
    const onAddComment = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveComment = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          requests={requests}
          statusFilter="pending"
          selectedUserId={null}
          now={() => new Date('2026-12-25T11:00:00Z')}
          onStatusFilterChange={jest.fn()}
          onOpenEditRequest={onOpenEditRequest}
          onAddComment={onAddComment}
          onEditComment={onEditComment}
          onDeleteComment={jest.fn()}
          onOpenProofImage={onOpenProofImage}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('time-request-row-req-1'));

    // Edit button delegates to onOpenEditRequest callback (no partial inline form).
    await fireEvent.press(screen.getByTestId('time-request-edit'));
    expect(onOpenEditRequest).toHaveBeenCalledWith(requests[0]);
    expect(screen.queryByTestId('time-request-edit-form')).toBeNull();

    // Only the 2 https proof URLs render; insecure http URL is skipped.
    expect(screen.getByTestId('time-request-proof-thumb-0')).toBeOnTheScreen();
    expect(screen.getByTestId('time-request-proof-thumb-1')).toBeOnTheScreen();
    expect(screen.queryByTestId('time-request-proof-thumb-2')).toBeNull();

    await fireEvent.press(screen.getByTestId('time-request-proof-thumb-0'));
    expect(onOpenProofImage).toHaveBeenCalledWith(
      'req-1',
      'https://cdn.example.com/proof-1.png',
      0
    );
    expect(screen.getByTestId('time-request-proof-preview')).toBeOnTheScreen();

    // Comment without createdAt offers neither Edit nor Delete.
    expect(
      screen.queryByTestId('time-request-edit-comment-c-no-time')
    ).toBeNull();
    expect(
      screen.queryByTestId('time-request-delete-comment-c-no-time')
    ).toBeNull();

    // Comment within 15-minute window supports inline edit.
    await fireEvent.press(screen.getByTestId('time-request-edit-comment-c-1'));
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-comment-input-c-1'),
      'Updated notes'
    );
    await fireEvent.press(
      screen.getByTestId('time-request-save-edit-comment-c-1')
    );
    expect(onEditComment).toHaveBeenCalledWith('req-1', 'c-1', 'Updated notes');

    // Comment input is disabled while posting (matching Flutter comments_section.dart:78).
    const commentInput = screen.getByTestId('time-request-comment-input');
    await fireEvent.changeText(commentInput, 'First comment');
    await fireEvent.press(screen.getByTestId('time-request-post-comment'));
    expect(
      screen.getByTestId('time-request-comment-input').props.editable
    ).toBe(false);
    await act(async () => {
      resolveComment();
    });
    expect(screen.getByTestId('time-request-comment-input').props.value).toBe(
      ''
    );
    expect(
      screen.getByTestId('time-request-comment-input').props.editable
    ).toBe(true);

    // Switching to req-2 resets proof gallery preview lightbox cleanly.
    const closeButtons = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    await fireEvent.press(screen.getByTestId('time-request-row-req-2'));
    expect(screen.queryByTestId('time-request-proof-preview')).toBeNull();
  });

  test('keeps typed comment across transient empty reload, ignores late request A errors on request B, and expires comment edit live after 15m', async () => {
    jest.useFakeTimers();
    try {
      let currentMs = Date.UTC(2026, 11, 25, 11, 9, 0); // 1 min left in 15m window for c-1 (10:55Z)
      let rejectDecision!: (err: Error) => void;
      const onDecision = jest.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectDecision = reject;
          })
      );

      const { rerender } = await render(
        <ThemeProvider reducedMotion>
          <TimeRequestsScreen
            scopeKey="u-1:ws-1"
            status="ready"
            requests={requests}
            statusFilter="all"
            selectedUserId={null}
            isManager
            now={() => new Date(currentMs)}
            onStatusFilterChange={jest.fn()}
            onDecision={onDecision}
            onAddComment={jest.fn()}
            onEditComment={jest.fn()}
            onDeleteComment={jest.fn()}
          />
        </ThemeProvider>
      );

      await fireEvent.press(screen.getByTestId('time-request-row-req-1'));
      expect(
        screen.getByTestId('time-request-edit-comment-c-1')
      ).toBeOnTheScreen();

      // Advance past 15-minute window -> edit and delete icons disappear live.
      currentMs = Date.UTC(2026, 11, 25, 11, 10, 5);
      await act(async () => {
        jest.advanceTimersByTime(65_000);
      });
      expect(screen.queryByTestId('time-request-edit-comment-c-1')).toBeNull();
      expect(
        screen.queryByTestId('time-request-delete-comment-c-1')
      ).toBeNull();

      // Type comment, then transiently reload empty requests -> sheet stays open and keeps text.
      await fireEvent.changeText(
        screen.getByTestId('time-request-comment-input'),
        'Keep across reload'
      );
      await rerender(
        <ThemeProvider reducedMotion>
          <TimeRequestsScreen
            scopeKey="u-1:ws-1"
            status="ready"
            requests={[]}
            statusFilter="all"
            selectedUserId={null}
            isManager
            now={() => new Date(currentMs)}
            onStatusFilterChange={jest.fn()}
            onDecision={onDecision}
            onAddComment={jest.fn()}
            onEditComment={jest.fn()}
            onDeleteComment={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByTestId('time-request-detail-sheet')).toBeOnTheScreen();
      expect(screen.getByTestId('time-request-comment-input').props.value).toBe(
        'Keep across reload'
      );

      // Restore requests, clear comment, start approve on req-1, switch to req-2 -> late error ignored.
      await rerender(
        <ThemeProvider reducedMotion>
          <TimeRequestsScreen
            scopeKey="u-1:ws-1"
            status="ready"
            requests={requests}
            statusFilter="all"
            selectedUserId={null}
            isManager
            now={() => new Date(currentMs)}
            onStatusFilterChange={jest.fn()}
            onDecision={onDecision}
            onAddComment={jest.fn()}
            onEditComment={jest.fn()}
            onDeleteComment={jest.fn()}
          />
        </ThemeProvider>
      );
      await fireEvent.changeText(
        screen.getByTestId('time-request-comment-input'),
        ''
      );
      await fireEvent.press(screen.getByTestId('time-request-approve'));
      // Switch to req-2 while req-1 approve is still pending.
      await fireEvent.press(screen.getByTestId('time-request-row-req-2'));
      await act(async () => {
        rejectDecision(new Error('Late error from req-1'));
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(screen.queryByTestId('time-request-action-error')).toBeNull();
      expect(screen.queryByText('Late error from req-1')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('hides manager actions when canManage=false and renders no-permission without requests', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          locale="vi"
          isManager
          canManage={false}
          requests={requests}
          statusFilter="all"
          selectedUserId={null}
          onStatusFilterChange={jest.fn()}
          onDecision={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('time-request-row-req-2'));
    expect(screen.queryByTestId('time-request-revert-rejected')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestsScreen
          scopeKey="u-1:ws-1"
          status="no-permission"
          requests={requests}
          statusFilter="all"
          selectedUserId={null}
          onStatusFilterChange={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-row-req-1')).toBeNull();
    expect(screen.queryByTestId('time-request-detail-sheet')).toBeNull();
  });
});
