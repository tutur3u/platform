import { afterAll, beforeEach, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyEntry } from '../src/ui/routes/cms/model';

const sent: { name: string; value: unknown }[] = [];
let answer: unknown;
const call = async (name: string, value: unknown) => {
  sent.push({ name, value });
  return typeof answer === 'function' ? answer(name, value) : answer;
};
const before = globalThis.window;
afterAll(() => {
  globalThis.window = before;
});
const { addOne, bringBack, changeOne, NotDone, readOne, removeOne } =
  await import('../src/ui/routes/cms/calls');
const { keeper, maker } = await import('../src/ui/routes/cms/keeper');
const { oneAtATime } = await import('../src/ui/routes/cms/once');
const { isDirty, openSheet, saveAll } =
  await import('../src/ui/routes/cms/sheet');

const draft = { ...emptyEntry(), title: 'Moon tea' };
const kept = {
  id: 'e',
  parent: 's',
  changed_at: 7,
  deleted_at: null,
  title: draft.title,
  position: 0,
  archived: 0,
};
beforeEach(() => {
  globalThis.window = { tuturuuu: { call } } as never;
  sent.length = 0;
  answer = { ok: true, value: kept };
});

test('a new draft goes to the store of this Mac with exactly its five fields', async () => {
  expect(await addOne('cms-entry', draft, 's', 'e')).toEqual({
    id: 'e',
    changed_at: 7,
  });
  expect(sent).toEqual([
    {
      name: 'add',
      value: {
        kind: 'cms-entry',
        id: 'e',
        fields: { ...draft, parent: 's', position: 0, archived: 0 },
      },
    },
  ]);
});

test('a change names the state it was made from, so it never replaces one it has not seen', async () => {
  await changeOne('cms-entry', 'e', draft, 7);
  expect(sent).toEqual([
    {
      name: 'changeSeen',
      value: { kind: 'cms-entry', id: 'e', seen: 7, fields: draft },
    },
  ]);
  answer = { ok: false, why: 'changed' };
  const refused = await changeOne('cms-entry', 'e', draft, 6).catch(
    (error: unknown) => error
  );
  expect(refused).toBeInstanceOf(NotDone);
  expect((refused as InstanceType<typeof NotDone>).why).toBe('changed');
});

test('the content is kept as text, and opened when it is read', async () => {
  answer = {
    ok: true,
    value: { ...kept, content: JSON.stringify(draft.content) },
  };
  expect((await readOne('cms-entry', 'e'))?.content).toEqual(draft.content);
});

test('what is gone is null, not an empty draft', async () => {
  answer = { ok: true, value: null };
  expect(await readOne('cms-entry', 'e')).toBeNull();
});

test('what is in the trash is gone, for reading and for saving', async () => {
  answer = {
    ok: true,
    value: { ...kept, content: JSON.stringify(draft.content), deleted_at: 9 },
  };
  expect(await readOne('cms-entry', 'e')).toBeNull();
  const why = async (field: string) => {
    answer = { ok: false, why: 'not-allowed', field };
    return (
      (await changeOne('cms-entry', 'e', draft, 7).catch(
        (error: unknown) => error
      )) as InstanceType<typeof NotDone>
    ).why;
  };
  expect(await why('id')).toBe('gone');
  expect(await why('parent')).toBe('gone');
  expect(await why('content')).toBe('not-allowed');
});

