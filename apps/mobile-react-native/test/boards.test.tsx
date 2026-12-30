// The boards of a workspace in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { goBack } from '../src/connected/shell/backSteps';
import { FakeAuth, json, renderApp } from './fakes';
import { hold, loseAnswer, ME, refuse, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const back = () => act(async () => void goBack());
const column = (list: string) =>
  within(screen.getByTestId(`kanban-column-${list}`));
const reads = (server: TasksServer) =>
  server.requests.filter(({ path }) => path.includes('/tasks?boardId='));

function twoTasks() {
  const server = new TasksServer();
  server.add('t-1', { name: 'Plan' });
  server.add('t-2', { name: 'Draft', list_id: 'l-doing', assignee_ids: [] });
  server.add('t-3', { name: 'Elsewhere', list_id: 'l-single' });
  return server;
}

async function openBoards(server = twoTasks()) {
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-tasks-boards'));
  return { ...app, auth, server };
}

async function openBoard(server = twoTasks()) {
  const app = await openBoards(server);
  await fireEvent.press(await screen.findByTestId('board-card-b-1'));
  await screen.findByTestId('kanban-column-l-todo');
  return app;
}

async function move(task: string, list: string) {
  await press(`board-task-move-${task}`);
  await press(`move-task-to-${list}`);
}

describe('reading', () => {
  test('shows the boards, and one with its lists and tasks', async () => {
    const { server } = await openBoards();
    expect(await screen.findByText('Launch')).toBeOnTheScreen();
    expect(screen.getByText('Home')).toBeOnTheScreen();
    expect(screen.queryByText('Team board')).toBeNull();
    await press('board-card-b-1');
    await screen.findByTestId('kanban-column-l-todo');
    expect(column('l-todo').getByText('Plan')).toBeOnTheScreen();
    expect(column('l-doing').getByText('Draft')).toBeOnTheScreen();
    expect(screen.queryByText('Elsewhere')).toBeNull();
    expect(server.writes).toEqual([]);
  });

  test('Back goes from the board to the boards to My Tasks', async () => {
    await openBoard();
    await back();
    expect(await screen.findByTestId('board-card-b-1')).toBeOnTheScreen();
    await back();
    expect(await screen.findByTestId('my-tasks-create')).toBeOnTheScreen();
  });

  test('a task opens from the board, and its change shows there', async () => {
    const { server } = await openBoard();
    await press('board-task-t-2');
    await screen.findByTestId('task-facts-title');
    server.tasks.get('t-2')!.name = 'Final draft';
    await back();
    expect(await screen.findByText('Final draft')).toBeOnTheScreen();
    expect(screen.getByTestId('kanban-column-l-doing')).toBeOnTheScreen();
  });

  test('a board that cannot be read is not shown as empty', async () => {
    const server = twoTasks();
    await openBoards(server);
    await screen.findByTestId('board-card-b-1');
    server.rule = (request, next) =>
      request.path.includes('/tasks?boardId=') ? json({}, 503) : next();
    await press('board-card-b-1');
    expect(
      await screen.findByText(/not available right now/)
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('kanban-column-l-todo')).toBeNull();
    server.rule = null;
    await fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('Plan')).toBeOnTheScreen();
  });

  test('no permission shows none of the boards', async () => {
    const server = twoTasks();
    server.rule = (request, next) =>
      request.path.includes('/task-boards?') ? json({}, 403) : next();
    await openBoards(server);
    expect(await screen.findByText('Access restricted')).toBeOnTheScreen();
    expect(screen.queryByText('Launch')).toBeNull();
  });

  test('says that there are more tasks, and reads them when asked', async () => {
    const server = twoTasks();
    server.pageSize = 1;
    for (let i = 0; i < 4; i++) server.add(`m-${i}`, { name: `More ${i}` });
    await openBoard(server);
    expect(column('l-todo').getByText('3+')).toBeOnTheScreen();
    expect(screen.queryByText('More 3')).toBeNull();
    expect(reads(server)).toHaveLength(4);
    await press('board-detail-load-more');
    expect(await screen.findByText('More 3')).toBeOnTheScreen();
    expect(screen.queryByTestId('board-detail-load-more')).toBeNull();
    expect(column('l-todo').getByText('5')).toBeOnTheScreen();
  });
});

describe('moving a task to another list', () => {
  test('shows it there once the server has it there', async () => {
    const { server } = await openBoard();
    const held = hold('PUT');
    server.rule = held.rule;
    await move('t-1', 'l-doing');
    expect(column('l-todo').getByText('Plan')).toBeOnTheScreen();
    await act(async () => held.release());
    await waitFor(() =>
      expect(column('l-doing').getByText('Plan')).toBeOnTheScreen()
    );
    expect(server.writes).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/workspaces/mine/tasks/t-1',
        body: { list_id: 'l-doing' },
      },
    ]);
  });

  test('a refusal leaves it where it is and says so', async () => {
    const { server } = await openBoard();
    server.rule = refuse('PUT', 403);
    await move('t-1', 'l-doing');
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    expect(column('l-todo').getByText('Plan')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
  });

  test('a lost answer is said, not repeated, and the board is read', async () => {
    const { server } = await openBoard();
    server.rule = loseAnswer('PUT');
    await move('t-1', 'l-doing');
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    await waitFor(() =>
      expect(column('l-doing').getByText('Plan')).toBeOnTheScreen()
    );
    expect(server.writes).toHaveLength(1);
  });

  test('a task that somebody else moved stays where they put it', async () => {
    const { server } = await openBoard();
    server.tasks.get('t-1')!.list_id = 'l-done';
    await move('t-1', 'l-doing');
    expect(await screen.findByText(/moved this task first/)).toBeOnTheScreen();
    await waitFor(() =>
      expect(column('l-done').getByText('Plan')).toBeOnTheScreen()
    );
    expect(server.writes).toEqual([]);
  });

  test('My Tasks knows of it', async () => {
    await openBoard();
    await move('t-1', 'l-done');
    await waitFor(() =>
      expect(column('l-done').getByText('Plan')).toBeOnTheScreen()
    );
    await back();
    await back();
    await screen.findByTestId('my-tasks-create');
    await waitFor(() =>
      expect(screen.queryByTestId('my-task-card-t-1')).toBeNull()
    );
  });
});

test('nothing of a board stays after another account signs in', async () => {
  const { server, auth } = await openBoard();
  const held = hold('GET');
  server.rule = held.rule;
  await move('t-1', 'l-doing');
  await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  expect(screen.queryByText('Launch')).toBeNull();
  await act(async () => held.release());
  expect(server.writes).toEqual([]);
  expect(screen.queryByTestId('kanban-column-l-todo')).toBeNull();
});
