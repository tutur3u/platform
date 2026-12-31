// The subtasks of one task in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { goBack } from '../src/connected/shell/backSteps';
import { FakeAuth, json, renderApp } from './fakes';
import { hold, loseAnswer, ME, refuse, TasksServer } from './tasks-server';

const TASKS = '/api/v1/workspaces/mine/tasks';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const typed = () => screen.getByTestId('subtask-new-title').props.value;
const type = (title: string) =>
  fireEvent.changeText(screen.getByTestId('subtask-new-title'), title);
const back = () => act(async () => void goBack());

async function open(server = new TasksServer()) {
  if (!server.tasks.has('t-1')) server.add('t-1', { list_id: 'l-doing' });
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
  await screen.findByTestId('task-facts-title');
  return { ...app, auth, server };
}

/** A task with one open subtask. */
function family() {
  const server = new TasksServer();
  server.add('t-1');
  server.add('c-1', { name: 'Draft', list_id: 'l-doing' });
  server.parents.set('c-1', 't-1');
  return server;
}

const requests = (server: TasksServer) =>
  server.writes.map(({ method, path }) => `${method} ${path}`);
const LINK = `POST ${TASKS}/t-1/relationships`;

describe('adding', () => {
  test('creates the task beside its parent and links it', async () => {
    const { server } = await open();
    expect(await screen.findByText('No subtasks')).toBeOnTheScreen();
    await type(' Draft ');
    await press('subtask-add');
    expect(await screen.findByTestId('subtask-open-new-1')).toBeOnTheScreen();
    expect(typed()).toBe('');
    expect(screen.getByText('0/1')).toBeOnTheScreen();
    expect(requests(server)).toEqual([`POST ${TASKS}`, LINK]);
    expect(server.writes.map(({ body }) => body)).toEqual([
      expect.objectContaining({
        id: 'new-1',
        name: 'Draft',
        listId: 'l-doing',
      }),
      {
        source_task_id: 't-1',
        target_task_id: 'new-1',
        type: 'parent_child',
      },
    ]);
  });

  test('two quick taps add one', async () => {
    const { server, session } = await open();
    await type('Draft');
    const held = hold('POST');
    server.rule = held.rule;
    const detail = session
      .getSnapshot()
      .controller!.getSnapshot()
      .details.at(-1)!;
    const { task } = detail.getSnapshot();
    await act(async () => {
      void detail.subtasks.add(task!);
      void detail.subtasks.add(task!);
    });
    await act(async () => held.release());
    await screen.findByTestId('subtask-open-new-1');
    expect(requests(server)).toEqual([`POST ${TASKS}`, LINK]);
  });

  test('a lost answer to the first step keeps the text and one task', async () => {
    const { server } = await open();
    await type('Draft');
    server.rule = loseAnswer('POST');
    await press('subtask-add');
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    expect(typed()).toBe('Draft');
    expect(server.writes).toHaveLength(1);

    server.rule = null;
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-1');
    expect(server.tasks.size).toBe(2);
    expect(screen.queryByText(/did not confirm/)).toBeNull();
  });

  test('another title is another task, and the first stays in mind', async () => {
    const { server } = await open();
    await type('First');
    server.rule = loseAnswer('POST');
    await press('subtask-add');
    await screen.findByText(/did not confirm/);
    server.rule = null;
    await type('Second');
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-2');
    expect(server.tasks.get('new-1')?.name).toBe('First');
    expect(server.tasks.get('new-2')?.name).toBe('Second');
    expect(screen.getByText(/did not confirm your new task/)).toBeOnTheScreen();
    // The first title again takes up the first task.
    await type('First');
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-1');
    expect(server.tasks.size).toBe(3);
    expect(screen.queryByText(/did not confirm/)).toBeNull();
  });

  test('a link whose answer was lost shows without another try', async () => {
    const { server } = await open();
    await type('Draft');
    server.rule = (request, next) => {
      const answer = next();
      if (request.method === 'POST' && request.path.endsWith('ships')) {
        throw new TypeError('Network failed');
      }
      return answer;
    };
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-1');
    await waitFor(() => expect(typed()).toBe(''));
    expect(screen.queryByText(/did not confirm/)).toBeNull();
    expect(requests(server)).toEqual([`POST ${TASKS}`, LINK]);
  });

  test.each(['at once', 'after a reload'])(
    'the next one typed is a second task, added %s',
    async (when) => {
      const { server } = await open();
      await type('First');
      // The link arrives, but neither its answer nor the next read does.
      let lost = false;
      server.rule = (request, next) => {
        const answer = next();
        if (request.path.endsWith('ships')) {
          lost ||= request.method === 'POST';
          if (lost) throw new TypeError('Network failed');
        }
        return answer;
      };
      await press('subtask-add');
      await screen.findByTestId('subtasks-retry');
      server.rule = null;
      await type('Second');
      if (when === 'after a reload') {
        await press('subtasks-retry');
        await screen.findByTestId('subtask-open-new-1');
        expect(typed()).toBe('Second');
      }
      await press('subtask-add');
      await screen.findByTestId('subtask-open-new-2');
      expect(server.tasks.get('new-1')?.name).toBe('First');
      expect(server.tasks.get('new-2')?.name).toBe('Second');
      expect(requests(server)).toEqual([
        `POST ${TASKS}`,
        LINK,
        `POST ${TASKS}`,
        LINK,
      ]);
    }
  );

  test('a refused link says where the task is, and is tried again alone', async () => {
    const { server } = await open();
    await type('Draft');
    server.rule = (request, next) =>
      request.method === 'POST' && request.path.endsWith('ships')
        ? json({}, 403)
        : next();
    await press('subtask-add');
    expect(
      await screen.findByText(/on its board, but not a subtask here yet/)
    ).toBeOnTheScreen();
    expect(typed()).toBe('Draft');
    server.rule = null;
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-1');
    expect(requests(server)).toEqual([`POST ${TASKS}`, LINK, LINK]);
    expect(server.tasks.size).toBe(2);
  });

  test('one that was deleted before its link is made anew', async () => {
    const { server } = await open();
    await type('Draft');
    server.rule = (request, next) =>
      request.method === 'POST' && request.path.endsWith('ships')
        ? json({}, 403)
        : next();
    await press('subtask-add');
    await screen.findByText(/not a subtask here yet/);
    server.rule = null;
    server.tasks.delete('new-1');
    await press('subtask-add');
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    expect(typed()).toBe('Draft');
    await press('subtask-add');
    expect(await screen.findByTestId('subtask-open-new-2')).toBeOnTheScreen();
  });

  test('two that were not linked are named, and followed up', async () => {
    const { server, session } = await open();
    server.rule = (request, next) =>
      request.method === 'POST' && request.path.endsWith('ships')
        ? json({}, 403)
        : next();
    for (const title of ['First', 'Second']) {
      await type(title);
      await press('subtask-add');
      await screen.findByText(/^The task is on its board/);
    }
    expect(screen.getByText(/“First” is on its board/)).toBeOnTheScreen();
    expect(screen.queryByText(/did not confirm/)).toBeNull();
    const { details } = session.getSnapshot().controller!.getSnapshot();
    expect(details.at(-1)!.subtasks.leftBehind.map(({ id }) => id)).toEqual([
      'new-1',
      'new-2',
    ]);
  });

  test('a refused task is not called created', async () => {
    const { server } = await open();
    await type('Draft');
    server.rule = refuse('POST', 403);
    await press('subtask-add');
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    expect(typed()).toBe('Draft');
    expect(server.tasks.size).toBe(1);
  });

  test('below a done task it goes to a list for open work', async () => {
    const server = new TasksServer();
    server.add('t-1', { list_id: 'l-done' });
    const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
    const { session } = await renderApp({ auth, backend: server });
    const { controller } = session.getSnapshot();
    await act(async () =>
      controller!.openTask({ id: 't-1', workspaceId: null })
    );
    await screen.findByTestId('subtask-new-title');
    await type('Draft');
    await press('subtask-add');
    await screen.findByTestId('subtask-open-new-1');
    expect(server.tasks.get('new-1')?.list_id).toBe('l-todo');
  });

  test('leaving with typed text asks first', async () => {
    await open();
    await type('Draft');
    await back();
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep editing'));
    expect(typed()).toBe('Draft');
    await back();
    await fireEvent.press(screen.getByText('Discard'));
    expect(await screen.findByTestId('my-tasks-create')).toBeOnTheScreen();
  });

  test('Back waits for a change on its way, also from the question', async () => {
    const { server, session } = await open();
    await type('Draft');
    await back();
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    const held = hold('POST');
    server.rule = held.rule;
    const { controller } = session.getSnapshot();
    const detail = controller!.getSnapshot().details.at(-1)!;
    await act(async () => {
      void detail.subtasks.add(detail.getSnapshot().task!);
    });
    expect(screen.queryByText('Discard changes?')).toBeNull();
    await back();
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(screen.getByTestId('task-facts-title')).toBeOnTheScreen();
    expect(screen.getByText('Saving. One moment.')).toBeOnTheScreen();
    await act(async () => held.release());
    await screen.findByTestId('subtask-open-new-1');
    expect(screen.queryByText('Saving. One moment.')).toBeNull();
    expect(requests(server)).toEqual([`POST ${TASKS}`, LINK]);
    await back();
    expect(await screen.findByTestId('my-tasks-create')).toBeOnTheScreen();
  });

  test('nothing is sent once another account is here', async () => {
    const { server, auth } = await open();
    await type('Draft');
    const held = hold('POST');
    server.rule = held.rule;
    await press('subtask-add');
    await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
    await act(async () => held.release());
    expect(requests(server)).toEqual([`POST ${TASKS}`]);
    expect(screen.queryByText('Draft')).toBeNull();
  });
});