/** A small store: `lost` keeps what it is told, but its answer doesn't arrive; `locked` does nothing at all. */
function store() {
  const all = new Map<string, Record<string, unknown>>();
  let time = 0;
  const at = {
    mode: 'open' as
      | 'open'
      | 'lost'
      | 'locked'
      | 'full'
      | 'disk-full'
      | 'keychain',
  };
  answer = (
    name: string,
    value: { id: string; seen: number; fields: Record<string, unknown> }
  ) => {
    if (at.mode === 'locked') return { ok: false, why: 'failed' };
    const before = all.get(value.id);
    if (name === 'read') return { ok: true, value: before ?? null };
    if (name === 'remove' || name === 'bringBack') {
      all.set(value.id, {
        ...before,
        deleted_at: name === 'remove' ? 9 : null,
      });
      return { ok: true, value: 0 };
    }
    if (['full', 'disk-full', 'keychain'].includes(at.mode))
      return { ok: false, why: at.mode };
    if (before && before.deleted_at !== null)
      return { ok: false, why: 'not-allowed', field: 'id' };
    if (name === 'changeSeen' && before?.changed_at !== value.seen)
      return { ok: false, why: 'changed' };
    // Like the app: an ID that is there already adds nothing.
    if (name === 'changeSeen' || !before) {
      const { content, ...fields } = value.fields;
      all.set(value.id, {
        ...before,
        ...fields,
        id: value.id,
        content: JSON.stringify(content),
        deleted_at: null,
        changed_at: ++time,
      });
    }
    return at.mode === 'lost'
      ? { ok: false, why: 'unknown' }
      : {
          ok: true,
          value: { id: value.id, changed_at: all.get(value.id)!.changed_at },
        };
  };
  return { all, at, titles: () => [...all.values()].map(({ title }) => title) };
}
const named = (title: string) => ({ ...draft, title });
const whyOf = (saving: Promise<unknown>) =>
  saving.then(
    () => 'saved',
    (error: InstanceType<typeof NotDone>) => error.why
  );

test('a new draft whose answer was lost is not made twice, and what was typed since is still saved', async () => {
  const { at, titles } = store();
  const keep = keeper('cms-entry', 's');
  at.mode = 'lost';
  expect(await whyOf(keep.save(draft))).toBe('unknown');
  at.mode = 'locked';
  expect(await whyOf(keep.save(named('Sun tea')))).toBe('failed');
  at.mode = 'open';
  const found = await keep.save(named('Sun tea'));
  // It says which text is kept, so the page knows that the newer one still waits.
  expect(found.draft.title).toBe('Moon tea');
  await keep.save(named('Sun tea'), found.id, found.changed_at);
  expect(titles()).toEqual(['Sun tea']);
});

test('a draft that was not kept is made once, and the next new one is another', async () => {
  const { all, at, titles } = store();
  const keep = keeper('cms-entry', 's');
  at.mode = 'locked';
  expect(await whyOf(keep.save(draft))).toBe('failed');
  at.mode = 'open';
  const { id } = await keep.save(named('Sun tea'));
  expect(titles()).toEqual(['Sun tea']);
  expect((await keep.save(draft)).id).not.toBe(id);
  expect(all.size).toBe(2);
});

test("an own change whose answer was lost is not somebody else's", async () => {
  const { at, titles } = store();
  const keep = keeper('cms-entry', 's');
  const first = await keep.save(draft);
  at.mode = 'lost';
  expect(
    await whyOf(keep.save(named('Sun tea'), first.id, first.changed_at))
  ).toBe('unknown');
  at.mode = 'open';
  const own = await keep.save(named('Star tea'), first.id, first.changed_at);
  expect(own.draft.title).toBe('Sun tea');
  await keep.save(named('Star tea'), own.id, own.changed_at);
  expect(titles()).toEqual(['Star tea']);
});

test('what another window wrote meanwhile is never replaced, also after a lost answer', async () => {
  const { all, at, titles } = store();
  const keep = keeper('cms-entry', 's');
  at.mode = 'lost';
  expect(await whyOf(keep.save(draft))).toBe('unknown');
  at.mode = 'open';
  const [id] = all.keys();
  await changeOne('cms-entry', id!, named('Theirs'), 1);
  const found = await keep.save(named('Sun tea'));
  expect(
    await whyOf(keep.save(named('Sun tea'), found.id, found.changed_at))
  ).toBe('changed');
  at.mode = 'locked';
  expect(await whyOf(keep.save(named('Sun tea'), found.id, 2))).toBe('failed');
  at.mode = 'open';
  await changeOne('cms-entry', id!, named('Theirs again'), 2);
  expect(await whyOf(keep.save(named('Sun tea'), found.id, 2))).toBe('changed');
  expect(titles()).toEqual(['Theirs again']);
});

