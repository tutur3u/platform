// Synthetic fixtures only. No real people or accounts.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { UnsavedDrafts } from '../src/state/unsaved-drafts';
import {
  FakeAuth,
  json,
  renderApp,
  twoWorkspaces,
  workspaceJson,
  WORKSPACES_PATH,
} from './fakes';

const person = { id: 'user-1', email: 'p@example.test' };
const other = { id: 'user-2', email: 'q@example.test' };
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const typed = () => screen.queryByTestId('note-body-input')?.props.value;

/** The app with a new note that says "Mine" and was not saved. */
async function writing() {
  const backend = twoWorkspaces();
  for (const id of ['mine', 'team']) {
    for (const archived of [true, false]) {
      backend.routes[`/api/v1/workspaces/${id}/notes?archived=${archived}`] =
        () => json([]);
    }
  }
  const auth = new FakeAuth(person);
  const app = await renderApp({ auth, backend });
  await screen.findByText('Task t-mine');
  await press('tab-notes');
  await fireEvent.press(await screen.findByTestId('notes-create'));
  await fireEvent.changeText(screen.getByTestId('note-body-input'), 'Mine');
  const signIn = async (
    user: typeof person,
    onTasks: () => Promise<void> = async () => {}
  ) => {
    await act(async () => auth.emit(user));
    await screen.findByText('Task t-mine');
    await onTasks();
    await press('tab-notes');
    await screen.findByTestId(
      user === person ? 'note-body-input' : 'notes-tabs'
    );
  };
  return { ...app, signIn };
}

test('text outlives an ended session, for the same account only', async () => {
  const { session, signIn } = await writing();
  await act(async () => session.expire());
  expect(await screen.findByText(/Your session ended/)).toBeOnTheScreen();
  await signIn(other, async () => {
    expect(screen.queryByTestId('unsaved-note')).toBeNull();
  });
  expect(typed()).toBeUndefined();
  // Signing out as somebody else does not touch it.
  await act(async () => session.signOut());
  await signIn(person, async () => {
    expect(
      screen.getByText('Notes has unsaved text in Personal.')
    ).toBeOnTheScreen();
  });
  expect(typed()).toBe('Mine');
  expect(screen.getByText(/not been confirmed as saved/)).toBeOnTheScreen();
});

test('a save that finds the session ended keeps the text', async () => {
  const { backend, signIn } = await writing();
  backend.routes['/api/v1/workspaces/mine/notes'] = () => json({}, 401);
  await press('note-save');
  expect(await screen.findByText(/Your session ended/)).toBeOnTheScreen();
  await signIn(person);
  expect(typed()).toBe('Mine');
});

test('discarding the text ends it', async () => {
  const { session, signIn } = await writing();
  await act(async () => session.expire());
  await signIn(person);
  await fireEvent.press(screen.getByLabelText('Back'));
  await fireEvent.press(screen.getByText('Discard'));
  await press('tab-tasks');
  expect(screen.queryByTestId('unsaved-note')).toBeNull();
  await press('tab-notes');
  expect(session.drafts.place('user-1', 'mine', 'notes').read()).toBeNull();
  expect(await screen.findByTestId('notes-tabs')).toBeOnTheScreen();
});

test('text waits for its workspace to come back', async () => {
  const { backend, session } = await writing();
  const both = backend.routes[WORKSPACES_PATH];
  const reload = () =>
    act(async () => session.getSnapshot().controller?.refresh());
  backend.routes[WORKSPACES_PATH] = () => json([workspaceJson('team')]);
  await reload();
  expect(await screen.findByTestId('notes-tabs')).toBeOnTheScreen();
  expect(typed()).toBeUndefined();
  if (both) backend.routes[WORKSPACES_PATH] = both;
  await reload();
  await press('switchWorkspace');
  await press('workspace-row-mine');
  expect(await screen.findByTestId('note-body-input')).toBeOnTheScreen();
  expect(typed()).toBe('Mine');
});

test('signing out names the text before it is lost', async () => {
  const { session, signIn } = await writing();
  await act(async () => session.expire());
  await signIn(person, async () => {
    await press('openAccount');
    await press('signOutItem');
    expect(
      await screen.findByText(/note text that is not saved/)
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Cancel'));
    await fireEvent.press(screen.getByLabelText('Back'));
  });
  expect(typed()).toBe('Mine');
});

test('signing out forgets the text', async () => {
  const { session } = await writing();
  const place = session.drafts.place('user-1', 'mine', 'notes');
  expect(place.read()).not.toBeNull();
  await act(async () => session.signOut());
  expect(place.read()).toBeNull();
});

test('each account, workspace and feature has its own place', () => {
  const drafts = new UnsavedDrafts();
  drafts.place<string>('a', 'w', 'notes').keep('one');
  expect(drafts.place('a', 'w', 'notes').read()).toBe('one');
  expect(drafts.place('b', 'w', 'notes').read()).toBeNull();
  expect(drafts.place('a', 'x', 'notes').read()).toBeNull();
  expect(drafts.place('a', 'w', 'tasks').read()).toBeNull();
  expect(drafts.workspacesOf('a', 'notes')).toEqual(['w']);
  expect(drafts.workspacesOf('a', 'tasks')).toEqual([]);
  expect(drafts.workspacesOf('b', 'notes')).toEqual([]);
});
