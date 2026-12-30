// What the app says about a task that My Tasks does not show after saving.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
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
const save = () => press('task-form-save');
/** The page with the typed text stays until the person chooses this. */
async function signInAgain() {
  await fireEvent.press(await screen.findByText('Sign in again'));
  await press('session-refused-sign-in');
}
const maybe = /may already be on its board/;
const later = /due in the next 7 days/;

async function open(
  server = new TasksServer(),
  options: Parameters<typeof renderApp>[0] = {}
) {
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const app = await renderApp({ auth, backend: server, ...options });
  await listShown();
  return { ...app, auth, server };
}

const formOf = ({ session }: Awaited<ReturnType<typeof open>>) =>
  session.getSnapshot().controller!.getSnapshot().form!;

/** Fills in a new task that is due in `days` days. */
async function startNew(
  app: Awaited<ReturnType<typeof open>>,
  days: number | null = null
) {
  await press('my-tasks-create');
  await screen.findByTestId('task-form-board');
  const form = formOf(app);
  await act(async () => form.chooseBoard('b-2'));
  await fireEvent.changeText(screen.getByTestId('task-form-title'), 'Write');
  if (days !== null) await dueIn(app, days);
}

async function dueIn(app: Awaited<ReturnType<typeof open>>, days: number) {
  const form = formOf(app);
  const day = new Date();
  day.setDate(day.getDate() + days);
  const dueDay = {
    year: day.getFullYear(),
    month: day.getMonth() + 1,
    day: day.getDate(),
  };
  await act(async () => form.change({ ...form.getSnapshot().draft, dueDay }));
}

async function discard() {
  await fireEvent.press(screen.getByLabelText('Back'));
  await fireEvent.press(screen.getByText('Discard'));
  await listShown();
}

describe('due later than the list reaches', () => {
  test.each([
    [7, false],
    [9, true],
  ])('a new task due in %i days: %s', async (days, said) => {
    const app = await open();
    await startNew(app, days);
    await save();
    await listShown();
    await waitFor(() =>
      expect(Boolean(screen.queryByText('Write'))).toBe(!said)
    );
    expect(Boolean(screen.queryByText(later))).toBe(said);
    expect(app.server.tasks.size).toBe(1);
  });

  test('also after changing a task', async () => {
    const server = new TasksServer();
    server.add('t-1');
    const app = await open(server);
    await press('my-task-card-t-1');
    await fireEvent.press(await screen.findByTestId('task-detail-edit'));
    await screen.findByTestId('task-form-title');
    await dueIn(app, 30);
    await save();
    await listShown();
    expect(await screen.findByText(later)).toBeOnTheScreen();
    expect(screen.queryByText('Task t-1')).toBeNull();
  });

  test('is said once the list could be read', async () => {
    const app = await open();
    await startNew(app, 30);
    app.server.rule = (request, next) =>
      request.path.startsWith('/api/v1/users/me/tasks?')
        ? json({}, 503)
        : next();
    await save();
    await screen.findByText(/not available right now/);
    expect(screen.queryByText(later)).toBeNull();
    app.server.rule = null;
    await fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText(later)).toBeOnTheScreen();
  });

  describe('a change the server did not confirm', () => {
    const maybeLater = /may now be due later than this list shows/;

    async function changed() {
      const server = new TasksServer();
      server.add('t-1');
      const app = await open(server);
      await press('my-task-card-t-1');
      await fireEvent.press(await screen.findByTestId('task-detail-edit'));
      await screen.findByTestId('task-form-title');
      await dueIn(app, 30);
      server.rule = loseAnswer('PUT');
      await save();
      await screen.findByText(/did not confirm/);
      return app;
    }

    test('may be the reason', async () => {
      await changed();
      await discard();
      expect(await screen.findByText(maybeLater)).toBeOnTheScreen();
      expect(screen.queryByText(later)).toBeNull();
    });

    test('is not mentioned while the task is in the list', async () => {
      const { server } = await changed();
      server.tasks.get('t-1')!.end_date = null;
      await discard();
      expect(await screen.findByText('Task t-1')).toBeOnTheScreen();
      expect(screen.queryByText(maybeLater)).toBeNull();
    });

    test('is mentioned once the list could be read', async () => {
      const { server } = await changed();
      server.rule = (request, next) =>
        request.path.startsWith('/api/v1/users/me/tasks?')
          ? json({}, 503)
          : next();
      await discard();
      await screen.findByText(/not available right now/);
      expect(screen.queryByText(maybeLater)).toBeNull();
      server.rule = null;
      await fireEvent.press(screen.getByText('Retry'));
      expect(await screen.findByText(maybeLater)).toBeOnTheScreen();
    });

    test('is undone when the old day is chosen again', async () => {
      const app = await changed();
      app.server.rule = null;
      const form = formOf(app);
      await act(async () =>
        form.change({ ...form.getSnapshot().draft, dueDay: null })
      );
      await save();
      await listShown();
      expect(await screen.findByText('Task t-1')).toBeOnTheScreen();
      expect(app.server.tasks.get('t-1')?.end_date).toBeNull();
      expect(screen.queryByText(later)).toBeNull();
      expect(screen.queryByText(maybeLater)).toBeNull();
    });
  });

  test('an unconfirmed task is not called saved', async () => {
    const app = await open();
    await startNew(app, 30);
    app.server.rule = loseAnswer('POST');
    await save();
    await screen.findByText(/did not confirm/);
    await discard();
    expect(await screen.findByText(maybe)).toBeOnTheScreen();
    expect(screen.queryByText(later)).toBeNull();
  });
});