/** Content that is open and was saved once, as the page has it. */
async function opened() {
  const kept = store();
  const told = { saved: 0 };
  const { id } = await keeper('cms-entry', 's').save(draft);
  const first = await readOne('cms-entry', id);
  const sheet = openSheet(
    {
      kind: 'cms-entry',
      first: first!,
      blank: emptyEntry(),
      parent: 's',
      ready: () => true,
    },
    { change() {}, saved: () => (told.saved += 1) }
  );
  const type = (body: string) =>
    sheet.edit((before) => ({
      ...before,
      content: { ...before.content, body },
    }));
  const there = async () => (await readOne('cms-entry', id))?.content.body;
  const erase = () => sheet.remove((which) => removeOne('cms-entry', which));
  return { ...kept, id, sheet, type, there, erase, told };
}

test('deleting right after typing: "Undo" brings the last words back', async () => {
  const { id, sheet, type, there, erase } = await opened();
  type('the last words');
  expect(await erase()).toBe(true);
  expect(await there()).toBeUndefined();
  await bringBack('cms-entry', id);
  expect(await there()).toBe('the last words');
  expect(sheet.waits()).toBe(false);
});

test('text that was refused is not deleted: it stays, and so does what is kept', async () => {
  for (const mode of ['full', 'locked'] as const) {
    const { at, sheet, type, there, erase } = await opened();
    at.mode = mode;
    type('refused');
    expect(await sheet.flush()).toBe(false);
    type('refused, and more');
    expect(await erase()).toBe(false);
    at.mode = 'open';
    expect(await there()).toBe('');
    expect(sheet.now().draft.content.body).toBe('refused, and more');
  }
});

test('a save that failed for want of room is tried again when the app asks, but not by itself', async () => {
  for (const mode of ['full', 'disk-full', 'keychain'] as const) {
    const { at, sheet, type, there } = await opened();
    const sheets = new Map([[1, sheet]]);
    at.mode = mode;
    type('kept back');
    expect(await saveAll(sheets)).toBe(1);
    sent.length = 0;
    expect(await sheet.autosave()).toBe(false);
    expect(sent).toEqual([]);
    // Still no room: it asks once, and the answer is no again.
    expect(await saveAll(sheets)).toBe(1);
    expect(sent.map(({ name }) => name)).toEqual(['changeSeen']);
    expect(sheet.now().failure?.why).toBe(mode);
    at.mode = 'open';
    expect(await saveAll(sheets)).toBeUndefined();
    expect(await there()).toBe('kept back');
    expect(sheet.now().failure).toBeUndefined();
  }
});

test('without room nothing says that it is saved, the text stays, and later the newest one is written once', async () => {
  for (const mode of ['full', 'disk-full', 'keychain'] as const) {
    const { at, sheet, type, there, told } = await opened();
    const sheets = new Map([[1, sheet]]);
    const before = await there();
    const shown = () => sheet.now().draft.content.body;
    at.mode = mode;
    for (const text of ['first words', 'the newest words']) {
      type(text);
      expect(await sheet.autosave()).toBe(false);
      expect(await saveAll(sheets)).toBe(1);
      // The page says "Saved" only when this is false.
      expect(isDirty(sheet.now())).toBe(true);
      expect(sheet.now().failure?.why).toBe(mode);
      expect(told.saved).toBe(0);
      expect(shown()).toBe(text);
      expect(await there()).toBe(before);
    }
    at.mode = 'open';
    sent.length = 0;
    expect(await saveAll(sheets)).toBeUndefined();
    expect(sent.filter(({ name }) => name === 'changeSeen')).toHaveLength(1);
    expect(await there()).toBe('the newest words');
    expect(shown()).toBe('the newest words');
    expect(isDirty(sheet.now())).toBe(false);
    expect(told.saved).toBe(1);
    // And once only, however often it is asked after that.
    expect(await saveAll(sheets)).toBeUndefined();
    expect(await sheet.autosave()).toBe(true);
    expect(sent.filter(({ name }) => name === 'changeSeen')).toHaveLength(1);
  }
});

test('what only a person can decide is not tried again', async () => {
  const { id, sheet, type, there } = await opened();
  await changeOne(
    'cms-entry',
    id,
    { ...draft, content: { ...draft.content, body: 'theirs' } },
    sheet.now().seen
  );
  type('mine');
  expect(await sheet.flush()).toBe(false);
  sent.length = 0;
  expect(await sheet.flush()).toBe(false);
  expect(sent).toEqual([]);
  expect(await there()).toBe('theirs');
});

