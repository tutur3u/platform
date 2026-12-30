// An ended session while a page has unsaved text, in the whole app.
// Synthetic fixtures only. No real people, accounts or tasks.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { goBack } from '../src/connected/shell/backSteps';
import { AccountServer } from './account-settings-server';
import { FakeAuth, json, renderApp } from './fakes';
import { ME, refuse, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(id), text);
const value = (id: string) => screen.getByTestId(id).props.value as string;
const notice = () => screen.findByTestId('session-refused');
const refusal = () => json({}, 401);

async function start(backend: AccountServer | TasksServer) {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  const { session } = await renderApp({ auth, backend });
  return {
    auth,
    session,
    comeBack: () =>
      act(async () =>
        calls.slice(earlier).forEach(([, listener]) => {
          listener('background');
          listener('active');
        })
      ),
  };
}

async function openProfile() {
  const server = new AccountServer();
  const app = await start(server);
  await screen.findByText('Task t-mine');
  await press('openAccount');
  await screen.findByText('Robin');
  await press('openProfile');
  return { ...app, server };
}

/** The profile with a typed name, after a refused reload. */
async function refusedProfile() {
  const app = await openProfile();
  await type('profile-displayName', 'Rob');
  app.server.rule = refusal;
  await app.comeBack();
  await notice();
  return app;
}

test('typed text stays, and nothing loads by itself any more', async () => {
  const spoken = jest.mocked(AccessibilityInfo.announceForAccessibility);
  spoken.mockClear();
  const { auth, server, comeBack } = await refusedProfile();
  expect(value('profile-displayName')).toBe('Rob');
  expect(auth.signOuts).toBe(0);
  const { length } = server.requests;
  await comeBack();
  await comeBack();
  expect(server.requests).toHaveLength(length);
  expect(spoken).toHaveBeenCalledTimes(1);
});

