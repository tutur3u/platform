import { NotesApi } from '../src/data/notes-api';
import { WorkspaceRequests } from '../src/data/workspace-requests';
import type {
  NoteDraft,
  NoteFormController,
} from '../src/state/note-form-controller';
import { NotesController } from '../src/state/notes-controller';
import { UnsavedDrafts } from '../src/state/unsaved-drafts';
import { json } from './fakes';
import {
  doc,
  everyOffer,
  node,
  type NoteRow,
  NotesServer,
  paragraph,
  text,
  WS,
} from './notes-server';

const locked = {
  ...doc(paragraph('Secret')),
  attrs: { tuturuuuLock: { version: 1 } },
};

async function start(server: NotesServer, drafts = new UnsavedDrafts()) {
  const access = server.access();
  const notes = new NotesController(
    WS,
    new NotesApi(
      new WorkspaceRequests({ ...access, base: access.apiBase }),
      access.userId,
      everyOffer
    ),
    access.newId,
    access.sessionEnded,
    drafts.place(access.userId, WS, 'notes')
  );
  notes.start();
  await notes.refresh();
  return notes;
}

/** The form for `id`, or for a new note. */
function open(notes: NotesController, id: string | null = null) {
  const note = notes.getSnapshot().notes?.find((item) => item.id === id);
  notes.openForm(note ?? null);
  const { form } = notes.getSnapshot();
  if (!form) throw new Error('no form');
  return form;
}

const draft = (title: string, body: string | null = 'Text'): NoteDraft => ({
  title,
  body,
});

/** The server does what it is asked, and nobody hears of it. */
const loseAnswers = (server: NotesServer) => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};
/** What is sent never arrives. */
const loseRequests = (server: NotesServer) => {
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    throw new Error('connection lost');
  };
};

const clash = (form: NoteFormController) => form.getSnapshot().clash;
const wordsOf = (row: NoteRow | undefined) =>
  (JSON.stringify(row?.content).match(/"text":"([^"]*)"/g) ?? []).map((part) =>
    part.slice(8, -1)
  );

test('creates a note and shows it at once', async () => {
  const server = new NotesServer();
  const notes = await start(server);
  const reads = server.requests.length;
  expect(await open(notes).save(draft(' Plan ', 'One\r\n\nThree'))).toBe(
    'saved'
  );
  expect(server.writes).toHaveLength(1);
  expect(server.writes[0]?.body).toEqual({
    id: 'note-1',
    title: 'Plan',
    content: {
      type: 'doc',
      content: [paragraph('One'), { type: 'paragraph' }, paragraph('Three')],
    },
  });
  notes.closeForm();
  // One write, and no load of everything after it.
  expect(server.requests).toHaveLength(reads + 1);
  expect(notes.getSnapshot().notes).toMatchObject([{ title: 'Plan' }]);
});

test('after a lost answer one note exists, with what was last typed', async () => {
  const server = new NotesServer();
  const form = open(await start(server));
  loseAnswers(server);
  expect(await form.save(draft('Plan', 'First'))).toBe('unconfirmed');
  expect(server.writes).toHaveLength(1);
  server.rule = null;
  expect(await form.save(draft('Plan', 'Second'))).toBe('saved');
  expect(server.rows).toHaveLength(1);
  expect(wordsOf(server.rows[0])).toEqual(['Second']);
  expect(server.writes.map(({ method }) => method)).toEqual(['POST', 'PUT']);
});

test('a new note that is not on the server is created again only when asked', async () => {
  const server = new NotesServer();
  const form = open(await start(server));
  loseRequests(server);
  expect(await form.save(draft('Plan'))).toBe('unconfirmed');
  server.rule = null;
  expect(await form.save(draft('Plan', 'Later'))).toBe('conflict');
  expect(clash(form)).toEqual({ kind: 'missing' });
  expect(server.rows).toHaveLength(0);
  form.keepEditing();
  expect(clash(form)).toBeNull();
  expect(await form.save(draft('Plan', 'Later'))).toBe('conflict');
  expect(await form.saveAsNew()).toBe('saved');
  expect(server.rows.map(({ id }) => id)).toEqual(['note-1']);
  expect(wordsOf(server.rows[0])).toEqual(['Later']);
});

