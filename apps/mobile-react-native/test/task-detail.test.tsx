// One open task in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { goBack } from '../src/connected/shell/backSteps';
import { readableDescription } from '../src/state/task-description';
import { FakeAuth, json, renderApp } from './fakes';
import { hold, loseAnswer, ME, refuse, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));

const formatted = JSON.stringify({
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: 'Goal' }],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Ask ', marks: [{ type: 'bold' }] },
                { type: 'mention', attrs: { label: 'Team' } },
              ],
            },
          ],
        },
      ],
    },
  ],
});

const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
tomorrow.setHours(23, 59, 0, 0);

async function open(server = new TasksServer()) {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  if (!server.tasks.has('t-1')) {
    server.add('t-1', {
      description: formatted,
      priority: 'high',
      end_date: tomorrow.toISOString(),
    });
  }
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
  return {
    ...app,
    server,
    comeBack: () =>
      act(async () =>
        calls.slice(earlier).forEach(([, listener]) => {
          listener('background');
          listener('active');
        })
      ),
  };
}

const row = (id: string) =>
  screen.getByTestId(`task-facts-${id}`).props.accessibilityLabel as string;

test('shows what the task says and changes nothing', async () => {
  const { server } = await open();
  expect(await screen.findByTestId('task-facts-title')).toHaveTextContent(
    'Task t-1'
  );
  expect(screen.getByTestId('task-facts-description')).toHaveTextContent(
    /Goal\s*\[x\] Ask @Team/
  );
  expect(row('board')).toBe('Board, Launch');
  expect(row('list')).toContain('To do');
  expect(row('priority')).toContain('High');
  // A whole day needs no time beside it.
  const day = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });
  expect(row('end')).toBe(`End date, ${day.format(tomorrow)}`);
  expect(server.writes).toEqual([]);
});

test('names its people and labels', async () => {
  const server = new TasksServer();
  Object.assign(server.add('t-1'), {
    assignees: [{ id: 'p-1', display_name: 'Synthetic Person' }, {}],
    labels: [{ id: 'l-1', name: 'Urgent label', color: '#ff0000' }],
  });
  await open(server);
  expect(await screen.findByText('Synthetic Person')).toBeOnTheScreen();
  expect(screen.getByText('Urgent label')).toBeOnTheScreen();
});

test('a change in the form is shown here afterwards', async () => {
  await open();
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await fireEvent.changeText(
    await screen.findByTestId('task-form-title'),
    'New title'
  );
  await press('task-form-save');
  await waitFor(() =>
    expect(screen.getByTestId('task-facts-title')).toHaveTextContent(
      'New title'
    )
  );
  await act(async () => void goBack());
  expect(await screen.findByText('New title')).toBeOnTheScreen();
  expect(screen.getByTestId('my-tasks-create')).toBeOnTheScreen();
});

test('a change made elsewhere shows after coming back', async () => {
  const { server, comeBack } = await open();
  await screen.findByTestId('task-facts-title');
  server.tasks.get('t-1')!.name = 'Changed on the laptop';
  await comeBack();
  await waitFor(() =>
    expect(screen.getByTestId('task-facts-title')).toHaveTextContent(
      'Changed on the laptop'
    )
  );
  await act(async () => void goBack());
  expect(await screen.findByText('Changed on the laptop')).toBeOnTheScreen();
});

test('coming back keeps typed text and what was not confirmed', async () => {
  const { server, comeBack } = await open();
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await fireEvent.changeText(
    await screen.findByTestId('task-form-title'),
    'Mine'
  );
  server.rule = loseAnswer('PUT');
  await press('task-form-save');
  await screen.findByText(/did not confirm/);
  await comeBack();
  expect(screen.getByTestId('task-form-title').props.value).toBe('Mine');
  expect(screen.getByText(/did not confirm/)).toBeOnTheScreen();
  expect(server.writes).toHaveLength(1);
});

test('coming back keeps the message about a failed tick', async () => {
  const { server, comeBack } = await open();
  await screen.findByTestId('task-facts-title');
  await act(async () => void goBack());
  server.rule = refuse('PUT', 403);
  await press('my-task-check-t-1');
  await screen.findByText(/Not saved/);
  await comeBack();
  expect(screen.getByText(/Not saved/)).toBeOnTheScreen();
  expect(server.writes).toHaveLength(1);
});

