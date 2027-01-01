import { expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type {
  Fields,
  Page,
  Place,
  Read,
  Row,
  Source,
} from '../../src/shared/places/contract';
import {
  addPlace,
  ask,
  type List,
  listsQuery,
  NotDone,
  readTask,
  rowsQuery,
  type TaskRow,
} from '../src/ui/routes/own-tasks/calls';
import { sideOf } from '../src/ui/routes/own-tasks/side-list';
import { dueText } from '../src/ui/routes/own-tasks/words';
import {
  joined,
  openPlace,
  tasksIn,
} from '../src/ui/routes/own-tasks/workspace';
import { followPlace, type Here } from '../src/ui/places/here';

const row = (
  kind: string,
  id: string,
  fields: Fields,
  inTrash = false
): Row => ({
  ...{ id, kind, fields, seen: '', cannot: {}, locked: {}, inTrash },
});
const task = (id: string, list: string, more: Fields = {}, inTrash = false) =>
  row(
    'task',
    id,
    {
      ...{ name: id, description: '', board: 'b1', list, priority: null },
      ...{ start: null, end: null, estimate: null, done: false },
      ...{ finished: null, ...more },
    },
    inTrash
  );
const page = (rows: Row[], next: string | null = null): Read<Page> => ({
  is: 'here',
  value: { rows, next },
});
/** As the app tells it for a website that gives 200 at once, or a few less. */
const part = (rows: Row[], from: unknown) =>
  page(rows, rows.length >= 150 ? String(Number(from) + 199) : null);

/** Two boards. One task of the first one is done. */
function made() {
  const asked: string[] = [];
  const state = {
    closed: null as Read<Page> | null,
    /** So many boards more, each with one task. */
    more: 0,
    /** The first board has no end. */
    isEndless: false,
    /** This person is only a guest of the boards. */
    isGuest: false,
  };
  const [first, second] = [
    [
      task('late', 'l1', { end: '2026-12-29T10:00:00.000Z', priority: 'high' }),
      task('done', 'l2', { done: true, finished: '2026-12-28T10:00:00.000Z' }),
    ],
    [task('soon', 'l1', { end: '2026-12-31T10:00:00.000Z', priority: 'odd' })],
  ];
  const source: Source = {
    place: { word: 'w', is: 'workspace', name: 'Team' },
    state: async () => ({ is: 'read-only', why: 'not-yet' }),
    async list(name, given = {}) {
      asked.push(
        [name, given.board, given.trash ?? given.part, given.next ?? given.from]
          .join(' ')
          .trim()
      );
      if (state.closed) return state.closed;
      if (name === 'boards')
        return page([
          row('board', 'b1', { name: 'Work' }),
          row('board', 'b2', { name: 'Home' }),
          ...Array.from({ length: state.more }, (_, n) =>
            row('board', `more ${n}`, { name: `More ${n}` })
          ),
        ]);
      if (name === 'lists')
        return page([
          row('list', 'l1', {
            ...{ board: 'b1', name: 'To do', status: 'active', colour: 'RED' },
          }),
          row('list', 'l2', {
            ...{ board: 'b1', name: 'Done', status: 'done', colour: '' },
          }),
          row('list', 'l3', {
            ...{ board: 'b2', name: 'Later', status: 'active', colour: '' },
          }),
        ]);
      if (name === 'some') {
        const from = Number(given.from);
        const { board } = given;
        if (state.isGuest) return page([], 'one-by-one');
        if (state.isEndless && board !== 'b2')
          return part(
            given.part === 'open'
              ? Array.from({ length: 200 }, (_, n) =>
                  task(`one of ${from + n}`, 'l1')
                )
              : [],
            from
          );
        const all = [
          ...[...first, ...second],
          task('plants', 'l3', { board: 'b2' }),
        ].filter(({ fields }) => board === null || fields.board === board);
        const isIn = (one: Row) =>
          given.part ===
          (one.fields.done !== true
            ? 'open'
            : one.fields.finished === null
              ? 'closed'
              : 'completed');
        return page(all.filter(isIn).slice(from));
      }
      if (state.isEndless && given.board === 'b1')
        return page([task(`one of ${asked.length}`, 'l1')], 'and on');
      if (given.trash === 'only')
        return page(given.board === 'b1' ? [task('old', 'l1', {}, true)] : []);
      if (given.board === 'b2') return page([task('plants', 'l3')]);
      if (given.board !== 'b1') return page([]);
      return given.next === null ? page(first, 'two') : page(second);
    },
    async read(_kind, id) {
      if (id === 'gone') return { is: 'gone' };
      return { is: 'here', value: task(id, 'l1', {}, id === 'old') };
    },
    save: async () => {
      throw new Error('Nothing is saved');
    },
    async tryAgain() {},
    onNews: () => () => {},
  };
  return { asked, source, state };
}
const names = (rows: unknown) => (rows as TaskRow[]).map(({ id }) => id);

test('the page gets every task of every board, and the website is read once', async () => {
  const { asked, source } = made();
  const { ask, renew } = tasksIn(source);
  const [open, done, counts, lists] = await Promise.all([
    ask('tasks', { show: 'open' }),
    ask('tasks', { show: 'done' }),
    ask('counts', {}),
    ask('lists', {}),
  ]);
  expect(names(open)).toEqual(['late', 'soon', 'plants']);
  expect(names(done)).toEqual(['done']);
  expect(counts).toEqual({ open: 3 });
  // Those that are done have a number once they were read.
  expect(await ask('counts', {})).toEqual({ open: 3, done: 1 });
  expect(asked.sort()).toEqual([
    'boards',
    'lists',
    'some  closed 0',
    'some  completed 0',
    'some  open 0',
  ]);
  expect(lists).toEqual([
    {
      ...{ id: 'l1', name: 'To do', status: 'active', colour: 'RED', open: 2 },
      board: { id: 'b1', name: 'Work' },
    },
    {
      ...{ id: 'l2', name: 'Done', status: 'done', colour: '', open: 0 },
      board: { id: 'b1', name: 'Work' },
    },
    {
      ...{ id: 'l3', name: 'Later', status: 'active', colour: '', open: 1 },
      board: { id: 'b2', name: 'Home' },
    },
  ]);
  // A list that is closed shows what is done in it, another one what is open.
  expect(names(await ask('tasks', { show: 'l1' }))).toEqual(['late', 'soon']);
  expect(names(await ask('tasks', { show: 'l2' }))).toEqual(['done']);
  expect(asked.length).toBe(5);
  renew(false);
  await ask('counts', {});
  expect(asked.length).toBe(8);
});

test('a guest gets the same, board by board', async () => {
  const { asked, source, state } = made();
  state.isGuest = true;
  const { ask } = tasksIn(source);
  expect(names(await ask('tasks', { show: 'open' }))).toEqual([
    ...['late', 'soon', 'plants'],
  ]);
  expect(names(await ask('tasks', { show: 'done' }))).toEqual(['done']);
  // One that is finished isn't counted twice.
  expect(await ask('counts', {})).toEqual({ open: 3, done: 1 });
  expect(asked.filter((one) => one.startsWith('tasks b')).length).toBe(9);
});

test('a workspace with many questions is read less often, unless somebody clicks', async () => {
  const { asked, source, state } = made();
  state.isGuest = true;
  state.more = 6;
  let now = 0;
  const { ask, renew } = tasksIn(source, () => now);
  const read = async (isClick: boolean) => {
    const before = asked.length;
    renew(isClick);
    await ask('counts', {}).catch(() => {});
    return asked.length - before;
  };
  expect(await read(false)).toBe(21);
  now = 60_000;
  expect(await read(false)).toBe(0);
  now = 299_999;
  expect(await read(false)).toBe(0);
  now = 300_000;
  expect(await read(false)).toBe(21);
  expect(await read(true)).toBe(21);
  // One board less, and it may be read each time.
  state.more = 5;
  expect(await read(true)).toBe(19);
  expect(await read(false)).toBe(19);
  // The trash takes its own questions, and rests by itself.
  state.more = 19;
  await read(true);
  const before = asked.length;
  await ask('taskTrash', {});
  expect(asked.length).toBe(before + 21);
  renew(false);
  await ask('taskTrash', {});
  expect(asked.length).toBe(before + 21);
});

test('a long reading that failed rests too, and a click asks again', async () => {
  const { source, state } = made();
  state.isGuest = true;
  state.more = 22;
  let sent = 0;
  const list: Source['list'] = async (name, given) => {
    sent += 1;
    if (sent > 22) return { is: 'closed', why: 'offline' };
    return source.list(name, given);
  };
  const { ask, renew } = tasksIn({ ...source, list }, () => 0);
  await expect(ask('counts', {})).rejects.toBeInstanceOf(NotDone);
  await new Promise((go) => setTimeout(go, 0));
  const before = sent;
  renew(false);
  await expect(ask('counts', {})).rejects.toBeInstanceOf(NotDone);
  expect(sent).toBe(before);
  sent = -100;
  renew(true);
  expect(await ask('counts', {})).toEqual({ open: 3 });
});

test('what was not read is never left out without a word', async () => {
  const { asked, source, state } = made();
  state.isEndless = true;
  const { ask } = tasksIn(source);
  // 50 parts, and each begins with the last one of the one before.
  expect(await ask('counts', {})).toEqual({ open: 9951, isPart: true });
  const lists = (await ask('lists', {})) as List[];
  expect(lists.map(({ id, isPart }) => [id, isPart])).toEqual([
    ['l1', true],
    ['l2', true],
    ['l3', true],
  ]);
  expect(await ask('taskTrash', {})).toMatchObject({ isPart: true });
  // Both the tasks and the trash end after so many parts.
  expect(asked.filter((one) => one.startsWith('some  open')).length).toBe(50);
  expect(asked.filter((one) => one.startsWith('tasks b1')).length).toBe(50);
  const t = ((name: string, { n } = { n: 0 }) => `${name} ${n}`) as never;
  const counts = { open: 51, done: 0, isPart: true };
  const { groups } = sideOf({ lists, counts, at: 'open' }, { t });
  const ends = groups.flatMap(({ rows }) => rows.map(({ end }) => end));
  expect(ends.slice(0, 3)).toEqual([
    { shown: '51+', said: 'ownTasks.openAtLeast 51' },
    { shown: '0+', said: 'ownTasks.doneAtLeast 0' },
    { shown: '9951+', said: 'ownTasks.openAtLeast 9951' },
  ]);
});

const many = (from: number, length: number) =>
  Array.from({ length }, (_, n) => task(`t${from + n}`, 'l1'));

test('parts are only put together if nothing moved between them', () => {
  const all = [many(0, 200), many(199, 200), many(398, 3)];
  expect(joined(all, 200).map(({ id }) => id)).toEqual(
    many(0, 401).map(({ id }) => id)
  );
  // Behind the end there is nothing more.
  expect(joined([many(0, 200), many(199, 5), []], 200).length).toBe(204);
  // Within a part the order may be another one.
  const mixed = [many(0, 200).reverse(), many(199, 3).reverse()];
  expect(joined(mixed, 200).length).toBe(202);
  for (const moved of [
    // One was finished in between, so the next part begins later.
    [many(0, 200), many(200, 9)],
    // One was opened again, so the next part begins earlier.
    [many(0, 200), many(198, 9)],
    // One of the first part was gone before its texts were read.
    [many(0, 199), many(199, 9)],
    [many(0, 200), []],
    [many(0, 200), [...many(199, 1), ...many(3, 1)]],
  ])
    expect(() => joined(moved, 200)).toThrow();
});

/** A board whose tasks change right after the part with this number. */
async function during(change: (all: Row[]) => Row[], after: number) {
  const { source } = made();
  let all = many(0, 950);
  let sent = 0;
  /** The boards were asked for one by one after that. */
  let isAgain = false;
  const list: Source['list'] = async (name, given = {}) => {
    if (given.board === 'b2' || given.part === 'completed' || given.part === 'closed')
      return name === 'some' ? page([]) : source.list(name, given);
    if (name === 'tasks') {
      // By the last entry, as the website does it.
      const from = given.next === null ? 0 : Number(given.next);
      const next = from + 50 < all.length ? String(from + 50) : null;
      return page(all.slice(from, from + 50), next);
    }
    if (name !== 'some') return source.list(name, given);
    if (given.board === 'b1') isAgain = true;
    const from = Number(given.from);
    const answer = part(all.slice(from, from + 200), from);
    sent += 1;
    if (sent === after) all = change(all);
    return answer;
  };
  const { ask } = tasksIn({ ...source, list });
  const rows = (await ask('tasks', { show: 'open' })) as TaskRow[];
  return { ids: rows.map(({ id }) => id), all, isAgain };
}

test('nothing is missing and nothing is twice when tasks change between two parts', async () => {
  const without = (all: Row[], at: number) => all.toSpliced(at, 1);
  const again = task('again', 'l1');
  const changes: Record<string, (all: Row[]) => Row[]> = {
    added: (all) => [...all, task('new', 'l1')],
    'finished at the front': (all) => without(all, 3),
    'finished later on': (all) => without(all, 500),
    'opened again at the front': (all) => all.toSpliced(3, 0, again),
    'opened again later on': (all) => all.toSpliced(500, 0, again),
    'finished in front, opened again behind': (all) =>
      without(all, 3).toSpliced(500, 0, again),
    'finished behind, opened again in front': (all) =>
      without(all, 500).toSpliced(3, 0, again),
    'several finished': (all) => without(without(without(all, 700), 250), 0),
    'moved to another list': (all) =>
      all.with(3, { ...(all[3] as Row), fields: { ...all[3]?.fields, list: 'l2' } }),
  };
  for (const [name, change] of Object.entries(changes))
    for (const after of [1, 2, 3, 4, 5]) {
      const { ids, all } = await during(change, after);
      const about = `${name}, after part ${after}`;
      expect([about, new Set(ids).size]).toEqual([about, ids.length]);
      // What was open the whole time has to be there.
      const stayed = many(0, 950).filter(({ id }) =>
        all.some((one) => one.id === id)
      );
      const missing = stayed.filter(({ id }) => !ids.includes(id));
      expect([about, missing.map(({ id }) => id)]).toEqual([about, []]);
    }
  // One that shifts the others is really noticed.
  const noticed = await during((all) => without(all, 3), 1);
  expect(noticed.isAgain).toBe(true);
});

test('the first tasks are there before the last ones, and then all of them', async () => {
  const { source } = made();
  const rest = Promise.withResolvers<void>();
  const asked: string[] = [];
  const list: Source['list'] = async (name, given = {}) => {
    if (name !== 'some' || given.part !== 'open')
      return name === 'some' ? page([]) : source.list(name, given);
    const from = Number(given.from);
    asked.push(`${given.board} ${from}`);
    if (from > 0) await rest.promise;
    return part(many(from, Math.max(0, Math.min(200, 950 - from))), from);
  };
  let told = 0;
  const { ask } = tasksIn({ ...source, list }, Date.now, () => {
    told += 1;
  });
  expect(((await ask('tasks', { show: 'open' })) as TaskRow[]).length).toBe(200);
  expect(await ask('counts', {})).toEqual({
    ...{ open: 200, isPart: true, isLoading: true },
  });
  expect(told).toBeGreaterThan(0);
  const before = told;
  rest.resolve();
  await new Promise((go) => setTimeout(go, 20));
  expect(told).toBeGreaterThan(before);
  const rows = (await ask('tasks', { show: 'open' })) as TaskRow[];
  expect(new Set(rows.map(({ id }) => id)).size).toBe(950);
  expect(await ask('counts', {})).toEqual({ open: 950, done: 0 });
  // One, then four at once, and one more because the last was nearly full.
  expect(asked).toEqual([
    ...['null 0', 'null 199', 'null 398', 'null 597', 'null 796', 'null 995'],
  ]);
});

test('behind exactly one full part, four are asked for at once', async () => {
  const { source } = made();
  const asked: unknown[] = [];
  const list: Source['list'] = async (name, given = {}) => {
    if (name !== 'some' || given.part !== 'open')
      return name === 'some' ? page([]) : source.list(name, given);
    asked.push(given.from);
    const from = Number(given.from);
    return part(many(from, Math.max(0, Math.min(200, 200 - from))), from);
  };
  const { ask } = tasksIn({ ...source, list });
  expect(await ask('counts', {})).toEqual({ open: 200 });
  expect(asked).toEqual([0, 199, 398, 597, 796]);
});

test('a website that gives more at once is asked less often', async () => {
  // So many there are, so many come at once, and there it is asked.
  for (const [all, most, expected] of [
    [2_500, 1_000, [0, 999, 1_998]],
    [1_000, 1_000, [0]],
    [180, 1_000, [0]],
    [1_001, 1_000, [0, 999]],
    [1_200, 700, [0, 699]],
  ] as const) {
    const { source } = made();
    const asked: unknown[] = [];
    const list: Source['list'] = async (name, given = {}) => {
      if (name !== 'some' || given.part !== 'open')
        return name === 'some' ? page([]) : source.list(name, given);
      const from = Number(given.from);
      asked.push(from);
      const rows = many(from, Math.max(0, Math.min(most, all - from)));
      const end = from + rows.length;
      return page(rows, end < all ? String(end - 1) : null);
    };
    const { ask } = tasksIn({ ...source, list });
    expect(await ask('counts', {})).toEqual({ open: all });
    expect(asked).toEqual([...expected]);
  }
});

test('a website that gives more at once in the middle loses nothing', async () => {
  const { source } = made();
  let sent = 0;
  const list: Source['list'] = async (name, given = {}) => {
    if (given.part === 'completed' || given.part === 'closed' || given.board === 'b2')
      return page([]);
    if (name !== 'some') return source.list(name, given);
    const from = Number(given.from);
    sent += 1;
    // The new website is there after the first answer.
    if (sent === 1) return part(many(0, 200), 0);
    const rows = many(from, Math.max(0, Math.min(1_000, 1_500 - from)));
    const end = from + rows.length;
    return page(rows, end < 1_500 ? String(end - 1) : null);
  };
  const { ask } = tasksIn({ ...source, list });
  expect(await ask('counts', {})).toEqual({ open: 1_500 });
});

test('after a part that failed, the first ones are never called all', async () => {
  const { source } = made();
  const rest = Promise.withResolvers<void>();
  const list: Source['list'] = async (name, given = {}) => {
    if (name !== 'some' || given.part !== 'open')
      return name === 'some' ? page([]) : source.list(name, given);
    if (given.from === 0) return part(many(0, 200), 0);
    await rest.promise;
    return { is: 'closed', why: 'offline' };
  };
  const { ask } = tasksIn({ ...source, list }, Date.now, () => {});
  const shown = await ask('counts', {});
  // The page keeps this answer when the next one fails.
  expect(shown).toEqual({ open: 200, isPart: true, isLoading: true });
  const lists = (await ask('lists', {})) as List[];
  expect(lists.every(({ isPart }) => isPart === true)).toBe(true);
  rest.resolve();
  await new Promise((go) => setTimeout(go, 20));
  for (const name of ['counts', 'lists'])
    await expect(ask(name, {})).rejects.toBeInstanceOf(NotDone);
  await expect(ask('tasks', { show: 'open' })).rejects.toBeInstanceOf(NotDone);
});

test('an older answer on the screen is not replaced by the first part', async () => {
  const { source } = made();
  let told = 0;
  const parts = () => {
    told += 1;
  };
  const { ask } = tasksIn(source, Date.now, parts, true);
  const counts = await ask('counts', {});
  expect(counts).toEqual({ open: 3 });
  expect(told).toBe(0);
});

test('what moved between two parts is read again, entry after entry', async () => {
  const { source } = made();
  const list: Source['list'] = async (name, given = {}) => {
    if (name === 'some' && given.board !== 'b2' && given.part === 'open')
      return part(given.from === 0 ? many(0, 200) : many(700, 9), given.from);
    return source.list(name, given);
  };
  const { ask } = tasksIn({ ...source, list });
  expect(names(await ask('tasks', { show: 'open' }))).toEqual([
    ...['late', 'soon', 'plants'],
  ]);
});

test('a page that was closed asks for nothing more', async () => {
  const { asked, source, state } = made();
  state.isEndless = true;
  const { ask, stop } = tasksIn(source);
  const answer = ask('counts', {}).catch(() => 'nothing');
  stop();
  expect(await answer).toBe('nothing');
  expect(asked).toEqual(['some  open 0', 'boards', 'lists']);
});

test('a task comes in the form that this Mac has', async () => {
  const { ask } = tasksIn(made().source);
  const [late, soon] = (await ask('tasks', { show: 'open' })) as TaskRow[];
  expect(late).toMatchObject({
    ...{ priority: 'high', end: Date.parse('2026-12-29T10:00:00.000Z') },
    ...{ list: 'l1', completed: null, start: null },
  });
  // A word that this app doesn't know is no priority.
  expect(soon?.priority).toBeNull();
  const trash = await ask('taskTrash', {});
  expect(trash).toEqual({
    rows: [{ kind: 'task', id: 'old', name: 'old', deleted_at: 0 }],
    isPart: false,
  });
  const t = ((name: string) => name) as never;
  const words = { t, language: 'en' as const };
  expect(dueText({ completed: 0, end: null }, words, new Date())).toBe('');
});

test('what can not be read is a reason, and never an empty list', async () => {
  const { source, state } = made();
  const { ask } = tasksIn(source);
  const whyOf = (name: string, value = {}) =>
    ask(name, value).then(
      () => 'nothing',
      (error: NotDone) => error.why
    );
  for (const [why, said] of [
    ['offline', 'offline'],
    ['sign-in', 'sign-in'],
    ['no-access', 'no-access'],
    ['stopped', 'stopped'],
    ['damaged', 'failed'],
  ] as const) {
    state.closed = { is: 'closed', why };
    expect(await whyOf('tasks', { show: 'open' })).toBe(said);
    expect(await whyOf('counts')).toBe(said);
  }
  // It is asked again after that.
  state.closed = null;
  expect(await ask('counts', {})).toEqual({ open: 3 });
  // This version has no answer to anything that changes something.
  for (const name of ['add', 'change', 'done', 'remove', 'bringBack', 'at'])
    expect(await whyOf(name, { kind: 'task', id: 'late' })).toBe('not-allowed');
});

test('a place that was closed answers nothing any more', async () => {
  const close = addPlace('w one', tasksIn(made().source));
  expect(await ask<unknown>('w one', 'counts')).toEqual({ open: 3 });
  expect(await readTask('w one', 'gone')).toBeNull();
  expect(await readTask('w one', 'old')).toBeNull();
  expect((await readTask('w one', 'late'))?.name).toBe('late');
  close();
  expect(ask('w one', 'counts')).rejects.toBeInstanceOf(NotDone);
});

test('the sidebar has a group for each board, and offers no change', async () => {
  const lists = (await tasksIn(made().source).ask('lists', {})) as never;
  const t = ((name: string) => name) as never;
  const side = sideOf({ lists, at: 'open', isReadOnly: true }, { t });
  expect(side.create).toBeUndefined();
  expect(side.menus).toEqual({});
  expect(
    side.groups.map(({ text, rows }) => [text, rows.map(({ id }) => id)])
  ).toEqual([
    [undefined, ['open', 'done']],
    ['Work', ['l1']],
    ['Home', ['l3']],
    [undefined, ['trash']],
  ]);
  const here = sideOf({ lists: [], at: 'open' }, { t });
  expect(here.create?.id).toBe('add');
  expect(here.groups[1]?.rows.map(({ id }) => id)).toEqual(['new']);
});

test('once the page is closed, nothing that was read stays', async () => {
  const client = new QueryClient();
  const { source } = made();
  const close = openPlace(client, 'one', source);
  const rows = await client.fetchQuery(rowsQuery('one', 'open'));
  expect(rows.length).toBeGreaterThan(0);
  await client.fetchQuery(listsQuery('one'));
  // Another answer is still on its way when somebody signs out.
  const late = client.fetchQuery(rowsQuery('one', 'done')).catch(() => null);
  close();
  await late;
  expect(client.getQueryCache().getAll()).toEqual([]);
  await expect(ask('one', 'lists')).rejects.toThrow();
});

test('after a change of account, nothing of the person before is shown', async () => {
  const placeOf = (word: string): Read<Place> => ({
    is: 'here',
    value: { word, is: 'workspace', name: word },
  });
  const told: Here[] = [];
  const waiting: ((read: Read<Place>) => void)[] = [];
  let change = () => {};
  let clear: (reason?: 'account') => void = () => {};
  const end = followPlace(
    () => new Promise((resolve) => void waiting.push(resolve)),
    (here) => void told.push(here),
    {
      onChange(run) {
        change = run;
        return () => {};
      },
      onClear(run) {
        clear = run;
        return () => {};
      },
    }
  );
  const rest = () => new Promise((resolve) => setTimeout(resolve, 0));
  waiting[0]?.(placeOf('anna'));
  await rest();
  expect(told).toEqual([placeOf('anna')]);
  change();
  clear('account');
  // The page is empty at once, and a late answer for Anna doesn't fill it.
  expect(told.at(-1)).toBeNull();
  waiting[1]?.(placeOf('anna'));
  await rest();
  expect(told).toEqual([placeOf('anna'), null]);
  change();
  waiting[2]?.(placeOf('ben'));
  await rest();
  expect(told.at(-1)).toEqual(placeOf('ben'));
  change();
  end();
  waiting[3]?.(placeOf('ben'));
  await rest();
  expect(told).toHaveLength(3);
});