test('the lost try arrives late, and still one note exists', async () => {
  const server = new NotesServer();
  const form = open(await start(server));
  loseRequests(server);
  await form.save(draft('Plan', 'First'));
  server.rule = null;
  await form.save(draft('Plan', 'Second'));
  server.note('note-1', { title: 'Plan', content: doc(paragraph('First')) });
  expect(await form.saveAsNew()).toBe('saved');
  expect(server.rows).toHaveLength(1);
  expect(wordsOf(server.rows[0])).toEqual(['Second']);
});

test('a second tap while saving sends nothing', async () => {
  const server = new NotesServer();
  const form = open(await start(server));
  expect(
    await Promise.all([form.save(draft('A')), form.save(draft('A'))])
  ).toEqual(['saved', 'stopped']);
  expect(server.rows).toHaveLength(1);
});

test('sends only what the person changed', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  const form = open(await start(server), 'a');
  // The text changes elsewhere, the title here.
  row.content = doc(paragraph('Theirs'));
  expect(await form.save(draft('Mine', 'Text of a'))).toBe('saved');
  expect(server.writes.map(({ body }) => body)).toEqual([{ title: 'Mine' }]);
  expect(wordsOf(row)).toEqual(['Theirs']);
});

test('saving an unchanged note asks nobody', async () => {
  const server = new NotesServer();
  server.note('a');
  const form = open(await start(server), 'a');
  const before = server.requests.length;
  expect(await form.save(draft('Note a', 'Text of a'))).toBe('saved');
  expect(server.requests).toHaveLength(before);
});

test('a long paragraph is sent in pieces and stays one paragraph', async () => {
  const server = new NotesServer();
  const notes = await start(server);
  // The tenth thousandth place is in the middle of a character.
  const long = `${'a'.repeat(9_999)}\u{1F33F}${'b'.repeat(10_001)}`;
  expect(await open(notes).save(draft('Long', long))).toBe('saved');
  const pieces = wordsOf(server.rows[0]);
  expect(pieces.map(({ length }) => length)).toEqual([9_999, 10_000, 3]);
  expect(pieces.join('')).toBe(long);
  notes.closeForm();
  // It is still one plain text here.
  expect(await open(notes, 'note-1').save(draft('Long', long))).toBe('saved');
  expect(server.writes).toHaveLength(1);
});

test('a note archived between the two reads is not taken for deleted', async () => {
  const server = new NotesServer();
  server.note('a');
  const form = open(await start(server), 'a');
  let hidden = 2;
  server.rule = ({ method }, next) =>
    method === 'GET' && hidden-- > 0 ? json([]) : next();
  expect(await form.save(draft('Note a', 'Mine'))).toBe('saved');
  expect(wordsOf(server.rows[0])).toEqual(['Mine']);
});

describe('a form that was cut off', () => {
  test('goes on with the note as it was opened', async () => {
    const server = new NotesServer();
    const row = server.note('a');
    const drafts = new UnsavedDrafts();
    const before = await start(server, drafts);
    open(before, 'a').keepDraft(draft('Note a', 'Mine'));
    before.dispose();
    row.content = doc(paragraph('Theirs'));

    const { form } = (await start(server, drafts)).getSnapshot();
    expect(form?.unsaved).toEqual(draft('Note a', 'Mine'));
    expect(await form?.save(draft('Note a', 'Mine'))).toBe('conflict');
    expect(form && clash(form)).toEqual({ kind: 'changed' });
    expect(wordsOf(row)).toEqual(['Theirs']);
  });

  test('while a new note was on its way creates no second one', async () => {
    const server = new NotesServer();
    const drafts = new UnsavedDrafts();
    const before = await start(server, drafts);
    const form = open(before);
    form.keepDraft(draft('Plan'));
    server.rule = ({ method }, next) => {
      const answer = next();
      if (method === 'POST') before.dispose();
      return answer;
    };
    expect(await form.save(draft('Plan'))).toBe('stopped');
    server.rule = null;

    const after = await start(server, drafts);
    expect(await after.getSnapshot().form?.save(draft('Plan'))).toBe('saved');
    expect(server.rows).toHaveLength(1);
    after.closeForm();
    expect((await start(server, drafts)).getSnapshot().form).toBeNull();
  });
});