describe('done and not done', () => {
  test('moves to the done list and back to where it was', async () => {
    const { server } = await open(family());
    await fireEvent.press(await screen.findByTestId('subtask-toggle-c-1'));
    expect(await screen.findByText('1/1')).toBeOnTheScreen();
    expect(server.tasks.get('c-1')?.list_id).toBe('l-done');
    await press('subtask-toggle-c-1');
    expect(await screen.findByText('0/1')).toBeOnTheScreen();
    expect(server.tasks.get('c-1')?.list_id).toBe('l-doing');
  });

  test('uses the closed list where the board has no done list', async () => {
    const server = family();
    server.tasks.get('c-1')!.list_id = 'l-team';
    await open(server);
    await fireEvent.press(await screen.findByTestId('subtask-toggle-c-1'));
    expect(await screen.findByText('1/1')).toBeOnTheScreen();
    expect(server.tasks.get('c-1')?.list_id).toBe('l-shelf');
  });

  test('is marked itself where the board has neither', async () => {
    const server = family();
    server.tasks.get('c-1')!.list_id = 'l-single';
    await open(server);
    await fireEvent.press(await screen.findByTestId('subtask-toggle-c-1'));
    expect(await screen.findByText('1/1')).toBeOnTheScreen();
    await press('subtask-toggle-c-1');
    expect(await screen.findByText('0/1')).toBeOnTheScreen();
    expect(server.writes.map(({ body }) => body)).toEqual([
      { completed: true },
      { completed: false },
    ]);
  });

  test('a refusal leaves it open and says so', async () => {
    const { server } = await open(family());
    await screen.findByTestId('subtask-toggle-c-1');
    server.rule = refuse('PUT', 403);
    await press('subtask-toggle-c-1');
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    expect(screen.getByText('0/1')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
  });

  test('a lost answer shows what the server has, and is not repeated', async () => {
    const { server } = await open(family());
    await screen.findByTestId('subtask-toggle-c-1');
    server.rule = loseAnswer('PUT');
    await press('subtask-toggle-c-1');
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    expect(await screen.findByText('1/1')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
  });

  test('the list knows when the task is closed', async () => {
    const { server } = await open(family());
    await fireEvent.press(await screen.findByTestId('subtask-toggle-c-1'));
    await screen.findByText('1/1');
    const read = server.requests.length;
    await back();
    await screen.findByTestId('my-tasks-create');
    expect(
      server.requests
        .slice(read)
        .some(({ path }) => path.includes('/me/tasks?'))
    ).toBe(true);
  });
});

describe('reading', () => {
  test('a subtask opens, and Back returns to its parent', async () => {
    await open(family());
    await fireEvent.press(await screen.findByTestId('subtask-open-c-1'));
    await waitFor(() =>
      expect(screen.getByTestId('task-facts-title')).toHaveTextContent('Draft')
    );
    expect(await screen.findByText('Parent task')).toBeOnTheScreen();
    await back();
    expect(screen.getByTestId('task-facts-title')).toHaveTextContent(
      'Task t-1'
    );
  });

  test('a failed load is not an empty list', async () => {
    const server = family();
    server.rule = (request, next) =>
      request.path.endsWith('ships') ? json({}, 503) : next();
    await open(server);
    expect(
      await screen.findByText(/subtasks could not be loaded/)
    ).toBeOnTheScreen();
    expect(screen.queryByText('No subtasks')).toBeNull();
    expect(screen.queryByTestId('subtask-add')).toBeNull();
    server.rule = null;
    await press('subtasks-retry');
    expect(await screen.findByText('Draft')).toBeOnTheScreen();
  });
});
