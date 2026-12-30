// The comments of one task in the whole app, over an in-memory server.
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

const typed = () => screen.getByTestId('task-comment-input').props.value;
const type = (text: string) =>
  fireEvent.changeText(screen.getByTestId('task-comment-input'), text);
const send = () => fireEvent.press(screen.getByTestId('task-comment-submit'));

async function open(server = new TasksServer()) {
  server.add('t-1');
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
  await screen.findByTestId('task-facts-title');
  return { ...app, auth, server };
}
const ready = () => screen.findByTestId('task-comment-input');

test('shows every page, oldest first, with who wrote it', async () => {
  const server = new TasksServer();
  server.pageSize = 2;
  for (const body of ['One', 'Two', 'Three']) {
    const id = `c-${server.comments.length + 1}`;
    server.comments.push({ id, task: 't-1', body, by: 'user-9' });
  }
  await open(server);
  await ready();
  const shown = screen.getAllByText(/^(One|Two|Three)$/);
  expect(shown.map(({ props }) => String(props.children))).toEqual([
    'One',
    'Two',
    'Three',
  ]);
  expect(screen.getAllByText('Person user-9')).toHaveLength(3);
});

test('a comment is sent once and then shown', async () => {
  const { server } = await open();
  expect(await screen.findByText('No comments yet')).toBeOnTheScreen();
  await type(' Looks good ');
  await send();
  expect(await screen.findByText('Looks good')).toBeOnTheScreen();
  expect(typed()).toBe('');
  expect(server.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/workspaces/mine/tasks/t-1/comments',
      body: { body: 'Looks good' },
    },
  ]);
});

test('a lost answer to a comment that arrived adds no second one', async () => {
  const { server } = await open();
  await ready();
  server.rule = loseAnswer('POST');
  await type('Looks good');
  await send();
  expect(await screen.findByText('Looks good')).toBeOnTheScreen();
  await waitFor(() => expect(typed()).toBe(''));
  expect(server.comments).toHaveLength(1);
  expect(server.writes).toHaveLength(1);
});

test('is looked for before it is sent again', async () => {
  const { server } = await open();
  await ready();
  // The comment arrives, but neither its answer nor the next read does.
  let lost = false;
  server.rule = (request, next) => {
    const answer = next();
    if (request.method === 'POST') lost = true;
    if (lost && request.path.includes('/comments')) {
      throw new TypeError('Network failed');
    }
    return answer;
  };
  await type('Looks good');
  await send();
  expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
  expect(typed()).toBe('Looks good');
  server.rule = null;
  await send();
  await waitFor(() => expect(typed()).toBe(''));
  expect(server.comments).toHaveLength(1);
  expect(server.writes).toHaveLength(1);
});

test('one that never arrived is sent again by the person', async () => {
  const { server } = await open();
  await ready();
  server.rule = refuse('POST', 503);
  await type('Looks good');
  await send();
  expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
  expect(server.writes).toHaveLength(1);
  server.rule = null;
  await send();
  expect(await screen.findByText('Looks good')).toBeOnTheScreen();
  expect(server.comments).toHaveLength(1);
});

test('a refusal keeps the text', async () => {
  const { server } = await open();
  await ready();
  server.rule = refuse('POST', 403);
  await type('Looks good');
  await send();
  expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
  expect(typed()).toBe('Looks good');
  expect(server.comments).toEqual([]);
});