test('text from the web editor without formatting can be changed', async () => {
  const server = new NotesServer();
  server.note('a', {
    content: doc(node('paragraph', [text('Old')], { textAlign: null })),
  });
  const form = open(await start(server), 'a');
  expect(await form.save(draft('Note a', 'New'))).toBe('saved');
  expect(wordsOf(server.rows[0])).toEqual(['New']);
});

test.each([
  ['changed', { content: doc(paragraph('Theirs')) }],
  ['changed', { content: doc(node('heading', [text('Text of a')])) }],
  ['locked', { content: locked }],
])('a text that was %s elsewhere is not replaced', async (kind, change) => {
  const server = new NotesServer();
  const row = server.note('a');
  const notes = await start(server);
  notes.openNote('a');
  const form = open(notes, 'a');
  Object.assign(row, change);
  expect(await form.save(draft('Note a', 'Mine'))).toBe('conflict');
  expect(clash(form)).toEqual({ kind });
  form.keepEditing();
  expect(await form.save(draft('Note a', 'Mine'))).toBe('conflict');
  expect(server.writes).toHaveLength(0);

  expect(await form.saveAsNew()).toBe('saved');
  expect(server.rows).toHaveLength(2);
  expect(row.content).toEqual(change.content);
  expect(wordsOf(server.rows[1])).toEqual(['Mine']);
  // The person goes on with their own text.
  expect(notes.getSnapshot().openId).toBe('note-1');
});

test('a note that was deleted elsewhere can be kept as a new one', async () => {
  const server = new NotesServer();
  server.note('a');
  const form = open(await start(server), 'a');
  server.rows = [];
  expect(await form.save(draft('Note a', 'Mine'))).toBe('conflict');
  expect(clash(form)).toEqual({ kind: 'deleted' });
  loseAnswers(server);
  expect(await form.saveAsNew()).toBe('unconfirmed');
  server.rule = null;
  // The person agreed once; it is there, so nobody is asked again.
  expect(await form.save(draft('Note a', 'Mine'))).toBe('saved');
  expect(server.rows).toHaveLength(1);
});

test('another title is shown, and replaced by saving once more', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  const form = open(await start(server), 'a');
  row.title = 'Theirs';
  expect(await form.save(draft('Mine', 'Text of a'))).toBe('conflict');
  expect(clash(form)).toEqual({ kind: 'title', title: 'Theirs' });
  row.title = 'Theirs again';
  expect(await form.save(draft('Mine', 'Text of a'))).toBe('conflict');
  expect(await form.save(draft('Mine', 'Text of a'))).toBe('saved');
  expect(row.title).toBe('Mine');
});

test('going back to the first title or text is a choice once another was seen', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  const form = open(await start(server), 'a');
  row.title = 'Theirs';
  expect(await form.save(draft('Mine', 'Text of a'))).toBe('conflict');
  expect(await form.save(draft('Note a', 'Text of a'))).toBe('saved');
  expect(row.title).toBe('Note a');

  row.content = doc(paragraph('Theirs'));
  expect(await form.save(draft('Note a', 'Mine'))).toBe('conflict');
  form.keepEditing();
  expect(await form.save(draft('Note a', 'Text of a'))).toBe('conflict');
  expect(clash(form)).toEqual({ kind: 'changed' });
  expect(wordsOf(row)).toEqual(['Theirs']);
});

test('a change whose answer was lost is no clash, and can be taken back', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  const form = open(await start(server), 'a');
  loseAnswers(server);
  expect(await form.save(draft('Note a', 'Mine'))).toBe('unconfirmed');
  expect(wordsOf(row)).toEqual(['Mine']);
  server.rule = null;
  expect(await form.save(draft('Note a', 'Text of a'))).toBe('saved');
  expect(wordsOf(row)).toEqual(['Text of a']);
});

