// Synthetic fixtures only. No real people, workspaces or tasks.
import {
  type AccountReads,
  ApiError,
  type MyTask,
  type MyTasksPage,
} from '../src/data/account-api';
import type { Workspace } from '../src/logic/workspace';
import { TasksController } from '../src/state/tasks-controller';
import { FakeBackend, tasksFor } from './fakes';

const workspace = (id: string, personal = false): Workspace => ({
  id,
  name: id,
  avatarUrl: null,
  personal,
  deleted: false,
  tier: 'FREE',
  createdAt: null,
});
const team = workspace('team');
const mine = workspace('mine', true);

const task = (id: string, completed = false): MyTask => ({
  id,
  title: id,
  priority: null,
  endDate: null,
  completed,
  inReview: false,
  doneForMe: false,
  boardId: null,
  boardName: null,
  listId: null,
  listName: null,
  workspaceId: null,
});
const page = (ids: string[], hasMoreCompleted = false): MyTasksPage => ({
  tasks: ids.map((id) => task(id)),
  hasMoreCompleted,
});

function build(reads: Partial<AccountReads> = {}) {
  const ended = jest.fn();
  const api = {
    workspaces: jest.fn(async () => [team, mine]),
    myTasks: jest.fn(async ({ id }: Workspace) => page([`t-${id}`])),
    ...reads,
  };
  const controller = new TasksController(api, ended, {
    userId: 'user-1',
    service: tasksFor(new FakeBackend({})),
  });
  const ids = () => controller.getSnapshot().tasks.map(({ id }) => id);
  return { api, controller, ended, ids };
}

test('opens the personal workspace first', async () => {
  const t = build();
  await t.controller.refresh();
  expect(t.controller.getSnapshot().selected).toBe(mine);
  expect(t.ids()).toEqual(['t-mine']);
});

test('an account without workspaces is ready and asks for no tasks', async () => {
  const t = build({ workspaces: async () => [] });
  await t.controller.refresh();
  expect(t.controller.getSnapshot()).toMatchObject({
    workspacesLoad: 'ready',
    selected: null,
  });
  expect(t.api.myTasks).not.toHaveBeenCalled();
});

test('switching clears the earlier tasks and drops their late answer', async () => {
  let answerMine = (_page: MyTasksPage) => {};
  const slow = new Promise<MyTasksPage>((resolve) => {
    answerMine = resolve;
  });
  const t = build({
    myTasks: ({ id }) => (id === 'mine' ? slow : Promise.resolve(page(['b']))),
  });
  const first = t.controller.refresh();
  await Promise.resolve();
  await Promise.resolve();
  const second = t.controller.select(team);
  expect(t.ids()).toEqual([]);
  answerMine(page(['late']));
  await Promise.all([first, second]);
  expect(t.ids()).toEqual(['b']);
});

test('a refresh keeps the chosen workspace', async () => {
  const t = build();
  await t.controller.refresh();
  await t.controller.select(team);
  await t.controller.refresh();
  expect(t.controller.getSnapshot().selected?.id).toBe('team');
});

test('a lost membership moves to a workspace the person still has', async () => {
  let list = [team, mine];
  const t = build({ workspaces: async () => list });
  await t.controller.refresh();
  await t.controller.select(team);
  list = [mine];
  await t.controller.refresh();
  expect(t.controller.getSnapshot().selected?.id).toBe('mine');
  expect(t.ids()).toEqual(['t-mine']);
});

test('more completed tasks are added once each', async () => {
  const pages = [page(['a', 'b'], true), page(['b', 'c'])];
  const t = build({
    myTasks: async (_workspace, number) => pages[number] as MyTasksPage,
  });
  await t.controller.refresh();
  await t.controller.loadMoreCompleted();
  expect(t.ids()).toEqual(['a', 'b', 'c']);
  expect(t.controller.getSnapshot().hasMoreCompleted).toBe(false);
});

test.each([
  ['offline', ['t-mine']],
  ['unavailable', ['t-mine']],
  // The person may no longer read them.
  ['forbidden', []],
] as const)('after %s the screen keeps %j', async (failure, kept) => {
  let fails = false;
  const t = build({
    myTasks: async () => {
      if (fails) throw new ApiError(failure);
      return page(['t-mine']);
    },
  });
  await t.controller.refresh();
  fails = true;
  await t.controller.refreshTasks();
  expect(t.ids()).toEqual(kept);
  expect(t.controller.getSnapshot().tasksFailure).toBe(failure);
  expect(t.ended).not.toHaveBeenCalled();
});

test('a refused session is reported to the app', async () => {
  const t = build({
    workspaces: async () => {
      throw new ApiError('signInAgain');
    },
  });
  await t.controller.refresh();
  expect(t.ended).toHaveBeenCalledTimes(1);
});

test('nothing arrives after the account is closed', async () => {
  const t = build();
  const loading = t.controller.refresh();
  t.controller.dispose();
  await loading;
  expect(t.controller.getSnapshot().workspaces).toEqual([]);
  expect(t.api.myTasks).not.toHaveBeenCalled();
});
