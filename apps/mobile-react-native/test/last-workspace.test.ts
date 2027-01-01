import type { SmallFile } from '../src/data/small-file';
import { AppSession } from '../src/state/app-session';
import { LastWorkspace } from '../src/state/last-workspace';
import {
  apiFor,
  FakeAuth,
  tasksFor,
  twoWorkspaces,
  WORKSPACES_PATH,
} from './fakes';

class FakeFile implements SmallFile {
  text: string | null = null;
  broken = false;
  /** It can be read, but no longer changed. */
  stuck = false;
  read() {
    if (this.broken) throw new Error('synthetic');
    return this.text;
  }
  write(text: string) {
    if (this.broken || this.stuck) throw new Error('synthetic');
    this.text = text;
  }
}

/** The app, started on a phone that has `file`. */
async function start(
  file: FakeFile,
  backend = twoWorkspaces(),
  userId = 'user-1'
) {
  const auth = new FakeAuth({ id: userId, email: 'me@example.test' });
  const session = new AppSession(
    auth,
    apiFor(backend),
    tasksFor(backend),
    [],
    new LastWorkspace(file)
  );
  await session.start();
  const { controller } = session.getSnapshot();
  if (!controller) throw new Error('signed out');
  await controller.refresh();
  return { auth, session, controller };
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

test('a choice the phone could not remove is for nobody else', async () => {
  const file = new FakeFile();
  const app = await start(file);
  const team = shared(app);
  await app.controller.select(team);
  file.stuck = true;
  await app.session.signOut();
  expect(file.text).toContain(team.id);

  // Another account does not get it, even while it cannot be removed.
  expect(openIn(await start(file, twoWorkspaces(), 'user-2'))?.personal).toBe(
    true
  );
  // The same person gets it only while the server lists it.
  expect(openIn(await start(file))?.id).toBe(team.id);
  const left = twoWorkspaces();
  const all = left.routes[WORKSPACES_PATH];
  left.routes[WORKSPACES_PATH] = () => {
    const answer = all?.() ?? { status: 500, body: '[]' };
    const listed = (JSON.parse(answer.body) as { id: string }[]).filter(
      ({ id }) => id !== team.id
    );
    return { ...answer, body: JSON.stringify(listed) };
  };
  expect(openIn(await start(file, left))?.personal).toBe(true);
});

test('another account during a refresh starts with its own workspace', async () => {
  const file = new FakeFile();
  const backend = twoWorkspaces();
  const app = await start(file, backend);
  const team = shared(app);
  await app.controller.select(team);

  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const body = backend.routes[WORKSPACES_PATH]?.().body ?? '';
  backend.bodies[WORKSPACES_PATH] = async () => {
    await held;
    return body;
  };
  const late = app.controller.refresh();
  app.auth.emit({ id: 'user-2', email: 'other@example.test' });
  const { controller } = app.session.getSnapshot();
  if (!controller) throw new Error('signed out');
  const own = controller.refresh();
  release();
  await Promise.all([late, own]);

  expect(controller.getSnapshot().selected?.personal).toBe(true);
  // A late choice on the closed account's page is not kept either.
  await app.controller.select(team);
  expect(file.text).toBe('');
});
