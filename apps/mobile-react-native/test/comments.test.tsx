// The comments of one task in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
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
