// Creating and changing tasks in the whole app, over an in-memory server.
// Synthetic fixtures only. No real people, accounts or tasks.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { TurnstileChallenge } from '../src/auth/security-check';
import { storedDescription } from '../src/state/task-draft';
import { FakeAuth, FakeChallenge, json, renderApp } from './fakes';
import {
  challengeWrites,
  hold,
  loseAnswer,
  ME,
  refuse,
  TasksServer,
} from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, value: string) =>
  fireEvent.changeText(screen.getByTestId(id), value);
const choose = (name: string) =>
  fireEvent.press(screen.getByRole('radio', { name }));
const value = (id: string) => screen.getByTestId(id).props.value as string;
const signedIn = () => new FakeAuth({ id: ME, email: 'p@example.test' });
const save = () => press('task-form-save');
/** Back from the task to the list, if a task is open. */
async function listShown() {
  await waitFor(() =>
    expect(screen.queryByTestId('task-form-save')).toBeNull()
  );
  if (screen.queryByTestId('task-detail')) {
    await fireEvent.press(screen.getByLabelText('Back'));
  }
  return screen.findByTestId('my-tasks-create');
}

async function open(
  server = new TasksServer(),
  options: Parameters<typeof renderApp>[0] = {}
) {
  const auth = signedIn();
  const app = await renderApp({ auth, backend: server, ...options });
  await listShown();
  return { ...app, auth, server };
}

/** Opens the form for a new task on the board with a single open list. */
async function startNew(title = 'Write') {
  await press('my-tasks-create');
  await screen.findByTestId('task-form-title');
  await press('task-form-board');
  await choose('Home');
  await screen.findByText('Inbox');
  await type('task-form-title', title);
}

async function startEdit(id = 't-1') {
  await fireEvent.press(await screen.findByTestId(`my-task-card-${id}`));
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
}

const inTeam = async () => {
  await press('switchWorkspace');
  await press('workspace-row-team');
  await listShown();
};