test('after a change in another window, the bin takes neither text away', async () => {
  const { id, sheet, type, there, erase } = await opened();
  await changeOne(
    'cms-entry',
    id,
    { ...draft, content: { ...draft.content, body: 'theirs' } },
    sheet.now().seen
  );
  type('mine');
  expect(await erase()).toBe(false);
  expect(sheet.now().failure?.why).toBe('changed');
  expect([await there(), sheet.now().draft.content.body]).toEqual([
    'theirs',
    'mine',
  ]);
});

test('nothing is typed into what is just being deleted, but again when that fails', async () => {
  const { sheet, type } = await opened();
  const failing = sheet.remove(async () => {
    type('too late');
    throw new NotDone('failed');
  });
  expect(await whyOf(failing)).toBe('failed');
  expect(sheet.now().draft.content.body).toBe('');
  type('goes on');
  expect(sheet.now().draft.content.body).toBe('goes on');
});

test('three saves at once write once', async () => {
  const { sheet, type } = await opened();
  type('once');
  sent.length = 0;
  expect(
    await Promise.all([sheet.flush(), sheet.flush(), sheet.flush()])
  ).toEqual([true, true, true]);
  expect(sent.map(({ name }) => name)).toEqual(['changeSeen']);
});

const sectionNamed = (title: string) => ({
  title,
  content: {
    format: 1 as const,
    slug: '',
    type: 'pages',
    description: '',
    body: true,
    fields: [],
  },
});

test('a new section never changes one from a dialog that was closed', async () => {
  const { at, titles } = store();
  const sections = maker();
  at.mode = 'lost';
  expect(await whyOf(sections.make(sectionNamed('A')))).toBe('unknown');
  sections.giveUp();
  at.mode = 'open';
  await sections.make(sectionNamed('B'));
  expect(titles()).toEqual(['A', 'B']);
});

test('closed while it is still being made: the next one is another section, and nothing is said', async () => {
  const { at, titles } = store();
  const sections = maker();
  at.mode = 'lost';
  const making = sections.make(sectionNamed('A'));
  sections.giveUp();
  expect(await making).toBeNull();
  at.mode = 'open';
  await sections.make(sectionNamed('B'));
  expect(titles()).toEqual(['A', 'B']);
});

test('tried again in the same dialog, a section is made once, with its last name', async () => {
  const { at, titles } = store();
  const sections = maker();
  at.mode = 'lost';
  expect(await whyOf(sections.make(sectionNamed('A')))).toBe('unknown');
  at.mode = 'open';
  await sections.make(sectionNamed('B'));
  expect(titles()).toEqual(['B']);
});

test('two lost answers, only the second was kept, then the first text again: the screen is what is kept', async () => {
  const { at, sheet, type, there } = await opened();
  type('first');
  await sheet.flush();
  // The first of the two did nothing, the second is kept, and neither is answered.
  at.mode = 'locked';
  type('second');
  expect(await sheet.flush()).toBe(false);
  at.mode = 'lost';
  type('third');
  expect(await sheet.flush()).toBe(false);
  expect(await there()).toBe('third');
  type('first');
  // Nobody may read "Saved" now, and the page may not be left.
  expect([isDirty(sheet.now()), sheet.waits()]).toEqual([true, true]);
  at.mode = 'open';
  expect(await sheet.flush()).toBe(true);
  expect([
    await there(),
    sheet.now().draft.content.body,
    isDirty(sheet.now()),
  ]).toEqual(['first', 'first', false]);
});

test('discarded after a lost answer: what is kept is shown, and the text stays while nobody can look', async () => {
  const { at, sheet, type, there } = await opened();
  at.mode = 'lost';
  type('newer');
  await sheet.flush();
  type('newer still');
  at.mode = 'locked';
  const before = answer;
  answer = () => ({ ok: false, why: 'failed' });
  await sheet.discard();
  expect([sheet.now().draft.content.body, isDirty(sheet.now())]).toEqual([
    'newer still',
    true,
  ]);
  answer = before;
  at.mode = 'open';
  expect(await sheet.discard()).toBe(true);
  expect([
    await there(),
    sheet.now().draft.content.body,
    isDirty(sheet.now()),
  ]).toEqual(['newer', 'newer', false]);
  type('goes on');
  expect(await sheet.flush()).toBe(true);
});

