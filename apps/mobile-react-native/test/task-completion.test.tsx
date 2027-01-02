// Marking tasks done and not done in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { FakeAuth, json, renderApp } from './fakes';
import { hold, loseAnswer, ME, refuse, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));

async function open(server: TasksServer, locale: 'en' | 'vi' = 'en') {
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server, locale });
  await screen.findByTestId('my-tasks-create');
  return { ...app, server };
}

describe('done and not done', () => {
  const check = (id = 't-1') => press(`my-task-check-${id}`);
  const checked = () =>
    screen.getByTestId('my-task-check-t-1').props.accessibilityState?.checked;

  test('moves to the done list and back to where it was', async () => {
    const server = new TasksServer();
    server.add('t-1', { list_id: 'l-doing' });
    const held = hold('PUT');
    server.rule = held.rule;
    await open(server);
    await press('my-task-check-t-1');
    await check();
    // Not shown as done, and not sent twice, before the server answered.
    expect(checked()).toBe(false);
    await act(async () => held.release());
    await waitFor(() => expect(screen.queryByText('Task t-1')).toBeNull());
    expect(server.writes.map(({ body }) => body)).toEqual([
      { list_id: 'l-done' },
    ]);
    await press('task-section-completed');
    expect(checked()).toBe(true);
    await check();
    await waitFor(() =>
      expect(server.tasks.get('t-1')?.list_id).toBe('l-doing')
    );
    await waitFor(() => expect(checked()).toBe(false));
  });

  test('one change at a time, until the list shows it', async () => {
    const server = new TasksServer();
    server.add('t-1');
    let release = () => {};
    let held: 'PUT' | 'GET' | null = 'PUT';
    server.rule = async (request, next) => {
      const answer = next();
      const list = request.path.startsWith('/api/v1/users/me/tasks?');
      if (request.method === held && (held === 'PUT' || list)) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return answer;
    };
    const { session } = await open(server);
    const { controller } = session.getSnapshot();
    const [task] = controller!.getSnapshot().tasks;
    const off = () =>
      screen.getByTestId('my-task-check-t-1').props.accessibilityState.disabled;
    await act(async () => {
      void controller!.toggleCompleted(task!);
      void controller!.toggleCompleted(task!);
    });
    expect(off()).toBe(true);
    // Trying to undo it while the first change, or the list, is on its way.
    await check();
    held = 'GET';
    await act(async () => release());
    expect(off()).toBe(true);
    await check();
    held = null;
    await act(async () => release());
    expect(server.writes.map(({ body }) => body)).toEqual([
      { list_id: 'l-done' },
    ]);
    // Now it is shown as done and can be undone.
    await press('task-section-completed');
    expect(checked()).toBe(true);
    expect(off()).toBe(false);
    await check();
    await waitFor(() => expect(checked()).toBe(false));
    expect(server.writes).toHaveLength(2);
    expect(server.tasks.get('t-1')?.list_id).toBe('l-todo');
  });

  test('a retry keeps its place while the list is read again', async () => {
    const server = new TasksServer();
    server.add('t-1');
    const { session } = await open(server);
    const controller = session.getSnapshot().controller!;
    const [task] = controller.getSnapshot().tasks;
    const waiting: Record<string, () => void> = {};
    let puts = 0;
    let lists = 0;
    server.rule = async (request, next) => {
      const list = request.path.startsWith('/api/v1/users/me/tasks?');
      const put = request.method === 'PUT';
      if (put && ++puts === 1) throw new TypeError('lost');
      const answer = next();
      const name = put ? 'retry' : list && ++lists === 1 ? 'list' : null;
      if (name) {
        await new Promise<void>((resolve) => {
          waiting[name] = resolve;
        });
      }
      return answer;
    };
    await act(async () => void controller.toggleCompleted(task!));
    await waitFor(() => expect(waiting.list).toBeDefined());
    expect(controller.getSnapshot().pending).toEqual([]);
    await act(async () => void controller.toggleCompleted(task!));
    await waitFor(() => expect(waiting.retry).toBeDefined());
    await act(async () => waiting.list!());
    expect(controller.getSnapshot().pending).toEqual(['t-1']);
    await act(async () => waiting.retry!());
    await waitFor(() => expect(controller.getSnapshot().pending).toEqual([]));
    expect(puts).toBe(2);
    expect(server.tasks.get('t-1')?.list_id).toBe('l-done');
  });

  test('a task marked as completed in an open list is still open', async () => {
    const server = new TasksServer();
    server.add('t-1', { completed: true });
    await open(server);
    expect(checked()).toBe(false);
    await press('my-task-card-t-1');
    await fireEvent.press(await screen.findByTestId('task-detail-edit'));
    expect(await screen.findByTestId('task-form-title')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Back'));
    await screen.findByTestId('task-detail');
    await fireEvent.press(screen.getByLabelText('Back'));
    await check();
    await waitFor(() =>
      expect(server.tasks.get('t-1')?.list_id).toBe('l-done')
    );
  });

  test('a task in review is open, and a tick moves it to done', async () => {
    const server = new TasksServer();
    server.add('t-1', { list_id: 'l-review' });
    await open(server);
    expect(checked()).toBe(false);
    await check();
    await waitFor(() =>
      expect(server.tasks.get('t-1')?.list_id).toBe('l-done')
    );
    await press('task-section-completed');
    await waitFor(() => expect(checked()).toBe(true));
    await check();
    await waitFor(() =>
      expect(server.tasks.get('t-1')?.list_id).toBe('l-review')
    );
  });

  test.each([
    ['en', 'Mark “Task t-1” as done', 'Mark “Task t-1” as not done'],
    [
      'vi',
      'Đánh dấu “Task t-1” là đã xong',
      'Đánh dấu “Task t-1” là chưa xong',
    ],
  ] as const)('the checkbox names its task (%s)', async (locale, done, not) => {
    const server = new TasksServer();
    server.add('t-1');
    await open(server, locale);
    await fireEvent.press(screen.getByLabelText(done));
    await waitFor(() => expect(screen.queryByText('Task t-1')).toBeNull());
    await press('task-section-completed');
    expect(screen.getByLabelText(not)).toBeOnTheScreen();
  });

  test('a task in review is never late', async () => {
    const server = new TasksServer();
    server.add('t-1', {
      list_id: 'l-review',
      end_date: '2026-03-01T00:00:00Z',
    });
    await open(server);
    expect(await screen.findByText('Task t-1')).toBeOnTheScreen();
    expect(screen.queryByTestId('task-section-overdue')).toBeNull();
    expect(screen.queryByText(/Mar/)).toBeNull();
  });

  test.each([
    ['a closed list', { ws: 'team', list_id: 'l-team' }],
    ['no such list', { list_id: 'l-single' }],
  ])('a board with %s moves nothing and says so', async (_, place) => {
    const server = new TasksServer();
    server.add('t-1', place);
    await open(server);
    await check();
    expect(
      await screen.findByText('This board has no list for finished tasks.')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Cancel'));
    expect(screen.queryByTestId('task-done-for-me-confirm')).toBeNull();
    expect(server.writes).toEqual([]);
    expect(checked()).toBe(false);
  });

  test('the person can mark it for themselves, and take it back', async () => {
    const server = new TasksServer();
    server.add('t-1', { ws: 'team', list_id: 'l-team' });
    await open(server);
    await check();
    await fireEvent.press(await screen.findByText('Mark as done only for me'));
    await waitFor(() => expect(server.overrides.has('t-1')).toBe(true));
    await press('task-section-completed');
    expect(await screen.findByText('Done for you')).toBeOnTheScreen();
    // A screen reader says the mark as well.
    expect(screen.getByLabelText('Task t-1, Done for you')).toBeOnTheScreen();
    await check();
    await waitFor(() => expect(server.overrides.has('t-1')).toBe(false));
    expect(server.tasks.get('t-1')?.list_id).toBe('l-team');
  });

  test('a refusal is said and changes nothing', async () => {
    const server = new TasksServer();
    server.add('t-1');
    server.rule = refuse('PUT', 403);
    await open(server);
    await check();
    expect(
      await screen.findByText(/Not saved\. You do not have permission/)
    ).toBeOnTheScreen();
    expect(checked()).toBe(false);
    server.rule = null;
    await fireEvent.press(screen.getByText('Retry'));
    await waitFor(() =>
      expect(server.tasks.get('t-1')?.list_id).toBe('l-done')
    );
  });

  test('retry after a lost answer does not undo it', async () => {
    const server = new TasksServer();
    server.add('t-1');
    server.rule = loseAnswer('PUT');
    await open(server);
    await check();
    await screen.findByText(/did not confirm/);
    server.rule = null;
    await fireEvent.press(screen.getByText('Retry'));
    await waitFor(() =>
      expect(screen.queryByText(/did not confirm/)).toBeNull()
    );
    expect(server.writes).toHaveLength(1);
    expect(server.tasks.get('t-1')?.list_id).toBe('l-done');
  });
});
