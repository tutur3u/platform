import type { SmallFile } from '../src/data/small-file';
import { AppSession } from '../src/state/app-session';
import { LastWorkspace } from '../src/state/last-workspace';
import { apiFor, FakeAuth, tasksFor, twoWorkspaces } from './fakes';

class FakeFile implements SmallFile {
  text: string | null = null;
  broken = false;
  read() {
    if (this.broken) throw new Error('synthetic');
    return this.text;
  }
  write(text: string) {
    if (this.broken) throw new Error('synthetic');
    this.text = text;
  }
}

/** The app, started on a phone that has `file`. */
async function start(file: FakeFile, backend = twoWorkspaces()) {
  const session = new AppSession(
    new FakeAuth({ id: 'user-1', email: 'me@example.test' }),
    apiFor(backend),
    tasksFor(backend),
    [],
    new LastWorkspace(file)
  );
  await session.start();
  const { controller } = session.getSnapshot();
  if (!controller) throw new Error('signed out');
  await controller.refresh();
  return { session, controller };
}

const shared = ({ controller }: Awaited<ReturnType<typeof start>>) => {
  const found = controller
    .getSnapshot()
    .workspaces.find(({ personal }) => !personal);
  if (!found) throw new Error('missing');
  return found;
};
const openIn = ({ controller }: Awaited<ReturnType<typeof start>>) =>
  controller.getSnapshot().selected;

test('the app opens again with the workspace that was chosen', async () => {
  const file = new FakeFile();
  const first = await start(file);
  expect(openIn(first)?.personal).toBe(true);
  expect(file.text).toBeNull();
  await first.controller.select(shared(first));
  expect(openIn(await start(file))?.id).toBe(shared(first).id);
});

test('a workspace the server does not list is not opened', async () => {
  const file = new FakeFile();
  new LastWorkspace(file).keep('user-1', 'left-since');
  expect(openIn(await start(file))?.personal).toBe(true);
});

test('another account does not get it, and removes it', async () => {
  const file = new FakeFile();
  const last = new LastWorkspace(file);
  last.keep('someone-else', 'theirs');
  expect(last.read('user-1')).toBeNull();
  expect(openIn(await start(file))?.personal).toBe(true);
  expect(file.text).not.toContain('theirs');
});

test('signing out removes it', async () => {
  const file = new FakeFile();
  const app = await start(file);
  await app.controller.select(shared(app));
  expect(file.text).toContain(shared(app).id);
  await app.session.signOut();
  expect(file.text).toBe('');
});

test.each(['', 'null', '[]', '{"userId":1}', '{broken'])(
  'a file with %j opens the personal workspace',
  async (text) => {
    const file = new FakeFile();
    file.text = text;
    expect(openIn(await start(file))?.personal).toBe(true);
  }
);

test('a phone that cannot keep it still changes the workspace', async () => {
  const file = new FakeFile();
  file.broken = true;
  const app = await start(file);
  await app.controller.select(shared(app));
  expect(openIn(app)?.id).toBe(shared(app).id);
});
