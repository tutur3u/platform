import type { TaskBoardStatus } from '@tuturuuu/types/primitives/TaskBoard';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { describe, expect, it } from 'vitest';
import {
  buildTaskListPickerSections,
  chunkTaskListPickerSections,
  flattenTaskListPickerSections,
} from './task-list-picker-sections';

const list = (
  id: string,
  name: string,
  status: TaskBoardStatus,
  extra: Partial<TaskList> = {}
) => ({ id, name, status, ...extra }) as TaskList;

const statusLabel = (status: TaskBoardStatus) =>
  ({
    not_started: 'To Do',
    active: 'In Progress',
    review: 'Review',
    done: 'Done',
    closed: 'Closed',
    documents: 'Documents',
  })[status];

const options = {
  getDisplayName: (l: TaskList) => l.name,
  getStatusLabel: statusLabel,
};

describe('buildTaskListPickerSections', () => {
  it('orders sections by status and flattens single-list sections', () => {
    const sections = buildTaskListPickerSections(
      [
        list('done', 'Done', 'done'),
        list('todo', 'To Do', 'not_started'),
        list('a2', 'Doing B', 'active', { position: 2 }),
        list('a1', 'Doing A', 'active', { position: 1 }),
      ],
      options
    );

    expect(sections.map((s) => [s.status, s.flatten])).toEqual([
      ['not_started', true],
      ['active', false],
      ['done', true],
    ]);
    expect(sections[1]?.lists.map((l) => l.id)).toEqual(['a1', 'a2']);
  });

  it('drops deleted lists and archived lists other than the selected one', () => {
    const sections = buildTaskListPickerSections(
      [
        list('gone', 'Gone', 'active', { deleted: true }),
        list('old', 'Old', 'active', { archived: true }),
        list('kept', 'Kept', 'active', { archived: true }),
      ],
      { ...options, selectedListId: 'kept' }
    );

    expect(flattenTaskListPickerSections(sections).map((l) => l.id)).toEqual([
      'kept',
    ]);
  });

  it('matches the query against list names and status labels', () => {
    const lists = [
      list('todo', 'Inbox', 'not_started'),
      list('ship', 'Shipped', 'done'),
      list('arch', 'Archive', 'done'),
    ];

    expect(
      flattenTaskListPickerSections(
        buildTaskListPickerSections(lists, { ...options, query: ' INBOX ' })
      ).map((l) => l.id)
    ).toEqual(['todo']);
    expect(
      flattenTaskListPickerSections(
        buildTaskListPickerSections(lists, { ...options, query: 'done' })
      ).map((l) => l.id)
    ).toEqual(['arch', 'ship']);
  });
});

describe('chunkTaskListPickerSections', () => {
  it('merges consecutive single-list sections into one headerless block', () => {
    const sections = buildTaskListPickerSections(
      [
        list('todo', 'To Do', 'not_started'),
        list('doing', 'Doing', 'active'),
        list('r1', 'Review A', 'review'),
        list('r2', 'Review B', 'review'),
        list('done', 'Done', 'done'),
      ],
      options
    );

    expect(
      chunkTaskListPickerSections(sections).map((block) =>
        block.kind === 'rows'
          ? ['rows', block.sections.map((s) => s.status)]
          : ['group', block.section.status]
      )
    ).toEqual([
      ['rows', ['not_started', 'active']],
      ['group', 'review'],
      ['rows', ['done']],
    ]);
  });
});