test('discarded after a lost answer, but it is in the trash: there is nothing left to show', async () => {
  const { at, id, sheet, type } = await opened();
  at.mode = 'lost';
  type('newer');
  await sheet.flush();
  at.mode = 'open';
  await removeOne('cms-entry', id);
  expect(await sheet.discard()).toBe(false);
});

test('a new draft that was cleared after a lost answer is found again and not left behind unseen', async () => {
  const { at, titles } = store();
  const sheet = openSheet(
    {
      kind: 'cms-entry',
      blank: emptyEntry(),
      parent: 's',
      ready: (one, id) => id !== undefined || one.title !== '',
    },
    { change() {}, saved() {} }
  );
  at.mode = 'lost';
  sheet.edit((before) => ({ ...before, title: 'Sun tea' }));
  expect(await sheet.flush()).toBe(false);
  sheet.edit((before) => ({ ...before, title: '' }));
  at.mode = 'open';
  expect(await sheet.flush()).toBe(true);
  expect([sheet.now().id !== undefined, titles()]).toEqual([true, ['']]);
});

test('two lost answers in the dialog still make one section', async () => {
  const { at, titles } = store();
  const sections = maker();
  at.mode = 'lost';
  expect(await whyOf(sections.make(sectionNamed('A')))).toBe('unknown');
  expect(await whyOf(sections.make(sectionNamed('B')))).toBe('unknown');
  at.mode = 'open';
  await sections.make(sectionNamed('C'));
  expect(titles()).toEqual(['C']);
});

test('a number that is not clear keeps the page open, while all the rest is saved', async () => {
  const { sheet, type, there, erase } = await opened();
  sheet.hold('price', true);
  type('beside it');
  expect(await sheet.flush()).toBe(false);
  expect([
    await there(),
    isDirty(sheet.now()),
    sheet.waits(),
    sheet.canFinish(),
  ]).toEqual(['beside it', false, true, false]);
  expect(await erase()).toBe(false);
  expect(await there()).toBe('beside it');
  await sheet.discard();
  expect([sheet.waits(), await sheet.flush()]).toEqual([false, true]);
  sheet.hold('price', true);
  sheet.hold('price', false);
  expect(sheet.canFinish()).toBe(true);
});

const priceIn = (one: { content: unknown }) =>
  (one.content as { profile_data: { price?: number } }).profile_data.price;
/** One piece of content with a price of 200000 that somebody types over. */
async function priced() {
  const one = await opened();
  const { all, id, sheet } = one;
  const at = (value?: number) => (before: typeof draft) => ({
    ...before,
    content: {
      ...before.content,
      profile_data: value === undefined ? {} : { price: value },
    },
  });
  sheet.edit(at(200_000));
  await sheet.flush();
  return {
    ...one,
    price: () => priceIn(sheet.now().draft),
    kept: () => {
      const { content } = all.get(id) as { content: unknown };
      return priceIn({
        content: typeof content === 'string' ? JSON.parse(content) : content,
      });
    },
    digits(value?: number, before: number | undefined = 200_000) {
      sheet.type('price', at(before));
      sheet.edit(at(value));
    },
    left: () => sheet.type('price'),
  };
}

test('a pause in the middle of a number saves all the rest, and the number when its field is left', async () => {
  const { sheet, type, there, kept, digits, left } = await priced();
  type('beside it');
  digits(150);
  expect(await sheet.autosave()).toBe(true);
  expect([await there(), kept(), sheet.onlyTyping()]).toEqual([
    'beside it',
    200_000,
    true,
  ]);
  expect([isDirty(sheet.now()), sheet.waits()]).toEqual([true, true]);
  digits(150_000);
  left();
  expect(sheet.onlyTyping()).toBe(false);
  expect(await sheet.autosave()).toBe(true);
  expect([kept(), isDirty(sheet.now())]).toEqual([150_000, false]);
  // Leaving the page or closing the app takes the number as it stands.
  digits(12, 150_000);
  expect(await sheet.flush()).toBe(true);
  expect(kept()).toBe(12);
});

