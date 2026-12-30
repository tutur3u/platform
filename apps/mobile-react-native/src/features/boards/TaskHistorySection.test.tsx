import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskHistorySection } from './TaskHistorySection';
import type {
  TaskComment,
  TaskLink,
  TaskRevertCurrentState,
  TaskSnapshot,
  TaskTimelineEvent,
} from './taskHistoryTypes';

const comments: TaskComment[] = [
  {
    id: 'c1',
    body: 'First comment',
    author: { id: 'u1', displayName: 'An Tran' },
  },
];

const links: TaskLink[] = [
  {
    id: 'l1',
    url: 'https://docs.example/guide',
    kind: 'doc',
    title: 'Guide',
  },
];

const events: TaskTimelineEvent[] = [
  {
    id: 'h1',
    type: 'field_updated',
    fieldName: 'name',
    actor: { id: 'u1', displayName: 'An Tran' },
  },
];

const currentTask: TaskRevertCurrentState = {
  id: 't1',
  name: 'Current title',
  listId: 'list-1',
};

const snapshot: TaskSnapshot = {
  name: 'Earlier title',
  listId: 'list-1',
};

describe('TaskHistorySection', () => {
  test('opens revert sheet from activity and closes it when scopeKey or taskId changes', async () => {
    const onLoadSnapshot = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskHistorySection
          scopeKey="acct-1:ws-1"
          taskId="t1"
          currentUserId="u1"
          commentsStatus="ready"
          comments={comments}
          canAddComment
          canEditComment
          canDeleteComment
          linksStatus="ready"
          links={links}
          canAddLink
          canRemoveLink
          activityStatus="ready"
          events={events}
          canRevert
          currentTask={currentTask}
          snapshotHistoryId="h1"
          snapshotStatus="ready"
          snapshot={snapshot}
          onLoadSnapshot={onLoadSnapshot}
          onRevert={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-activity-revert-h1'));
    expect(onLoadSnapshot).toHaveBeenCalledWith('h1');
    expect(screen.getByTestId('task-revert-sheet')).toBeOnTheScreen();
    expect(screen.getByText('Current: Current title')).toBeOnTheScreen();
    expect(screen.getByText('Restore to: Earlier title')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskHistorySection
          scopeKey="acct-2:ws-2"
          taskId="t1"
          currentUserId="u1"
          commentsStatus="ready"
          comments={comments}
          canAddComment
          canEditComment
          canDeleteComment
          linksStatus="ready"
          links={links}
          canAddLink
          canRemoveLink
          activityStatus="ready"
          events={events}
          canRevert
          currentTask={currentTask}
          snapshotHistoryId="h1"
          snapshotStatus="ready"
          snapshot={snapshot}
          onLoadSnapshot={onLoadSnapshot}
          onRevert={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('task-revert-sheet')).toBeNull();
  });

  test('no-permission hides all subsections, people, and cached content', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <TaskHistorySection
          scopeKey="acct-1:ws-1"
          taskId="t1"
          status="no-permission"
          offline
          currentUserId="u1"
          commentsStatus="ready"
          comments={comments}
          canAddComment
          canEditComment
          canDeleteComment
          linksStatus="ready"
          links={links}
          canAddLink
          canRemoveLink
          activityStatus="ready"
          events={events}
          canRevert
          currentTask={currentTask}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Comments, links and activity')).toBeOnTheScreen();
    expect(screen.getByTestId('task-history-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText('First comment')).toBeNull();
    expect(screen.queryByText('An Tran')).toBeNull();
    expect(screen.queryByText('Guide')).toBeNull();
  });
});