test('text with formatting stays as it is when the title changes', async () => {
  const server = new NotesServer();
  const row = server.note('a', {
    content: doc(node('heading', [text('Big')], { level: 1 })),
  });
  const form = open(await start(server), 'a');
  expect(await form.save(draft('Mine', null))).toBe('saved');
  expect(server.writes.map(({ body }) => body)).toEqual([{ title: 'Mine' }]);
  row.title = 'Theirs';
  row.content = locked;
  expect(await form.save(draft('Mine 2', null))).toBe('conflict');
  expect(await form.saveAsNew()).toBe('stopped');
  expect(row.content).toBe(locked);
});

test.each([
  ['refused', json({ error: 'Invalid' }, 400), 'refused'],
  ['not allowed', json({ error: 'Forbidden' }, 403), 'forbidden'],
  ['too many', json({}, 429), 'rateLimited'],
  ['a server fault', json({}, 500), 'unconfirmed'],
  ['an answer without the note', json({ success: true }), 'unconfirmed'],
])('%s is not saved, and is sent once', async (_, answer, outcome) => {
  const server = new NotesServer();
  server.note('a');
  const notes = await start(server);
  server.rule = ({ method }, next) => (method === 'GET' ? next() : answer);
  expect(await open(notes).save(draft('New'))).toBe(outcome);
  expect(await open(notes, 'a').save(draft('Mine'))).toBe(outcome);
  expect(server.writes).toHaveLength(2);
  expect(server.sessionEnded).not.toHaveBeenCalled();
});

test('a failed save is followed by a load once the form closes', async () => {
  const server = new NotesServer();
  const notes = await start(server);
  loseAnswers(server);
  await open(notes).save(draft('Plan'));
  notes.closeForm();
  await new Promise(setImmediate);
  expect(notes.getSnapshot().notes).toMatchObject([{ title: 'Plan' }]);
});

describe('archiving and deleting', () => {
  const first = (notes: NotesController) => {
    const note = notes.getSnapshot().notes?.[0];
    if (!note) throw new Error('no note');
    return note;
  };

  test('archives and restores without touching the note itself', async () => {
    const server = new NotesServer();
    server.note('a', { content: locked });
    const notes = await start(server);
    expect(await notes.setArchived(first(notes), true)).toBeNull();
    expect(first(notes).archived).toBe(true);
    expect(await notes.setArchived(first(notes), false)).toBeNull();
    expect(server.writes.map(({ body }) => body)).toEqual([
      { archived: true },
      { archived: false },
    ]);
  });

  test('an archive that failed changes nothing on the screen', async () => {
    const server = new NotesServer();
    server.note('a');
    const notes = await start(server);
    server.rule = () => json({}, 429);
    expect(await notes.setArchived(first(notes), true)).toBe('rateLimited');
    expect(first(notes).archived).toBe(false);
  });

  test('deletes only what the person saw', async () => {
    const server = new NotesServer();
    const row = server.note('a');
    const notes = await start(server);
    const seen = first(notes);
    row.content = doc(paragraph('More'));
    expect(await notes.remove(seen)).toBe('conflict');
    expect(server.writes).toHaveLength(0);
    expect(JSON.stringify(first(notes).content)).toContain('More');
    expect(await notes.remove(first(notes))).toBeNull();
    expect(server.rows).toHaveLength(0);
    expect(notes.getSnapshot().notes).toEqual([]);
    // It is gone already, so nothing is sent.
    expect(await notes.remove(seen)).toBeNull();
    expect(server.writes).toHaveLength(1);
  });

  test('a note that cannot be read is compared by its time', async () => {
    const server = new NotesServer();
    const row = server.note('a', { content: 'words' });
    const notes = await start(server);
    const seen = first(notes);
    row.updated_at = '2026-06-10T04:30:00+00:00';
    expect(await notes.remove(seen)).toBe('conflict');
    expect(await notes.remove(first(notes))).toBeNull();
    expect(server.rows).toHaveLength(0);
  });

  test('after a lost answer the list shows what became of it', async () => {
    const server = new NotesServer();
    server.note('a');
    const notes = await start(server);
    loseAnswers(server);
    expect(await notes.remove(first(notes))).toBe('unconfirmed');
    await new Promise(setImmediate);
    expect(notes.getSnapshot().notes).toEqual([]);
  });
});
