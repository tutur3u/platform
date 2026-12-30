import React from 'react';
import { BackHandler } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskCommentsSection } from './TaskCommentsSection';
import type { TaskComment } from './taskHistoryTypes';

const otherComment: TaskComment = {
  id: 'c1',
  body: 'Review [Spec](https://docs.example/spec) and [Bad](javascript:alert(1))\n![Mockup](https://cdn.example/m.png)',
  author: { id: 'u-other', displayName: 'Linh Nguyen' },
  createdAt: '2026-12-26T09:00:00Z',
};

const ownComment: TaskComment = {
  id: 'c2',
  body: 'My original note',
  author: { id: 'u-me', displayName: 'An Tran' },
  createdAt: '2026-12-26T09:05:00Z',
  editedAt: '2026-12-26T09:10:00Z',
};

describe('TaskCommentsSection', () => {
  test('renders loading, empty, error with retry, offline, and no-permission without leaking data', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="loading"
          comments={[]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-comments-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onAddComment={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No comments yet')).toBeOnTheScreen();
    expect(screen.getByTestId('task-comment-composer')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="error"
          comments={[]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Failed to load comments')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="empty"
          offline
          comments={[]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-comments-offline')).toBeOnTheScreen();

    // no-permission hides cached comments, people, composer, and buttons even when offline.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="no-permission"
          offline
          comments={[otherComment, ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onAddComment={jest.fn()}
          onEditComment={jest.fn()}
          onDeleteComment={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Comments')).toBeOnTheScreen();
    expect(screen.getByTestId('task-comments-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText('Linh Nguyen')).toBeNull();
    expect(screen.queryByText('My original note')).toBeNull();
    expect(screen.queryByTestId('task-comment-composer')).toBeNull();
    expect(screen.queryByTestId('task-comment-edit-c2')).toBeNull();
  });

  test('gates every action by permission props and ownership, and follows live permission revocation', async () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[otherComment, ownComment]}
          currentUserId="u-me"
          canAddComment={false}
          canEditComment
          canDeleteComment
          onAddComment={jest.fn()}
          onEditComment={onEdit}
          onDeleteComment={onDelete}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('task-comment-composer')).toBeNull();
    expect(screen.queryByTestId('task-comment-edit-c1')).toBeNull();
    expect(screen.queryByTestId('task-comment-delete-c1')).toBeNull();
    expect(screen.getByTestId('task-comment-edit-c2')).toBeOnTheScreen();
    expect(screen.getByTestId('task-comment-delete-c2')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('task-comment-edit-c2'));
    expect(screen.getByTestId('task-comment-edit-input-c2')).toBeOnTheScreen();

    // Revoking edit permission closes the inline editor immediately.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[otherComment, ownComment]}
          currentUserId="u-me"
          canAddComment={false}
          canEditComment={false}
          canDeleteComment={false}
          onAddComment={jest.fn()}
          onEditComment={onEdit}
          onDeleteComment={onDelete}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('task-comment-edit-input-c2')).toBeNull();
    expect(screen.queryByTestId('task-comment-edit-c2')).toBeNull();
    expect(screen.queryByTestId('task-comment-delete-c2')).toBeNull();
  });

  test('shows host and opens only checked http/https links via callback; names unsupported content', async () => {
    const onOpenLink = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[otherComment]}
          currentUserId="u-me"
          canAddComment={false}
          canEditComment={false}
          canDeleteComment={false}
          onOpenLink={onOpenLink}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Image not shown: Mockup')).toBeOnTheScreen();
    expect(screen.getByText(/Bad \(Unsupported link\)/)).toBeOnTheScreen();

    const safeLink = screen.getByText('Spec (docs.example)');
    await fireEvent.press(safeLink);
    expect(onOpenLink).toHaveBeenCalledWith('https://docs.example/spec');
    expect(onOpenLink).toHaveBeenCalledTimes(1);
  });

  test('keeps typed text on failed save, locks double submit, and asks with comment text on delete', async () => {
    let resolveAdd!: () => void;
    const onAdd = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'forbidden' }>((resolve) => {
          resolveAdd = () => resolve({ ok: false, reason: 'forbidden' });
        })
    );
    const onDelete = jest
      .fn()
      .mockResolvedValue({ ok: false, reason: 'forbidden' });

    await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onAddComment={onAdd}
          onDeleteComment={onDelete}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('task-comment-input'),
      'Draft note'
    );
    await fireEvent.press(screen.getByTestId('task-comment-submit'));
    await fireEvent.press(screen.getByTestId('task-comment-submit'));
    expect(onAdd).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAdd();
      await Promise.resolve();
    });

    expect(screen.getByTestId('task-comment-composer-error')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('Draft note')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('task-comment-delete-c2'));
    expect(screen.getByText('Delete this comment?')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('task-comment-delete-dialog')).getByText(
        /My original note/
      )
    ).toBeOnTheScreen();
    expect(onDelete).not.toHaveBeenCalled();

    const deleteButtons = screen.getAllByText('Delete');
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]!);
    expect(onDelete).toHaveBeenCalledWith('c2');
    expect(screen.getByTestId('task-comment-delete-error')).toBeOnTheScreen();
    expect(screen.getByTestId('task-comment-c2')).toBeOnTheScreen();
  });

  test('asks before discarding unsaved edit and resets drafts and late answers on scopeKey or taskId change', async () => {
    let resolveLate!: () => void;
    const onAdd = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'other'; message: string }>(
          (resolve) => {
            resolveLate = () =>
              resolve({ ok: false, reason: 'other', message: 'Stale error' });
          }
        )
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onAddComment={onAdd}
          onEditComment={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-comment-edit-c2'));
    await fireEvent.changeText(
      screen.getByTestId('task-comment-edit-input-c2'),
      'Unsaved edit'
    );
    await fireEvent.press(screen.getByTestId('task-comment-edit-cancel-c2'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep editing'));
    expect(screen.getByDisplayValue('Unsaved edit')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('task-comment-input'),
      'Old scope draft'
    );
    await fireEvent.press(screen.getByTestId('task-comment-submit'));

    // Switch scopeKey before old request finishes.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-2:ws-2"
          taskId="t-1"
          status="ready"
          comments={[ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onAddComment={onAdd}
          onEditComment={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('task-comment-edit-input-c2')).toBeNull();
    expect(screen.queryByDisplayValue('Old scope draft')).toBeNull();

    await act(async () => {
      resolveLate();
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale error')).toBeNull();
  });

  test('keeps an in-progress comment edit and leave prompt across a transient empty loading reload', async () => {
    const listeners: (() => boolean)[] = [];
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        const listener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        listeners.push(listener);
        return {
          remove: () => {
            const idx = listeners.indexOf(listener);
            if (idx >= 0) listeners.splice(idx, 1);
          },
        };
      });
    const onUnsavedChange = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onEditComment={jest.fn()}
          onUnsavedChange={onUnsavedChange}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-comment-edit-c2'));
    await fireEvent.changeText(
      screen.getByTestId('task-comment-edit-input-c2'),
      'Still typing during reload'
    );
    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);

    // Transient reload passes status="loading" and an empty list.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="loading"
          comments={[]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onEditComment={jest.fn()}
          onUnsavedChange={onUnsavedChange}
        />
      </ThemeProvider>
    );

    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);
    await act(async () => {
      listeners[listeners.length - 1]?.();
    });
    expect(screen.getByTestId('task-comment-discard-dialog')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep editing'));

    // Reload finishes: inline editor returns with typed text intact.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskCommentsSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          comments={[ownComment]}
          currentUserId="u-me"
          canAddComment
          canEditComment
          canDeleteComment
          onEditComment={jest.fn()}
          onUnsavedChange={onUnsavedChange}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('task-comment-edit-input-c2').props.value).toBe(
      'Still typing during reload'
    );
    addListenerSpy.mockRestore();
  });
});
