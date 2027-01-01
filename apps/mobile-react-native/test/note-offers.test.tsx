// What the app does while changing and deleting existing notes is not offered.
// Synthetic fixtures only. No real people, IDs or notes.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NotesFeature } from '../src/connected/notes/NotesFeature';
import { DraftsProvider } from '../src/connected/shell/DraftsContext';
import { noteOffers } from '../src/data/note-offers';
import { NotesApi } from '../src/data/notes-api';
import { WorkspaceRequests } from '../src/data/workspace-requests';
import { parseWorkspace } from '../src/logic/workspace';
import type { UnsavedNote } from '../src/state/note-form-controller';
import { NotesController } from '../src/state/notes-controller';
import { UnsavedDrafts } from '../src/state/unsaved-drafts';
import { ThemeProvider } from '../src/ui';
import { workspaceJson } from './fakes';
import {
  doc,
  everyOffer,
  node,
  NotesServer,
  paragraph,
  text,
  WS,
} from './notes-server';

const locked = { ...doc(), attrs: { tuturuuuLock: { version: 1 } } };

let server: NotesServer;
let drafts: UnsavedDrafts;
beforeEach(() => {
  server = new NotesServer();
  drafts = new UnsavedDrafts();
});
// On every path, only new notes are ever sent.
afterEach(() => {
  expect(server.writes.filter(({ method }) => method !== 'POST')).toEqual([]);
});

const place = () => drafts.place<UnsavedNote>('user-1', WS, 'notes');

function connect(offers = noteOffers) {
  const access = server.access();
  const api = new NotesApi(
    new WorkspaceRequests({ ...access, base: access.apiBase }),
    access.userId,
    offers
  );
  const notes = new NotesController(
    WS,
    api,
    access.newId,
    access.sessionEnded,
    place()
  );
  return { api, notes };
}

async function start(offers = noteOffers) {
  const { api, notes } = connect(offers);
  notes.start();
  await notes.refresh();
  return { api, notes };
}

async function writing() {
  const { notes } = await start();
  notes.openForm(null);
  const { form } = notes.getSnapshot();
  if (!form) throw new Error('no form');
  return { notes, form };
}

const loseAnswers = () => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};

const plan = { title: 'Plan', body: 'First' };

test('both are off', () => {
  expect(noteOffers).toEqual({ change: false, remove: false });
});