test('first digits that were saved on closing never win over the number from before', async () => {
  for (const mode of ['full', 'locked'] as const) {
    const { at, sheet, kept, price, digits, left } = await priced();
    digits(150);
    await sheet.flush();
    expect(kept()).toBe(150);
    // The last key made it unclear, so the number from before is put back, and that save fails.
    digits(200_000);
    sheet.hold('price', true);
    left();
    at.mode = mode;
    expect(await sheet.flush()).toBe(false);
    at.mode = 'open';
    expect(await sheet.discard()).toBe(true);
    expect(price()).toBe(200_000);
    // And once more, when this save fails as well.
    at.mode = 'full';
    await sheet.flush();
    if (isDirty(sheet.now())) await sheet.discard();
    expect(price()).toBe(200_000);
    at.mode = 'open';
    await sheet.retry();
    expect(kept()).toBe(200_000);
  }
});

test('discarding goes back to a number that was finished, and only that far', async () => {
  const { at, sheet, type, kept, price, digits, left } = await priced();
  digits(5);
  left();
  await sheet.flush();
  type('refused');
  at.mode = 'full';
  await sheet.flush();
  await sheet.discard();
  expect([price(), kept(), isDirty(sheet.now())]).toEqual([5, 5, false]);
  // Two finished numbers that were both refused: the kept one is the way back.
  digits(6, 5);
  left();
  await sheet.flush();
  digits(7, 6);
  left();
  await sheet.flush();
  await sheet.discard();
  expect([price(), isDirty(sheet.now())]).toEqual([5, false]);
});

test('discarding after a lost answer never puts an old number over one that somebody else wrote', async () => {
  for (const isOther of [true, false]) {
    const { all, at, id, sheet, kept, price, digits, left } = await priced();
    digits(6);
    left();
    at.mode = 'lost';
    expect(await sheet.flush()).toBe(false);
    at.mode = 'open';
    if (isOther) {
      const { changed_at } = all.get(id) as { changed_at: number };
      const theirs = { ...draft.content, profile_data: { price: 9 } };
      await changeOne(
        'cms-entry',
        id,
        { ...draft, content: theirs },
        changed_at
      );
    }
    expect(await sheet.discard()).toBe(true);
    const wanted = isOther ? 9 : 200_000;
    expect([price(), isDirty(sheet.now())]).toEqual([wanted, !isOther]);
    expect(await sheet.flush()).toBe(true);
    expect(kept()).toBe(wanted);
  }
});

test('only a sheet that nothing holds back may be left to save itself', async () => {
  const { at, sheet, type } = await opened();
  type('goes on');
  expect(sheet.canFinish()).toBe(true);
  at.mode = 'full';
  await sheet.flush();
  expect(sheet.canFinish()).toBe(false);
});

test('the message that offers to discard a number is only for a number, never for words that wait too', async () => {
  const { at, sheet, type } = await opened();
  sheet.hold('price', true);
  expect(sheet.onlyHeld()).toBe(true);
  at.mode = 'full';
  type('not saved');
  expect(await sheet.flush()).toBe(false);
  expect(sheet.onlyHeld()).toBe(false);
});

test('leaving asks again until nothing waits, also for a sheet that was opened meanwhile', async () => {
  const one = await opened();
  const two = openSheet(
    { kind: 'cms-entry', blank: emptyEntry(), parent: 's', ready: () => true },
    { change() {}, saved() {} }
  );
  const sheets = new Map([[1, one.sheet]]);
  one.type('first');
  const leaving = saveAll(sheets);
  sheets.set(2, two);
  two.edit(() => named('Opened meanwhile'));
  expect(await leaving).toBeUndefined();
  expect([one.sheet.waits(), two.waits(), one.titles()]).toEqual([
    false,
    false,
    ['Moon tea', 'Opened meanwhile'],
  ]);
  one.at.mode = 'full';
  two.edit(() => named('Refused'));
  expect(await saveAll(sheets)).toBe(2);
});