test('the person is told that the text will be lost, and decides', async () => {
  const { auth } = await refusedProfile();
  await fireEvent.press(screen.getByText('Sign in again'));
  expect(screen.getByText(/will be lost/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Keep editing'));
  expect(value('profile-displayName')).toBe('Rob');
  expect(auth.signOuts).toBe(0);

  await fireEvent.press(screen.getByText('Sign in again'));
  await press('session-refused-sign-in');
  expect(await screen.findByTestId('loginScreen')).toBeOnTheScreen();
  expect(screen.getByTestId('signInNotice')).toBeOnTheScreen();
  expect(auth.signOuts).toBe(1);
});

test('without typed text the sign-in opens', async () => {
  const { server, comeBack } = await openProfile();
  server.rule = refusal;
  await comeBack();
  expect(await screen.findByTestId('loginScreen')).toBeOnTheScreen();
});

test.each([true, false])(
  'once the text is gone it asks the server again (refused: %s)',
  async (refused) => {
    const { server } = await refusedProfile();
    if (!refused) server.rule = null;
    const { length } = server.requests;
    await type('profile-displayName', 'Robin');
    if (refused) {
      expect(await screen.findByTestId('loginScreen')).toBeOnTheScreen();
      expect(server.requests).toHaveLength(length + 1);
    } else {
      await waitFor(() =>
        expect(screen.queryByTestId('session-refused')).toBeNull()
      );
      expect(value('profile-displayName')).toBe('Robin');
    }
  }
);

test('a refused save keeps the typed name', async () => {
  const { auth, server } = await openProfile();
  await type('profile-displayName', 'Rob');
  server.rule = refusal;
  await press('profile-save');
  expect(await notice()).toBeOnTheScreen();
  expect(value('profile-displayName')).toBe('Rob');
  expect(server.changes).toHaveLength(1);
  expect(auth.signOuts).toBe(0);
});

test('a session the phone could not renew keeps the text as well', async () => {
  const { auth, server, comeBack } = await openProfile();
  await type('profile-displayName', 'Rob');
  await act(async () => auth.emit(null));
  expect(await notice()).toBeOnTheScreen();
  expect(value('profile-displayName')).toBe('Rob');
  const { length } = server.requests;
  await comeBack();
  expect(server.requests).toHaveLength(length);
});

test('a session that could be renewed after all is used again', async () => {
  const { auth, server, comeBack } = await refusedProfile();
  server.rule = null;
  await act(async () => auth.emit(auth.currentUser));
  expect(screen.queryByTestId('session-refused')).toBeNull();
  expect(value('profile-displayName')).toBe('Rob');
  expect(auth.signOuts).toBe(0);
  const { length } = server.requests;
  await comeBack();
  expect(server.requests.length).toBeGreaterThan(length);
});

test('signing out does not wait for typed text', async () => {
  const { session } = await refusedProfile();
  await act(async () => session.signOut());
  expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
  expect(session.getSnapshot()).toMatchObject({ user: null, refused: false });
});

test('another account does not wait for typed text', async () => {
  const { auth, server, session } = await refusedProfile();
  server.rule = null;
  await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  expect(screen.queryByTestId('profilePage')).toBeNull();
  expect(screen.queryByTestId('session-refused')).toBeNull();
  expect(session.getSnapshot()).toMatchObject({
    user: { id: 'user-2' },
    refused: false,
  });
});

describe('in tasks', () => {
  async function openTask() {
    const server = new TasksServer();
    server.add('t-1');
    server.comments.push({ id: 'c-1', task: 't-1', body: 'First', by: ME });
    const app = await start(server);
    await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
    await screen.findByTestId('task-comment-input');
    return { ...app, server };
  }

  test('the form of a new task stays', async () => {
    const server = new TasksServer();
    const { comeBack } = await start(server);
    await fireEvent.press(await screen.findByTestId('my-tasks-create'));
    await screen.findByTestId('task-form-title');
    await type('task-form-title', 'Write');
    server.rule = refusal;
    await comeBack();
    await notice();
    expect(value('task-form-title')).toBe('Write');
  });

  test('a refused save of the form asks to sign in at once', async () => {
    const server = new TasksServer();
    server.add('t-1');
    const { auth } = await start(server);
    await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
    await fireEvent.press(await screen.findByTestId('task-detail-edit'));
    await screen.findByTestId('task-form-title');
    await type('task-form-title', 'Write');
    server.rule = refuse('PUT', 401);
    await press('task-form-save');
    await notice();
    expect(value('task-form-title')).toBe('Write');
    expect(auth.signOuts).toBe(0);
  });

  test('a form that cannot load its boards leads to the sign-in', async () => {
    const server = new TasksServer();
    await start(server);
    await screen.findByTestId('my-tasks-create');
    server.rule = ({ path }, next) =>
      path.includes('/task-boards?') ? refusal() : next();
    await press('my-tasks-create');
    expect(await screen.findByTestId('loginScreen')).toBeOnTheScreen();
  });

  test('a board that cannot load its lists keeps the typed title', async () => {
    const server = new TasksServer();
    const { auth } = await start(server);
    await fireEvent.press(await screen.findByTestId('my-tasks-create'));
    await screen.findByTestId('task-form-title');
    await type('task-form-title', 'Write');
    server.rule = ({ path }, next) =>
      path.endsWith('/lists') ? refusal() : next();
    await press('task-form-board');
    await fireEvent.press(screen.getByRole('radio', { name: 'Home' }));
    await notice();
    expect(value('task-form-title')).toBe('Write');
    expect(auth.signOuts).toBe(0);
  });

  test('a new comment stays, also below the form of its task', async () => {
    const { server, comeBack } = await openTask();
    await type('task-comment-input', 'Almost done');
    await press('task-detail-edit');
    await screen.findByTestId('task-form-title');
    server.rule = refusal;
    await comeBack();
    await notice();
    await act(async () => void goBack());
    await screen.findByTestId('task-comment-input');
    expect(value('task-comment-input')).toBe('Almost done');
  });

  test('the changed text of a comment stays', async () => {
    const { server, comeBack } = await openTask();
    await press('task-comment-edit-c-1');
    await type('task-comment-edit-input-c-1', 'Second');
    server.rule = refusal;
    await comeBack();
    await notice();
    expect(value('task-comment-edit-input-c-1')).toBe('Second');
  });
});