test.each([
  ['plain', {}, 'Note a', 'inbox'],
  [
    'formatted',
    { content: doc(node('heading', [text('Big')])) },
    'Note a',
    'inbox',
  ],
  ['locked', { content: locked }, 'Locked note', 'inbox'],
  ['archived', { archived: true }, 'Note a', 'archive'],
])(
  'a note that is %s opens for reading, without buttons',
  async (_, extra, title, tab) => {
    server.note('a', extra);
    await render(
      <ThemeProvider mode="light" reducedMotion>
        <DraftsProvider value={drafts}>
          <NotesFeature
            workspace={parseWorkspace(workspaceJson(WS))}
            api={server.access()}
            locale="en"
          />
        </DraftsProvider>
      </ThemeProvider>
    );
    await screen.findByTestId('notes-create');
    await fireEvent.press(screen.getByTestId(`notes-tabs-${tab}`));
    await fireEvent.press(await screen.findByText(title));
    expect(screen.queryByTestId('notes-tabs')).toBeNull();
    for (const id of ['note-edit', 'note-toggle-archive', 'note-delete']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  }
);

test('nothing below the buttons sends a change or a deletion either', async () => {
  server.note('a');
  const { api, notes } = await start();
  const note = notes.getSnapshot().notes?.[0];
  if (!note) throw new Error('no note');
  notes.openForm(note);
  expect(notes.getSnapshot().form).toBeNull();
  expect(await notes.setArchived(note, true)).toBe('refused');
  expect(await notes.remove(note)).toBe('refused');
  const { signal } = new AbortController();
  await expect(api.update(WS, 'a', { title: 'B' }, signal)).rejects.toThrow(
    'refused'
  );
  await expect(api.remove(WS, 'a', signal)).rejects.toThrow('refused');
  expect(server.writes).toHaveLength(0);
  expect(notes.getSnapshot().notes).toEqual([note]);
});

test('a new note opens for reading once it is confirmed', async () => {
  const { notes, form } = await writing();
  expect(await form.save(plan)).toBe('saved');
  notes.closeForm();
  expect(notes.getSnapshot()).toMatchObject({ form: null, openId: 'note-1' });
});

test('after a lost answer the same text is found and not sent again', async () => {
  const { form } = await writing();
  loseAnswers();
  expect(await form.save(plan)).toBe('unconfirmed');
  server.rule = null;
  expect(await form.save(plan)).toBe('saved');
  expect(server.writes).toHaveLength(1);
  // Saving once more finds it again.
  expect(await form.save(plan)).toBe('saved');
  expect(server.writes).toHaveLength(1);
});

test.each([
  ['written here', () => {}],
  ['changed elsewhere', () => Object.assign(server.rows[0]!, { title: 'B' })],
])(
  'after a lost answer another text, %s, becomes a note of its own when asked',
  async (_, change) => {
    const { form } = await writing();
    loseAnswers();
    await form.save(plan);
    server.rule = null;
    change();
    const before = JSON.stringify(server.rows[0]);
    const later = { ...plan, body: 'Second' };
    for (let tries = 0; tries < 2; tries += 1) {
      expect(await form.save(later)).toBe('conflict');
      expect(form.getSnapshot().clash).toEqual({ kind: 'saved' });
      form.keepEditing();
    }
    expect(server.rows).toHaveLength(1);
    await form.save(later);
    expect(await form.saveAsNew()).toBe('saved');
    expect(server.rows).toHaveLength(2);
    expect(JSON.stringify(server.rows[0])).toBe(before);
    expect(server.rows[1]).toMatchObject({
      id: 'note-2',
      content: doc(paragraph('Second')),
    });
  }
);

test('a lost try that arrives late is not changed', async () => {
  const { form } = await writing();
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    throw new Error('connection lost');
  };
  await form.save(plan);
  server.rule = null;
  const later = { ...plan, body: 'Second' };
  expect(await form.save(later)).toBe('conflict');
  expect(form.getSnapshot().clash).toEqual({ kind: 'missing' });
  server.note('note-1', { title: 'Plan', content: doc(paragraph('First')) });
  expect(await form.saveAsNew()).toBe('conflict');
  expect(form.getSnapshot().clash).toEqual({ kind: 'saved' });
  expect(server.rows).toHaveLength(1);
});

test('an unsaved change of an existing note comes back as a new note', async () => {
  const row = server.note('a');
  const { notes: before } = await start(everyOffer);
  before.openForm(before.getSnapshot().notes?.[0] ?? null);
  before.getSnapshot().form?.keepDraft({ title: 'Note a', body: 'Mine' });
  before.dispose();

  const { notes } = await start();
  const { form } = notes.getSnapshot();
  expect(form?.note).toBeNull();
  expect(form?.unsaved).toEqual({ title: 'Note a', body: 'Mine' });
  expect(await form?.save({ title: 'Note a', body: 'Mine' })).toBe('saved');
  expect(server.rows).toHaveLength(2);
  expect(row.content).toEqual(doc(paragraph('Text of a')));
});

test('an unsaved new note goes on after a lost answer', async () => {
  const { notes: before, form } = await writing();
  form.keepDraft(plan);
  loseAnswers();
  await form.save(plan);
  before.dispose();
  server.rule = null;
  const { notes } = await start();
  expect(await notes.getSnapshot().form?.save(plan)).toBe('saved');
  expect(server.rows).toHaveLength(1);
  await act(async () => notes.closeForm());
  expect(place().read()).toBeNull();
});