describe('creating', () => {
  test('a task is saved once and then shown', async () => {
    const { server } = await open();
    await startNew(' Write report ');
    await type('task-form-description', 'First line');
    await save();
    expect(await screen.findByText('Write report')).toBeOnTheScreen();
    expect(server.writes).toEqual([
      {
        method: 'POST',
        path: '/api/v1/workspaces/mine/tasks',
        body: {
          id: 'new-1',
          listId: 'l-single',
          name: 'Write report',
          description: storedDescription('First line'),
          priority: null,
          end_date: null,
        },
      },
    ]);
  });

  test('a list is chosen for the person only when it is the only one', async () => {
    const { server } = await open();
    await press('my-tasks-create');
    await screen.findByTestId('task-form-title');
    await type('task-form-title', 'Write');
    await press('task-form-board');
    await choose('Launch');
    await save();
    expect(await screen.findByText('Select a list.')).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    await press('task-form-list');
    // Done lists are not for new work.
    expect(screen.queryByRole('radio', { name: 'Finished' })).toBeNull();
    await choose('Doing');
    await save();
    await listShown();
    expect(server.tasks.get('new-1')?.list_id).toBe('l-doing');
  });

  test('the due day is the end of the day chosen in the calendar', async () => {
    const { server } = await open();
    await startNew();
    await press('task-form-end-date');
    await press('calendar-month-strip-next');
    const today = new Date();
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 15);
    const key = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-15`;
    await press(`month-strip-day-${key}`);
    expect(screen.queryByTestId('due-date-sheet')).toBeNull();
    await save();
    await listShown();
    next.setHours(23, 59, 59, 999);
    expect(server.tasks.get('new-1')?.end_date).toBe(next.toISOString());
  });

  test('two quick taps send one task', async () => {
    const server = new TasksServer();
    const held = hold('POST');
    server.rule = held.rule;
    const { session } = await open(server);
    await startNew();
    const { form } = session.getSnapshot().controller!.getSnapshot();
    await act(async () => {
      void form!.save();
      void form!.save();
    });
    await save();
    // Nothing looks saved before the server said so.
    expect(screen.getByTestId('task-form-title')).toBeOnTheScreen();
    await act(async () => held.release());
    await listShown();
    expect(server.writes).toHaveLength(1);
    expect(server.tasks.size).toBe(1);
  });

  test('a lost answer keeps the text, and saving again makes no second task', async () => {
    const { server } = await open();
    await startNew();
    server.rule = loseAnswer('POST');
    await save();
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    expect(value('task-form-title')).toBe('Write');
    expect(server.tasks.size).toBe(1);

    server.rule = null;
    await type('task-form-title', 'Write more');
    await save();
    await listShown();
    expect(server.writes.map(({ method, body }) => [method, body.id])).toEqual([
      ['POST', 'new-1'],
      ['POST', 'new-1'],
      ['PUT', undefined],
    ]);
    expect(server.tasks.size).toBe(1);
    // The server ignores the text of a repeat, so it is saved as a change.
    expect(server.writes[2]?.body).toEqual({ name: 'Write more' });
    expect(screen.getByText('Write more')).toBeOnTheScreen();
  });

  test('a task that never arrived is created by the next try', async () => {
    const { server } = await open();
    await startNew();
    server.rule = (request, next) => {
      if (request.method === 'POST') throw new TypeError('Network failed');
      return next();
    };
    await save();
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    expect(server.tasks.size).toBe(0);
    server.rule = null;
    await save();
    await listShown();
    expect(server.tasks.size).toBe(1);
  });

  test('a new task of a team is assigned to the person', async () => {
    const { server } = await open();
    await inTeam();
    await press('my-tasks-create');
    // The only board and its only list are chosen.
    await screen.findByText('Sprint');
    await type('task-form-title', 'Together');
    await save();
    expect(await screen.findByText('Together')).toBeOnTheScreen();
    expect(
      server.writes.map(({ method, path, body }) => [
        method,
        path,
        body.assignee_ids,
      ])
    ).toEqual([
      ['POST', '/api/v1/workspaces/team/tasks', undefined],
      ['PUT', '/api/v1/workspaces/team/tasks/new-1', [ME]],
    ]);
  });

  test('a task that could not be assigned is reported', async () => {
    const { server } = await open();
    await inTeam();
    await press('my-tasks-create');
    await screen.findByText('Sprint');
    await type('task-form-title', 'Together');
    server.rule = refuse('PUT', 403);
    await save();
    expect(await screen.findByText(/could not be assigned/)).toBeOnTheScreen();
    expect(server.tasks.size).toBe(1);
  });

  test('boards the person may not see are a plain refusal', async () => {
    const { server } = await open();
    server.rule = (request, next) =>
      request.path.includes('/task-boards') ? json({}, 403) : next();
    await press('my-tasks-create');
    expect(await screen.findByText(/do not have permission/)).toBeOnTheScreen();
    expect(screen.queryByTestId('task-form-save')).toBeNull();
  });
});

describe('a failed save', () => {
  test.each([
    ['a refusal', refuse('POST', 403), /do not have permission/],
    ['too many requests', refuse('POST', 429), /Too many requests/],
    ['a deleted list', refuse('POST', 404), /no longer exists/],
    ['a full list', refuse('POST', 409), /no room/],
    ['an ended session', refuse('POST', 401), /session ended\. Sign in/],
  ] as const)('after %s keeps the text', async (_name, rule, text) => {
    const { server, session } = await open();
    await startNew();
    await type('task-form-description', 'Long text');
    server.rule = rule;
    await save();
    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.getByText(/^Not saved\./)).toBeOnTheScreen();
    expect(value('task-form-title')).toBe('Write');
    expect(value('task-form-description')).toBe('Long text');
    expect(session.getSnapshot().user?.id).toBe(ME);
    server.rule = null;
    await save();
    await listShown();
    expect(server.tasks.size).toBe(1);
  });

  test('offline sends nothing and keeps the text', async () => {
    const { server, auth } = await open();
    await startNew();
    const { OfflineError } = jest.requireActual<
      typeof import('../src/data/request')
    >('../src/data/request');
    auth.accessToken = async () => {
      throw new OfflineError();
    };
    await save();
    expect(await screen.findByText(/You are offline/)).toBeOnTheScreen();
    expect(value('task-form-title')).toBe('Write');
    expect(server.writes).toEqual([]);
  });

  test('the security check appears over the form', async () => {
    const challenge = new TurnstileChallenge(
      { siteKey: 'synthetic', baseUrl: 'https://check.example.test' },
      { backgroundMs: 1, dialogMs: 5_000 }
    );
    const { server } = await open(undefined, { challenge });
    await startNew();
    server.rule = challengeWrites;
    await save();
    expect(await screen.findByText(/to save your change/)).toBeOnTheScreen();
    await fireEvent(screen.getByTestId('turnstile'), 'message', {
      nativeEvent: { data: JSON.stringify({ type: 'token', token: 'solved' }) },
    });
    await listShown();
    expect(server.tasks.size).toBe(1);
  });

  test('a cancelled security check saves nothing', async () => {
    const challenge = new FakeChallenge();
    const { server } = await open(undefined, { challenge });
    await startNew();
    server.rule = challengeWrites;
    challenge.failNext = true;
    await save();
    expect(
      await screen.findByText(/security check was not completed/)
    ).toBeOnTheScreen();
    expect(value('task-form-title')).toBe('Write');
    expect(server.tasks.size).toBe(0);
    await save();
    await listShown();
    expect(server.tasks.size).toBe(1);
  });
});

describe('closing the form after a lost answer', () => {
  const discard = async () => {
    await fireEvent.press(screen.getByLabelText('Back'));
    await fireEvent.press(screen.getByText('Discard'));
    await listShown();
  };

  // Typing again hides the message, but not what may have happened.
  test.each([false, true])('shows the new task (typed: %s)', async (typed) => {
    const { server } = await open();
    await startNew();
    server.rule = loseAnswer('POST');
    await save();
    await screen.findByText(/did not confirm/);
    if (typed) await type('task-form-title', 'Write more');
    await discard();
    expect(await screen.findByText('Write')).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
    expect(screen.queryByText(/may already be/)).toBeNull();
  });

  test('says where a team’s new task may be', async () => {
    const { server } = await open();
    await inTeam();
    await press('my-tasks-create');
    await screen.findByText('Sprint');
    await type('task-form-title', 'Together');
    server.rule = loseAnswer('POST');
    await save();
    await screen.findByText(/did not confirm/);
    await discard();
    expect(
      await screen.findByText(/may already be on its board/)
    ).toBeOnTheScreen();
    expect(server.writes).toHaveLength(1);
    expect(server.tasks.size).toBe(1);
  });
});

describe('changing', () => {
  const withTask = (extra = {}) => {
    const server = new TasksServer();
    server.add('t-1', { name: 'Plan', description: 'Old', ...extra });
    return server;
  };

  test('only what was changed is sent', async () => {
    const { server } = await open(withTask());
    await startEdit();
    expect(value('task-form-description')).toBe('Old');
    await type('task-form-title', 'Plan B');
    await press('task-form-priority');
    await choose('High');
    await save();
    expect(await screen.findByText('Plan B')).toBeOnTheScreen();
    expect(server.writes).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/workspaces/mine/tasks/t-1',
        body: { name: 'Plan B', priority: 'high' },
      },
    ]);
  });

  test('a task of another workspace is changed in its own', async () => {
    const { server } = await open(withTask({ ws: 'team', list_id: 'l-team' }));
    await startEdit();
    await type('task-form-title', 'Plan B');
    await save();
    await listShown();
    expect(server.writes.map(({ path }) => path)).toEqual([
      '/api/v1/workspaces/team/tasks/t-1',
    ]);
  });

  test('a change made elsewhere is shown and not overwritten', async () => {
    const { server } = await open(withTask());
    await startEdit();
    await type('task-form-title', 'Mine');
    Object.assign(server.tasks.get('t-1')!, {
      name: 'Theirs',
      priority: 'low',
    });
    await save();
    expect(await screen.findByText('Title: Theirs')).toBeOnTheScreen();
    expect(server.writes).toEqual([]);
    await fireEvent.press(screen.getByText('Keep editing'));
    expect(value('task-form-title')).toBe('Mine');

    await save();
    await fireEvent.press(await screen.findByTestId('task-conflict-replace'));
    await listShown();
    // The other person's priority stays.
    expect(server.writes.map(({ body }) => body)).toEqual([{ name: 'Mine' }]);
    expect(server.tasks.get('t-1')?.priority).toBe('low');
  });

  test('a third change before replacing is a new conflict', async () => {
    const { server } = await open(withTask());
    await startEdit();
    await type('task-form-title', 'Mine');
    server.tasks.get('t-1')!.name = 'Second';
    await save();
    expect(await screen.findByText('Title: Second')).toBeOnTheScreen();
    server.tasks.get('t-1')!.name = 'Third';
    await press('task-conflict-replace');
    expect(await screen.findByText('Title: Third')).toBeOnTheScreen();
    expect(screen.queryByText('Title: Second')).toBeNull();
    expect(server.writes).toEqual([]);
    expect(server.tasks.get('t-1')?.name).toBe('Third');
    await press('task-conflict-replace');
    await listShown();
    expect(server.writes.map(({ body }) => body)).toEqual([{ name: 'Mine' }]);
  });

  const formatted = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }],
      },
    ],
  });

  test('“Use mine” never replaces a description that has formatting', async () => {
    const { server } = await open(withTask());
    const task = server.tasks.get('t-1')!;
    await startEdit();
    await type('task-form-title', 'Mine');
    await type('task-form-description', 'My text');
    task.description = formatted;
    await save();
    await fireEvent.press(await screen.findByTestId('task-conflict-replace'));
    expect(
      await screen.findByText(/Your description was not saved/)
    ).toBeOnTheScreen();
    expect(server.writes.map(({ body }) => body)).toEqual([{ name: 'Mine' }]);
    expect(value('task-form-description')).toBe('My text');

    // What was saved is no conflict, and the text is still not sent.
    await type('task-form-title', 'Mine again');
    await save();
    await screen.findByText(/Your description was not saved/);
    expect(screen.queryByTestId('task-conflict')).toBeNull();
    expect(server.writes.map(({ body }) => body)).toEqual([
      { name: 'Mine' },
      { name: 'Mine again' },
    ]);
    expect(task.description).toBe(formatted);
  });

  describe('after everything but the description was saved', () => {
    async function partlySaved() {
      const app = await open(withTask());
      const task = app.server.tasks.get('t-1')!;
      await startEdit();
      await type('task-form-title', 'Mine');
      await type('task-form-description', 'My text');
      task.description = formatted;
      await save();
      await fireEvent.press(await screen.findByTestId('task-conflict-replace'));
      await screen.findByText(/Your description was not saved/);
      return { ...app, task };
    }
    const only = /Only your description will be lost/;
    const all = /Your changes to this task have not been saved/;

    test('closing says that only the description is lost', async () => {
      await partlySaved();
      await fireEvent.press(screen.getByLabelText('Back'));
      expect(screen.getByText(only)).toBeOnTheScreen();
      expect(screen.queryByText(all)).toBeNull();
    });

    test('closing after another change says that changes are lost', async () => {
      await partlySaved();
      await type('task-form-title', 'Mine again');
      await fireEvent.press(screen.getByLabelText('Back'));
      expect(screen.getByText(all)).toBeOnTheScreen();
      expect(screen.queryByText(only)).toBeNull();
    });

    test('a change made elsewhere is taken over, not undone', async () => {
      const { server, task } = await partlySaved();
      task.name = 'Theirs';
      await save();
      await waitFor(() => expect(value('task-form-title')).toBe('Theirs'));
      await fireEvent.press(screen.getByLabelText('Back'));
      expect(screen.getByText(only)).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Keep editing'));
      const read = server.requests.length;
      await save();
      await waitFor(() => expect(server.requests.length).toBeGreaterThan(read));
      await screen.findByText(/Your description was not saved/);
      expect(task.name).toBe('Theirs');
      expect(server.writes).toHaveLength(1);
    });
  });

  test('a lost answer is not a conflict with oneself', async () => {
    const { server } = await open(withTask());
    await startEdit();
    await type('task-form-title', 'Mine');
    server.rule = loseAnswer('PUT');
    await save();
    expect(await screen.findByText(/did not confirm/)).toBeOnTheScreen();
    server.rule = null;
    await save();
    await listShown();
    expect(server.writes).toHaveLength(1);
    expect(screen.getByText('Mine')).toBeOnTheScreen();
  });

  test('a formatted description is left as it is', async () => {
    const description = JSON.stringify({
      type: 'doc',
      content: [{ type: 'heading', content: [{ type: 'text', text: 'x' }] }],
    });
    const { server } = await open(withTask({ description }));
    await startEdit();
    expect(screen.queryByTestId('task-form-description')).toBeNull();
    expect(screen.getByText(/has formatting/)).toBeOnTheScreen();
    await type('task-form-title', 'Plan B');
    await save();
    await listShown();
    expect(server.tasks.get('t-1')).toMatchObject({
      name: 'Plan B',
      description,
    });
  });

  test('a task that is gone or done says so', async () => {
    const { server } = await open(withTask());
    server.tasks.get('t-1')!.deleted_at = '2026-12-01T00:00:00Z';
    await fireEvent.press(screen.getByTestId('my-task-card-t-1'));
    expect(await screen.findByText(/no longer exists/)).toBeOnTheScreen();
    await cleanup();

    const next = withTask();
    await open(next);
    await fireEvent.press(screen.getByTestId('my-task-card-t-1'));
    const edit = await screen.findByTestId('task-detail-edit');
    next.tasks.get('t-1')!.list_id = 'l-done';
    await fireEvent.press(edit);
    expect(await screen.findByText(/Mark it as not done/)).toBeOnTheScreen();
  });

  test('leaving with unsaved text asks first', async () => {
    type Handler = Parameters<typeof BackHandler.addEventListener>[1];
    const back: Handler[] = [];
    const spy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        back.push(handler);
        return { remove: () => back.splice(back.indexOf(handler), 1) };
      });
    try {
      const { server } = await open(withTask());
      await startEdit();
      await type('task-form-title', 'Mine');
      await act(async () => void back.at(-1)?.({} as Parameters<Handler>[0]));
      expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Discard'));
      await listShown();
      expect(server.writes).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('when the account or workspace changes during a save', () => {
  /** Saving waits for the security check when `change` happens. */
  async function interrupted(
    change: (app: Awaited<ReturnType<typeof open>>) => Promise<unknown>
  ) {
    const server = new TasksServer();
    server.rule = challengeWrites;
    const challenge = new FakeChallenge();
    challenge.hold = true;
    const app = await open(server, { challenge });
    await startNew();
    await save();
    await waitFor(() => expect(server.writes).toHaveLength(1));
    await act(async () => void (await change(app)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(server.writes).toHaveLength(1);
    expect(server.tasks.size).toBe(0);
    return app;
  }

  test('signing out stops it', async () => {
    await interrupted(({ session }) => session.signOut());
    expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
  });

  test('another account stops it and sees no text of it', async () => {
    await interrupted(async ({ auth }) =>
      auth.emit({ id: 'user-2', email: 'q@example.test' })
    );
    expect(screen.queryByTestId('task-form-title')).toBeNull();
  });

  test('another workspace stops it', async () => {
    const { session } = await interrupted(async (app) => {
      const { controller } = app.session.getSnapshot();
      const team = controller!
        .getSnapshot()
        .workspaces.find(({ id }) => id === 'team');
      await controller!.select(team!);
    });
    const state = session.getSnapshot().controller!.getSnapshot();
    expect(state.form).toBeNull();
    expect(state.selected?.id).toBe('team');
  });

  test('a late answer for the earlier account changes nothing', async () => {
    const server = new TasksServer();
    const held = hold('POST');
    server.rule = held.rule;
    const { session, auth } = await open(server);
    await startNew();
    await save();
    await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
    const { controller } = session.getSnapshot();
    await act(async () => held.release());
    expect(session.getSnapshot().controller).toBe(controller);
    expect(controller?.getSnapshot().problem).toBeNull();
    // One request, sent for the first account; no second step followed it.
    expect(server.writes).toHaveLength(1);
  });
});

test('the form is in Vietnamese on a Vietnamese phone', async () => {
  const { server } = await open(undefined, { locale: 'vi' });
  await startNew();
  server.rule = refuse('POST', 403);
  await save();
  expect(await screen.findByText(/^Chưa lưu\./)).toBeOnTheScreen();
  expect(screen.getByText('Bảng')).toBeOnTheScreen();
});