test('tasks load again although the workspaces cannot be read', async () => {
  const { server, comeBack } = await open();
  await screen.findByTestId('task-facts-title');
  await act(async () => void goBack());
  server.tasks.get('t-1')!.name = 'Changed on the laptop';
  server.routes['/api/v1/workspaces'] = () => json({}, 503);
  await comeBack();
  expect(await screen.findByText('Changed on the laptop')).toBeOnTheScreen();
});

test('no permission shows nothing of the task', async () => {
  const { server, comeBack } = await open();
  await screen.findByTestId('task-facts-title');
  server.rule = (request, next) =>
    request.path.includes('/tasks/t-1') ? json({}, 403) : next();
  await comeBack();
  expect(await screen.findByText('No permission')).toBeOnTheScreen();
  expect(screen.queryByText('Task t-1')).toBeNull();
});

test('an answer for the earlier account is dropped', async () => {
  const server = new TasksServer();
  server.add('t-1');
  const held = hold('GET');
  const { auth } = await open(server);
  await screen.findByTestId('task-facts-title');
  server.rule = held.rule;
  await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  expect(screen.queryByText('Task t-1')).toBeNull();
  server.tasks.clear();
  await act(async () => held.release());
  expect(screen.queryByText('Task t-1')).toBeNull();
});

const media = { image: 'Image', video: 'Video', person: 'Unnamed person' };

test.each(['somebody@example.test', 'somebody\uFF20example.test'])(
  'an email address is never shown as a name: %s',
  async (email) => {
    const server = new TasksServer();
    Object.assign(server.add('t-1'), {
      assignees: [{ id: 'p-1', display_name: email }],
      description: JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'mention', attrs: { label: email } }],
          },
        ],
      }),
    });
    server.comments.push({ id: 'c-1', task: 't-1', body: 'Hello', by: 'u-9' });
    server.nameOf = () => `Somebody <${email}>`;
    await open(server);
    expect(await screen.findByText('Hello')).toBeOnTheScreen();
    // The assigned person and the comment's author.
    expect(screen.getAllByText('Unnamed person')).toHaveLength(2);
    expect(screen.getByText('@Unnamed person')).toBeOnTheScreen();
    expect(screen.queryByText(new RegExp(email))).toBeNull();
  }
);

test('a picture inside a sentence is a word of its own', () => {
  const stored = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'See' },
          { type: 'image' },
          { type: 'text', text: 'here' },
          { type: 'image' },
          { type: 'text', text: '.' },
        ],
      },
    ],
  });
  expect(readableDescription(stored, media)).toBe('See Image here Image.');
});

test('reads damaged lists and names what is no text', () => {
  const text = (value: string) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: value }],
  });
  const stored = JSON.stringify({
    type: 'doc',
    content: [
      { type: 'bulletList', content: [{ content: [{}, text('One')] }, {}] },
      { type: 'imageResize', attrs: { src: 'https://x.test/secret.png' } },
      text('Two'),
      { type: 'youtube' },
    ],
  });
  const lines = readableDescription(stored, media).split('\n');
  expect(lines.map((line) => line.trim())).toEqual([
    '•',
    'One',
    '•',
    'Image',
    'Two',
    'Video',
  ]);
});

test.each(['blockquote', 'bulletList', 'tableRow'])(
  'reads a description only down to a fixed depth (%s)',
  (type) => {
    const nested = (levels: number) => {
      const item = type === 'bulletList' ? '{"content":[' : '';
      const open = `{"type":"${type}","content":[${item}`;
      const close = item ? ']}]}' : ']}';
      const word =
        '{"type":"paragraph","content":[{"type":"text","text":"Deep"}]}';
      const content = open.repeat(levels) + word + close.repeat(levels);
      return `{"type":"doc","content":[${content}]}`;
    };
    expect(readableDescription(nested(20), media)).toContain('Deep');
    const cut = readableDescription(nested(2000), media);
    expect(cut).toContain('…');
    expect(cut).not.toContain('Deep');
  }
);

test.each([
  [null, ''],
  [' plain ', 'plain'],
  ['{broken', '{broken'],
])('reads a description that is no document (%s)', (stored, text) => {
  expect(readableDescription(stored, media)).toBe(text);
});