test('typed in the quick one while the slow one still saves: leaving waits for those words too', async () => {
  const slow = await opened();
  const quick = openSheet(
    { kind: 'cms-entry', blank: emptyEntry(), parent: 's', ready: () => true },
    { change() {}, saved() {} }
  );
  const right = answer as (name: string, value: unknown) => unknown;
  let finish = () => {};
  const waiting = new Promise<void>((done) => {
    finish = done;
  });
  answer = async (name: string, value: { id: string }) => {
    if (name === 'changeSeen' && value.id === slow.id) await waiting;
    return right(name, value);
  };
  slow.type('slow');
  quick.edit(() => named('Quick'));
  const leaving = saveAll(
    new Map([
      [1, slow.sheet],
      [2, quick],
    ])
  );
  while (quick.waits()) await new Promise((done) => setTimeout(done, 1));
  quick.edit(() => named('Quick, and more'));
  finish();
  expect(await leaving).toBeUndefined();
  expect(slow.titles()).toEqual(['Moon tea', 'Quick, and more']);
});

test('the section was deleted with the text: brought back, the typed words go on from there', async () => {
  const { all, id, sheet, type, there } = await opened();
  await removeOne('cms-entry', id);
  type('still here');
  expect(await sheet.flush()).toBe(false);
  expect(sheet.now().failure?.why).toBe('gone');
  // Nobody brought it back yet.
  expect(await sheet.resume()).toBe(false);
  expect(sheet.now().draft.content.body).toBe('still here');
  // The way back counts as a change of its own.
  await bringBack('cms-entry', id);
  all.set(id, { ...all.get(id), changed_at: 50 });
  expect(await sheet.resume()).toBe(true);
  expect(await there()).toBe('still here');
});

test('brought back with a text from somebody else, nothing is replaced', async () => {
  const { all, id, sheet, type, there } = await opened();
  await removeOne('cms-entry', id);
  type('mine');
  await sheet.flush();
  await bringBack('cms-entry', id);
  await changeOne(
    'cms-entry',
    id,
    { ...draft, content: { ...draft.content, body: 'theirs' } },
    all.get(id)!.changed_at as number
  );
  expect(await sheet.resume()).toBe(false);
  expect([sheet.now().failure?.why, await there()]).toEqual([
    'changed',
    'theirs',
  ]);
});

test('one reading at a time, and one more for all who asked meanwhile, also when it fails', async () => {
  let running = 0;
  let most = 0;
  let count = 0;
  const ask = oneAtATime(async () => {
    count++;
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 5));
    running--;
    if (count === 1) throw new Error('locked');
  });
  const first = ask();
  for (let turn = 0; turn < 5; turn++) void ask();
  await first;
  expect([count, most]).toEqual([2, 1]);
  // The very moment it ends is not missed either.
  await ask().then(() => ask());
  expect([count, most]).toEqual([4, 1]);
});

test('the page asks for its seven calls and its two kinds, and in one file only', () => {
  const folder = join(import.meta.dir, '../src/ui/routes/cms');
  const texts = readdirSync(folder).map((name) => ({
    name,
    text: readFileSync(join(folder, name), 'utf8'),
  }));
  // Whoever can reach the app: `call` in calls.ts, and in index.tsx the two that only listen.
  const reach = texts
    .filter(({ text }) => /this-mac'|window\.tuturuuu/.test(text))
    .map(({ name, text }) => [
      name,
      /import \{ ([^}]*) \} from '\.\.\/\.\.\/this-mac'/.exec(text)?.[1],
    ]);
  expect(reach.sort()).toEqual([
    ['calls.ts', 'call'],
    ['index.tsx', 'onChange, onSave'],
  ]);
  const calls = texts.find(({ name }) => name === 'calls.ts')!.text;
  expect(calls.match(/(?<![\w.])call\(/g)).toHaveLength(1);
  const names = [...calls.matchAll(/(?<!\w)ask<.*?>\(\s*'(\w+)'/g)].map(
    ([, name]) => name
  );
  expect(names).toHaveLength(calls.match(/(?<![\w])ask</g)!.length - 1);
  expect(names.sort()).toEqual([
    'add',
    'bringBack',
    'changeSeen',
    'cmsCollections',
    'cmsEntries',
    'read',
    'remove',
  ]);
  expect(calls).toContain("export type Kind = 'cms-collection' | 'cms-entry';");
});