test('typed text outlives the form above the task, and Back asks', async () => {
  await open();
  await ready();
  await type('Half a thought');
  await fireEvent.press(screen.getByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
  await act(async () => void goBack());
  await ready();
  expect(typed()).toBe('Half a thought');
  await act(async () => void goBack());
  expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
});

test('Back waits for a comment on its way', async () => {
  const { server } = await open();
  await ready();
  const held = hold('POST');
  server.rule = held.rule;
  await type('Looks good');
  await send();
  await act(async () => void goBack());
  expect(screen.queryByText('Discard changes?')).toBeNull();
  expect(screen.getByTestId('task-facts-title')).toBeOnTheScreen();
  await act(async () => held.release());
  expect(await screen.findByText('Looks good')).toBeOnTheScreen();
  expect(server.comments).toHaveLength(1);
});

test('nothing opens over a comment on its way, and it is sent once', async () => {
  const { server } = await open();
  await ready();
  const held = hold('POST');
  server.rule = held.rule;
  await type('Looks good');
  await send();
  await fireEvent.press(screen.getByTestId('task-detail-edit'));
  expect(screen.queryByTestId('task-form-title')).toBeNull();
  await act(async () => held.release());
  await screen.findByText('Looks good');
  await fireEvent.press(screen.getByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
  await act(async () => void goBack());
  await ready();
  expect(typed()).toBe('');
  expect(server.writes).toHaveLength(1);
});

test('the text is cleared although its page was covered meanwhile', async () => {
  const { server, session } = await open();
  await ready();
  const held = hold('POST');
  server.rule = held.rule;
  await type('Looks good');
  await send();
  const { controller } = session.getSnapshot();
  await act(async () =>
    controller!.openForm({ id: 't-1', workspaceId: 'mine' })
  );
  await screen.findByTestId('task-form-title');
  // Back on the page before the answer, the same text cannot be sent again.
  await act(async () => void goBack());
  await ready();
  await send();
  await act(async () => held.release());
  await waitFor(() => expect(typed()).toBe(''));
  expect(server.comments).toHaveLength(1);
  expect(server.writes).toHaveLength(1);
});

test('a failed load is not an empty list', async () => {
  const server = new TasksServer();
  server.rule = (request, next) =>
    request.path.includes('/comments') ? json({}, 503) : next();
  await open(server);
  expect(await screen.findByText('Failed to load comments')).toBeOnTheScreen();
  expect(screen.queryByText('No comments yet')).toBeNull();
  expect(screen.queryByTestId('task-comment-input')).toBeNull();
});

test('nothing more is sent once another account is here', async () => {
  const { server, auth } = await open();
  await ready();
  const held = hold('POST');
  server.rule = held.rule;
  await type('Looks good');
  await send();
  await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  await act(async () => held.release());
  expect(server.writes).toHaveLength(1);
  expect(screen.queryByText('Looks good')).toBeNull();
});

describe('changing and deleting', () => {
  const save = () =>
    fireEvent.press(screen.getByTestId('task-comment-edit-save-c-1'));
  const PATH = '/api/v1/workspaces/mine/tasks/t-1/comments/c-1';

  async function mine() {
    const server = new TasksServer();
    server.comments.push({ id: 'c-1', task: 't-1', body: 'Mine', by: ME });
    server.comments.push({ id: 'c-2', task: 't-1', body: 'Theirs', by: 'u-9' });
    const app = await open(server);
    await ready();
    return app;
  }
  async function change(text: string) {
    await fireEvent.press(screen.getByTestId('task-comment-edit-c-1'));
    await fireEvent.changeText(
      screen.getByTestId('task-comment-edit-input-c-1'),
      text
    );
  }
  async function remove() {
    await fireEvent.press(screen.getByTestId('task-comment-delete-c-1'));
    await fireEvent.press(screen.getByText('Delete'));
  }

  test('is offered for the person’s own comments only', async () => {
    await mine();
    expect(screen.getByTestId('task-comment-edit-c-1')).toBeOnTheScreen();
    expect(screen.queryByTestId('task-comment-edit-c-2')).toBeNull();
    expect(screen.queryByTestId('task-comment-delete-c-2')).toBeNull();
  });

  test('a changed comment is saved and shown', async () => {
    const { server } = await mine();
    await change('Better');
    await save();
    expect(await screen.findByText('Better')).toBeOnTheScreen();
    expect(server.writes).toEqual([
      { method: 'PATCH', path: PATH, body: { body: 'Better' } },
    ]);
  });

  test('text from another device is replaced only by a second try', async () => {
    const { server } = await mine();
    await change('Better');
    server.comments[0]!.body = 'From the laptop';
    await save();
    expect(await screen.findByText(/changed elsewhere/)).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    await save();
    expect(await screen.findByText('Better')).toBeOnTheScreen();
    expect(server.comments[0]!.body).toBe('Better');
  });

  /** The screen reads the task again while the change is still open. */
  const reload = (session: Awaited<ReturnType<typeof open>>['session']) =>
    act(async () => {
      const { controller } = session.getSnapshot();
      await controller!.getSnapshot().details.at(-1)!.comments.load();
    });

  test('a reload meanwhile does not hide that the text is newer', async () => {
    const { server, session } = await mine();
    await change('Better');
    expect(screen.queryByTestId('task-comment-changed-c-1')).toBeNull();
    server.comments[0]!.body = 'From the laptop';
    await reload(session);
    // What would be replaced stands above the box, before any try.
    const newer = within(screen.getByTestId('task-comment-changed-c-1'));
    expect(newer.getByText('From the laptop')).toBeOnTheScreen();
    await save();
    expect(await screen.findByText(/changed elsewhere/)).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    // Text that is newer still is named as well.
    server.comments[0]!.body = 'From the tablet';
    await save();
    expect(await screen.findByText('From the tablet')).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    await save();
    expect(await screen.findByText('Better')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
  });

  test('typed text outlives its comment until it is discarded', async () => {
    const { server, session } = await mine();
    await change('Better');
    server.comments.shift();
    await reload(session);
    expect(screen.getByText(/was deleted elsewhere/)).toBeOnTheScreen();
    const input = () => screen.queryByTestId('task-comment-edit-input-c-1');
    expect(input()!.props.value).toBe('Better');
    await save();
    expect(server.writes).toEqual([]);
    await act(async () => void goBack());
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep editing'));
    await fireEvent.press(screen.getByTestId('task-comment-edit-cancel-c-1'));
    await fireEvent.press(screen.getByText('Discard'));
    expect(input()).toBeNull();
    expect(screen.getByText('Theirs')).toBeOnTheScreen();
  });

  test('an unchanged box closes with its deleted comment', async () => {
    const { server, session } = await mine();
    await fireEvent.press(screen.getByTestId('task-comment-edit-c-1'));
    server.comments.shift();
    await reload(session);
    expect(screen.queryByTestId('task-comment-edit-input-c-1')).toBeNull();
  });

  test('a lost answer to a change that was made is no failure', async () => {
    const { server } = await mine();
    server.rule = loseAnswer('PATCH');
    await change('Better');
    await save();
    expect(await screen.findByText('Better')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
  });

  test('a refused change keeps its text, also below the form', async () => {
    const { server } = await mine();
    server.rule = refuse('PATCH', 403);
    await change('Better');
    await save();
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('task-detail-edit'));
    await screen.findByTestId('task-form-title');
    await act(async () => void goBack());
    const input = await screen.findByTestId('task-comment-edit-input-c-1');
    expect(input.props.value).toBe('Better');
  });

  test('a deleted comment goes away', async () => {
    const { server } = await mine();
    await remove();
    await waitFor(() => expect(screen.queryByText('Mine')).toBeNull());
    expect(server.comments.map(({ id }) => id)).toEqual(['c-2']);
  });

  test.each(['lost answer', 'deleted elsewhere'])(
    'one that is gone counts as deleted (%s)',
    async (what) => {
      const { server } = await mine();
      if (what === 'lost answer') server.rule = loseAnswer('DELETE');
      else server.comments.shift();
      await remove();
      await waitFor(() => expect(screen.queryByText('Mine')).toBeNull());
      expect(screen.queryByText(/^Not saved\./)).toBeNull();
      expect(server.writes).toHaveLength(1);
    }
  );

  test('a refused delete says so and keeps the comment', async () => {
    const { server } = await mine();
    server.rule = refuse('DELETE', 403);
    await remove();
    expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
    expect(screen.getByText('Mine')).toBeOnTheScreen();
  });
});
