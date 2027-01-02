// Synthetic fixtures only.
import type { TaskDetail } from '../src/data/task-api';
import {
  compare,
  draftOf,
  dueOn,
  rebase,
  startOn,
  storedDescription,
  withDraft,
} from '../src/state/task-draft';

const local = (...parts: [number, number, number, number?]) =>
  new Date(parts[0], parts[1] - 1, parts[2], parts[3] ?? 0);

const task = (extra: Partial<TaskDetail> = {}): TaskDetail => ({
  id: 't-1',
  title: 'Plan',
  description: null,
  priority: 'low',
  startDate: null,
  endDate: null,
  listId: 'l-1',
  listName: null,
  listStatus: 'active',
  boardId: 'b-1',
  boardName: null,
  assigneeIds: [],
  assignees: [],
  labels: [],
  completed: false,
  deleted: false,
  ...extra,
});
const formatted = JSON.stringify({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }],
    },
  ],
});

test('only what the person changed is sent', () => {
  const base = task();
  const draft = { ...draftOf(base), title: ' Plan B ', priority: null };
  expect(compare(base, draft, base)).toEqual({
    conflicts: [],
    descriptionKept: false,
    changes: { name: 'Plan B', priority: null },
  });
  expect(compare(base, draftOf(base), base).changes).toEqual({});
});

const day = { year: 2027, month: 1, day: 12 };

test('another day keeps the exact time', () => {
  const at = new Date(2027, 0, 10, 14, 30, 5, 7);
  const moved = new Date(2027, 0, 12, 14, 30, 5, 7);
  expect(dueOn(day, at)).toEqual(moved);
  expect(startOn(day, at)).toEqual(moved);
});

test('without a time, a start begins its day and a due date ends it', () => {
  const last = new Date(2027, 0, 12, 23, 59, 59, 999);
  expect(startOn(day, null)).toEqual(local(2027, 1, 12));
  expect(dueOn(day, null)).toEqual(last);
  expect(dueOn(day, new Date(2027, 0, 10, 23, 59, 59, 999))).toEqual(last);
});

test('a due date before the start leaves the start alone', () => {
  const base = task({ startDate: local(2027, 1, 20, 9) });
  const due = local(2027, 1, 12, 14);
  expect(compare(base, { ...draftOf(base), due }, base).changes).toEqual({
    end_date: due.toISOString(),
  });
});

test('a start moved elsewhere is no conflict with a new due date', () => {
  const base = task({ startDate: local(2027, 1, 5, 9) });
  const now = task({ startDate: local(2027, 1, 6, 9) });
  const due = local(2027, 1, 12, 14);
  expect(compare(base, { ...draftOf(base), due }, now)).toMatchObject({
    conflicts: [],
    changes: { end_date: due.toISOString() },
  });
  expect(rebase(base, { ...draftOf(base), due }, now)).toMatchObject({
    start: now.startDate,
    due,
  });
});

test('a due date can be removed', () => {
  const base = task({ endDate: local(2027, 1, 10, 9) });
  const draft = { ...draftOf(base), due: null };
  expect(compare(base, draft, base).changes).toEqual({ end_date: null });
});

test('only a field that both changed is a conflict', () => {
  const base = task();
  const now = task({ title: 'Theirs', priority: 'high' });
  const draft = { ...draftOf(base), title: 'Mine', description: 'Text' };
  expect(compare(base, draft, now).conflicts).toEqual(['title']);
  // Both typed the same.
  expect(compare(base, { ...draft, title: 'Theirs' }, now)).toEqual({
    conflicts: [],
    descriptionKept: false,
    changes: { description: storedDescription('Text') },
  });
  // What the person left alone follows the other change.
  expect(rebase(base, draft, now)).toMatchObject({
    title: 'Mine',
    description: 'Text',
    priority: 'high',
  });
});

test('another time on the same day is a change made elsewhere', () => {
  const base = task({ endDate: local(2027, 1, 10, 9) });
  const now = task({ endDate: local(2027, 1, 10, 15) });
  const draft = { ...draftOf(base), due: local(2027, 1, 11, 9) };
  expect(compare(base, draft, now).conflicts).toEqual(['due']);
});

test.each(['One\nTwo', '**not bold**', '{"a":1}', 'x\n\ny'])(
  '%j comes back as it was typed',
  (text) => {
    expect(
      draftOf(task({ description: storedDescription(text) }))
    ).toMatchObject({ description: text });
  }
);

test('plain stored text can be edited, formatted text cannot', () => {
  expect(draftOf(task({ description: 'Old text' })).description).toBe(
    'Old text'
  );
  const base = task({ description: formatted });
  const draft = { ...draftOf(base), title: 'New' };
  expect(draft.description).toBeNull();
  expect(compare(base, draft, base).changes).toEqual({ name: 'New' });
});

test('a description formatted elsewhere is not overwritten', () => {
  const base = task({ description: 'Old' });
  const draft = { ...draftOf(base), description: 'Mine' };
  const now = task({ description: formatted });
  expect(compare(base, draft, now).conflicts).toEqual(['description']);
});

test('a draft put into a task reads the same', () => {
  const draft = {
    ...draftOf(task()),
    title: 'A',
    description: 'B',
    start: local(2027, 2, 1, 9),
    due: local(2027, 2, 3, 14),
  };
  expect(draftOf(withDraft(task(), draft))).toEqual(draft);
});

/** What the web editor writes for plain paragraphs, one of them empty. */
const fromWeb =
  '{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":null},"content":[{"type":"text","text":"First line"}]},{"type":"paragraph","attrs":{"textAlign":null}},{"type":"paragraph","attrs":{"textAlign":null},"content":[{"type":"text","text":"Last line"}]}]}';
/** The same editor, with the first paragraph centred. */
const centred =
  '{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":"center"},"content":[{"type":"text","text":"First line"}]}]}';

test('plain text of the web editor can be edited, aligned text cannot', () => {
  const base = task({ description: fromWeb });
  const draft = draftOf(base);
  expect(draft.description).toBe('First line\n\nLast line');
  expect(compare(base, draft, base).changes).toEqual({});
  expect(draftOf(task({ description: centred })).description).toBeNull();
});

test('typed text never replaces formatting, whatever the task was before', () => {
  const now = task({ description: formatted });
  const draft = { ...draftOf(task()), title: 'New', description: 'Mine' };
  expect(compare(now, draft, now)).toEqual({
    conflicts: [],
    descriptionKept: true,
    changes: { name: 'New' },
  });
});
