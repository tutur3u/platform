import { describe, expect, it } from 'vitest';
import {
  type FinishableList,
  isTaskBoardOpenStatus,
  listForDone,
  listForReopen,
} from './task-finished-lists';
import { TASK_BOARD_STATUSES } from './task-list-status';

const list = (
  id: string,
  status: string | null,
  position: number | null,
  more: Partial<FinishableList> = {}
): FinishableList => ({ id, status, position, ...more });

const todo = list('todo', 'not_started', 1);
const doing = list('doing', 'active', 2);
const review = list('review', 'review', 3);
const done = list('done', 'done', 4);
const closed = list('closed', 'closed', 5);
const documents = list('documents', 'documents', 0);
const gone = { deleted: true };
const archived = { archived: true };

it('counts review as open, and documents as neither', () => {
  expect(TASK_BOARD_STATUSES.filter(isTaskBoardOpenStatus)).toEqual([
    'not_started',
    'active',
    'review',
  ]);
  expect(isTaskBoardOpenStatus(null)).toBe(false);
  expect(isTaskBoardOpenStatus(undefined)).toBe(false);
});

describe('a tick moves the task to', () => {
  it.each<[string, FinishableList[], string | undefined, string | null]>([
    ['the done list', [closed, done, todo], undefined, 'done'],
    [
      'nothing on a board with only a closed list',
      [todo, closed],
      undefined,
      null,
    ],
    ['nothing on a board without lists', [], undefined, null],
    [
      'the first of several done lists, in the order of the board',
      [list('late', 'done', 9), list('unplaced', 'done', null), done],
      undefined,
      'done',
    ],
    [
      'the same done list again when two have one position',
      [list('b', 'done', 4), list('a', 'done', 4)],
      undefined,
      'a',
    ],
    [
      'a live done list beside an archived and a deleted one',
      [list('old', 'done', 1, archived), list('bin', 'done', 2, gone), done],
      undefined,
      'done',
    ],
    [
      'nothing when every done list is archived',
      [list('old', 'done', 1, archived), closed],
      undefined,
      null,
    ],
    ["the board's default", [done, list('own', 'done', 9)], 'own', 'own'],
    [
      'the done list when the default is a closed one',
      [done, closed],
      'closed',
      'done',
    ],
    [
      'the done list when the default is archived',
      [done, list('own', 'done', 9, archived)],
      'own',
      'done',
    ],
  ])('%s', (_, lists, preferred, expected) => {
    expect(listForDone(lists, preferred)?.id ?? null).toBe(expected);
  });
});

describe('a tick taken back moves the task to', () => {
  const all = [documents, closed, done, review, doing, todo];

  it.each<[string, FinishableList[], string | undefined, string | null]>([
    ['the list it came from', all, 'review', 'review'],
    ['the first list that is not started', all, undefined, 'todo'],
    [
      'the first one when its own list is deleted',
      [list('own', 'active', 0, gone), doing, todo],
      'own',
      'todo',
    ],
    [
      'the first one when its own list is archived',
      [list('own', 'active', 0, archived), doing, todo],
      'own',
      'todo',
    ],
    [
      'the first one when its own list is for finished tasks now',
      [list('own', 'done', 0), doing, todo],
      'own',
      'todo',
    ],
    ['the first one when its own list is unknown', all, 'elsewhere', 'todo'],
    [
      'an active list before one in review',
      [review, doing],
      undefined,
      'doing',
    ],
    ['review when nothing else is open', [done, review], undefined, 'review'],
    [
      'nothing without an open list',
      [documents, done, closed],
      undefined,
      null,
    ],
  ])('%s', (_, lists, from, expected) => {
    expect(listForReopen(lists, from)?.id ?? null).toBe(expected);
  });
});

it('leaves the lists of the caller in their order', () => {
  const lists = [done, todo];
  listForDone(lists);
  listForReopen(lists);
  expect(lists).toEqual([done, todo]);
});
