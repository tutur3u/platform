import { NotesApi } from '../src/data/notes-api';
import { WorkspaceRequests } from '../src/data/workspace-requests';
import { NotesController } from '../src/state/notes-controller';
import { UnsavedDrafts } from '../src/state/unsaved-drafts';
import { json } from './fakes';
import { doc, node, NotesServer, OTHER, paragraph, WS } from './notes-server';

function open(server: NotesServer) {
  const access = server.access();
  const controller = new NotesController(
    WS,
    new NotesApi(
      new WorkspaceRequests({ ...access, base: access.apiBase }),
      access.userId
    ),
    access.newId,
    access.sessionEnded,
    new UnsavedDrafts().place(access.userId, WS, 'notes')
  );
  controller.start();
  return controller;
}

const ids = (controller: NotesController) =>
  controller.getSnapshot().notes?.map(({ id }) => id);

test('reads the inbox and the archive, newest first', async () => {
  const server = new NotesServer();
  server.note('a', { updated_at: '2026-06-01T00:00:00+00:00' });
  server.note('b');
  server.note('c', { archived: true, updated_at: '2026-06-05T00:00:00+00:00' });
  const notes = open(server);
  await notes.refresh();
  expect(ids(notes)).toEqual(['b', 'c', 'a']);
  expect(notes.getSnapshot()).toMatchObject({ load: 'ready', failure: null });
});

test('a note archived between the two reads is there once, as it is now', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  const before = { ...row };
  Object.assign(row, {
    archived: true,
    updated_at: '2026-06-10T04:30:00+00:00',
  });
  server.rule = ({ url }, next) =>
    url.searchParams.get('archived') === 'false' ? json([before]) : next();
  const notes = open(server);
  await notes.refresh();
  expect(notes.getSnapshot().notes).toMatchObject([
    { id: 'a', archived: true },
  ]);
});

test.each([
  ['of another person', { creator_id: OTHER }],
  ['of another workspace', { ws_id: 'ws-2' }],
  ['without an ID', { id: null }],
])('a list with a note %s is not shown', async (_, change) => {
  const server = new NotesServer();
  server.note('a');
  server.note('b', change);
  const notes = open(server);
  await notes.refresh();
  expect(notes.getSnapshot()).toMatchObject({
    load: 'failed',
    failure: 'malformed',
    notes: null,
  });
});

test.each([
  ['something else than a list', json({ notes: [] })],
  ['a page of text', { status: 200, body: '<html>' }],
])('%s is no empty list', async (_, answer) => {
  const server = new NotesServer();
  server.rule = () => answer;
  const notes = open(server);
  await notes.refresh();
  expect(notes.getSnapshot()).toMatchObject({
    failure: 'malformed',
    notes: null,
  });
});

test('a note without a date is no reason to refuse the list', async () => {
  const server = new NotesServer();
  server.note('a', { updated_at: null, created_at: null });
  server.note('b');
  const notes = open(server);
  await notes.refresh();
  expect(ids(notes)).toEqual(['b', 'a']);
});

test('is fresh for a minute after a load, and not after a failed one', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const server = new NotesServer();
  const notes = open(server);
  expect(notes.isFresh()).toBe(false);
  await notes.refresh();
  now.mockReturnValue(1_059_999);
  expect(notes.isFresh()).toBe(true);
  now.mockReturnValue(1_060_000);
  expect(notes.isFresh()).toBe(false);
  await notes.refresh();
  server.rule = () => json({}, 503);
  await notes.refresh();
  expect(notes.isFresh()).toBe(false);
  now.mockRestore();
});

test('a note nested too deeply to work with is still in the list', async () => {
  let content: object = paragraph('Deep');
  for (let level = 0; level < 200; level += 1) {
    content = node('blockquote', [content]);
  }
  const server = new NotesServer();
  server.note('a', { content: doc(content) });
  server.note('b');
  server.note('c', {
    title: 'Secret',
    content: { ...doc(content), attrs: { tuturuuuLock: { version: 1 } } },
  });
  const notes = open(server);
  await notes.refresh();
  expect(notes.getSnapshot().notes).toMatchObject([
    { id: 'a', content: null, locked: false },
    { id: 'b' },
    { id: 'c', content: null, locked: true, title: '' },
  ]);
});

test('one half that fails leaves what was there', async () => {
  const server = new NotesServer();
  server.note('a');
  const notes = open(server);
  await notes.refresh();
  server.note('b');
  server.rule = ({ url }, next) =>
    url.searchParams.get('archived') === 'true' ? json({}, 503) : next();
  await notes.refresh();
  expect(notes.getSnapshot().failure).toBe('unavailable');
  expect(ids(notes)).toEqual(['a']);
});

test('without permission nothing stays on the screen', async () => {
  const server = new NotesServer();
  server.note('a');
  const notes = open(server);
  await notes.refresh();
  notes.openNote('a');
  server.rule = () => json({ error: 'Forbidden' }, 403);
  await notes.refresh();
  expect(notes.getSnapshot()).toMatchObject({
    failure: 'forbidden',
    notes: null,
    openId: null,
  });
  expect(server.sessionEnded).not.toHaveBeenCalled();
});

test('a sign-in that ended leads to signing in again', async () => {
  const server = new NotesServer();
  server.rule = () => json({ error: 'MFA', code: 'MFA_REQUIRED' }, 403);
  await open(server).refresh();
  expect(server.sessionEnded).toHaveBeenCalledTimes(1);
});

test('an answer after leaving is dropped', async () => {
  const server = new NotesServer();
  server.note('a');
  let answer = () => {};
  server.rule = (_, next) =>
    new Promise((resolve) => {
      const before = answer;
      answer = () => {
        before();
        resolve(next());
      };
    });
  const notes = open(server);
  const reading = notes.refresh();
  await new Promise(setImmediate);
  notes.dispose();
  answer();
  await reading;
  expect(notes.getSnapshot().notes).toBeNull();
});
