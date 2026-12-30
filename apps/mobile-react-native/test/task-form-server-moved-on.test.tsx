// An open form whose task is not the same on the server any more.
// Synthetic fixtures only. No real people, accounts or tasks.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { FakeAuth, renderApp } from './fakes';
import { loseAnswer, ME, type ServerTask, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, value: string) =>
  fireEvent.changeText(screen.getByTestId(id), value);
const choose = (name: string) =>
  fireEvent.press(screen.getByRole('radio', { name }));
const save = () => press('task-form-save');
const closed = () =>
  waitFor(() => expect(screen.queryByTestId('task-form-save')).toBeNull());

async function edit(extra: Partial<ServerTask> = {}) {
  const server = new TasksServer();
  const task = server.add('t-1', { name: 'Plan', ...extra });
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
  return { server, task };
}
const bodies = (server: TasksServer) => server.writes.map(({ body }) => body);

describe('after a change whose answer was lost', () => {
  async function loseTitle() {
    const app = await edit();
    await type('task-form-title', 'Plan B');
    app.server.rule = loseAnswer('PUT');
    await save();
    await screen.findByText(/did not confirm/);
    expect(app.task.name).toBe('Plan B');
    app.server.rule = null;
    return app;
  }

  test('typing the old value back undoes the change', async () => {
    const { server, task } = await loseTitle();
    await type('task-form-title', 'Plan');
    await save();
    await closed();
    expect(task.name).toBe('Plan');
    expect(bodies(server)).toEqual([{ name: 'Plan B' }, { name: 'Plan' }]);
  });

  test('closing with the old value typed back still asks', async () => {
    await loseTitle();
    await type('task-form-title', 'Plan');
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
  });

  test('a third value is no conflict with the person’s own change', async () => {
    const { server, task } = await loseTitle();
    await type('task-form-title', 'Plan C');
    await save();
    await closed();
    expect(task.name).toBe('Plan C');
    expect(bodies(server)).toEqual([{ name: 'Plan B' }, { name: 'Plan C' }]);
  });

  test('an undo whose answer is lost as well can be undone', async () => {
    const { server, task } = await loseTitle();
    await type('task-form-title', 'Plan');
    server.rule = loseAnswer('PUT');
    await save();
    await screen.findByText(/did not confirm/);
    server.rule = null;
    await type('task-form-title', 'Plan B');
    await save();
    await closed();
    expect(task.name).toBe('Plan B');
  });

  test('what somebody else wrote since then is still a conflict', async () => {
    const { server, task } = await loseTitle();
    task.name = 'Theirs';
    await type('task-form-title', 'Plan C');
    await save();
    expect(await screen.findByText('Title: Theirs')).toBeOnTheScreen();
    expect(bodies(server)).toEqual([{ name: 'Plan B' }]);
  });

  test('a due day can be taken back', async () => {
    const { server, task } = await edit();
    await press('task-form-end-date');
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await press(`month-strip-day-${key}`);
    server.rule = loseAnswer('PUT');
    await save();
    await screen.findByText(/did not confirm/);
    server.rule = null;
    expect(task.end_date).not.toBeNull();
    await press('task-form-end-date-clear');
    await save();
    await closed();
    expect(task.end_date).toBeNull();
  });
});

describe('after somebody moved the task to another board', () => {
  test('a list of the earlier board is not sent', async () => {
    const { server, task } = await edit();
    await type('task-form-title', 'Plan B');
    await press('task-form-list');
    await choose('Doing');
    task.list_id = 'l-single';
    await save();
    expect(await screen.findByText(/moved to another board/)).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    expect(screen.getByTestId('task-form-title').props.value).toBe('Plan B');

    // The form offers the lists of the board the task is on now.
    await press('task-form-list');
    expect(screen.getByRole('radio', { name: 'Inbox' })).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Doing' })).toBeNull();
    await choose('Inbox');
    await save();
    await closed();
    expect(bodies(server)).toEqual([{ name: 'Plan B' }]);
    expect(task.list_id).toBe('l-single');
  });

  test('other changes are saved and leave it there', async () => {
    const { server, task } = await edit();
    await type('task-form-title', 'Plan B');
    task.list_id = 'l-single';
    await save();
    await closed();
    expect(bodies(server)).toEqual([{ name: 'Plan B' }]);
    expect(task.list_id).toBe('l-single');
  });

  test('a form that stays open has the lists of the new board', async () => {
    const { task } = await edit();
    await type('task-form-title', 'Mine');
    Object.assign(task, { name: 'Theirs', list_id: 'l-single' });
    await save();
    await fireEvent.press(await screen.findByText('Keep editing'));
    await press('task-form-list');
    expect(screen.getByRole('radio', { name: 'Inbox' })).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Doing' })).toBeNull();
  });
});