describe('the notice', () => {
  async function noticed() {
    const { calls } = jest.mocked(AppState.addEventListener).mock;
    const earlier = calls.length;
    const app = await open();
    await startNew(app, 30);
    app.server.rule = loseAnswer('POST');
    await save();
    await screen.findByText(/did not confirm/);
    await discard();
    await screen.findByText(maybe);
    app.server.rule = null;
    const listeners = calls.slice(earlier).map(([, listener]) => listener);
    return {
      ...app,
      comeBack: () =>
        listeners.forEach((listener) => {
          listener('background');
          listener('active');
        }),
    };
  }

  test('stays when the app reads the list by itself', async () => {
    const { server, comeBack } = await noticed();
    const reads = server.requests.length;
    await act(async () => comeBack());
    await waitFor(() =>
      expect(server.requests.length).toBeGreaterThan(reads + 1)
    );
    await act(async () => {});
    expect(screen.getByText(maybe)).toBeOnTheScreen();
  });

  test('goes when it is dismissed', async () => {
    await noticed();
    await fireEvent.press(screen.getByText('Close'));
    expect(screen.queryByText(maybe)).toBeNull();
  });

  test('goes when the person starts another task', async () => {
    await noticed();
    await press('my-tasks-create');
    await screen.findByTestId('task-form-title');
    await fireEvent.press(screen.getByLabelText('Back'));
    await listShown();
    expect(screen.queryByText(maybe)).toBeNull();
  });
});

test('a notice is not lost when a form opens before the list is read', async () => {
  const app = await open();
  await startNew(app, 30);
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.server.rule = async (request, next) => {
    if (request.path.startsWith('/api/v1/users/me/tasks?')) await wait;
    return loseAnswer('POST')(request, next);
  };
  await save();
  await screen.findByText(/did not confirm/);
  await discard();
  await press('my-tasks-create');
  await screen.findByTestId('task-form-title');
  await fireEvent.press(screen.getByLabelText('Back'));
  await act(async () => release());
  expect(await screen.findByText(maybe)).toBeOnTheScreen();
});

describe('the app closes the form while a new task is on its way', () => {
  async function sending() {
    const app = await open();
    await startNew(app);
    const held = hold('POST');
    app.server.rule = held.rule;
    await save();
    await waitFor(() => expect(app.server.writes).toHaveLength(1));
    return { ...app, held };
  }

  test('the workspace is gone', async () => {
    const { session, server, held } = await sending();
    server.routes['/api/v1/workspaces'] = () =>
      json([{ id: 'team', name: 'Team', personal: false }]);
    await act(async () => session.getSnapshot().controller!.refresh());
    await listShown();
    expect(screen.getByText(maybe)).toBeOnTheScreen();
    await act(async () => held.release());
    expect(server.writes).toHaveLength(1);
  });

  test('the session ended', async () => {
    const { auth, held } = await sending();
    await act(async () => auth.emit(null));
    await signInAgain();
    expect(
      screen.getByText(/ended before the server confirmed your new task/)
    ).toBeOnTheScreen();
    await act(async () => held.release());
  });

  test('a task that was created is not called unconfirmed', async () => {
    const app = await open();
    await press('switchWorkspace');
    await press('workspace-row-team');
    await listShown();
    await press('my-tasks-create');
    await screen.findByText('Sprint');
    await fireEvent.changeText(screen.getByTestId('task-form-title'), 'Write');
    app.server.rule = refuse('PUT', 403);
    await save();
    await screen.findByText(/could not be assigned/);
    await act(async () => app.auth.emit(null));
    await signInAgain();
    expect(screen.getByText(/session ended\. /i)).toBeOnTheScreen();
    expect(screen.queryByText(/new task/)).toBeNull();
  });

  test('another account is told nothing', async () => {
    const { auth, held } = await sending();
    await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
    expect(screen.queryByText(maybe)).toBeNull();
    await act(async () => held.release());
  });

  test('nothing is said while the server certainly has no task', async () => {
    const challenge = new FakeChallenge();
    challenge.hold = true;
    const app = await open(undefined, { challenge });
    await startNew(app);
    app.server.rule = challengeWrites;
    await save();
    await waitFor(() => expect(app.server.writes).toHaveLength(1));
    await act(async () => app.auth.emit(null));
    await signInAgain();
    expect(screen.getByText(/session ended\. /i)).toBeOnTheScreen();
    expect(screen.queryByText(/new task/)).toBeNull();
  });
});

test('an ID that is in use cannot be confirmed, and is said so', async () => {
  const app = await open();
  await startNew(app);
  app.server.rule = refuse('POST', 409, { code: 'TASK_ID_UNAVAILABLE' });
  await save();
  expect(
    await screen.findByText(/cannot confirm this task.*Check there/)
  ).toBeOnTheScreen();
  expect(screen.queryByText(/^Not saved/)).toBeNull();
  await discard();
  expect(await screen.findByText(maybe)).toBeOnTheScreen();
});
