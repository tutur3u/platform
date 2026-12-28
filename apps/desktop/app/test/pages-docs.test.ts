import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  type Draft,
  NotKept,
  Saver,
  type Why,
} from '../pages/src/ui/office/saver.ts';
import { type Leaf, treeOf } from '../pages/src/ui/routes/docs/tree.ts';
import { type AppActions, createCalls } from '../src/main/this-mac/calls.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, written } from './this-mac-help.ts';

/** As the page sends it. */
const text = (words: string) => JSON.stringify(written(words));

/** What the Docs page asks for, answered by a real store on a disk. */
async function aStore(t: TestContext) {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed: (error) => mac.warnings.push(error),
  });
  t.after(() => thisMac.close());
  let time = 0;
  const call = createCalls(thisMac, {} as AppActions, () => (time += 1000));
  const ask = async (name: string, value: object = {}) => {
    const answer = await call(name, value);
    if (answer.ok) return answer.value as any;
    const { why, field } = answer as { why: Why; field?: string };
    throw new NotKept(why, field);
  };
  const add = async (title: string, parent: string | null = null) => {
    const content = text(title);
    const fields = { title, content, parent, position: 0, archived: 0 };
    return (await ask('add', { kind: 'doc', fields })).id as string;
  };
  const read = (id: string) => ask('read', { kind: 'doc', id });
  const move = (id: string, parent: string | null, seen: number) =>
    ask('changeSeen', { kind: 'doc', id, fields: { parent }, seen });
  /** One open window with this document in it. */
  const open = async (id: string) => {
    const { title, content, changed_at } = await read(id);
    const draft: Draft<string> = { title, content };
    const same = (a: string, b: string) => a === b;
    return new Saver<string>(
      {
        same,
        alike: (a, b) => a.title === b.title && a.content === b.content,
        isBlank: () => false,
        add: () => assert.fail('nothing new is added here'),
        change: async (which, fields, seen) => {
          const value = { kind: 'doc', id: which, fields, seen };
          return (await ask('changeSeen', value)).changed_at;
        },
        read: async (which) => {
          const row = await read(which);
          return {
            seen: row.changed_at,
            draft: { title: row.title, content: row.content },
          };
        },
      },
      draft,
      { id, seen: changed_at }
    );
  };
  const list = (): Promise<Leaf[]> => ask('docs');
  return { ask, add, read, move, open, list };
}
const refusedAt = (field: string) => (error: unknown) =>
  error instanceof NotKept &&
  error.why === 'not-allowed' &&
  error.field === field;
const hasChanged = (error: unknown) =>
  error instanceof NotKept && error.why === 'changed';

test('a page moved in one window and written in another keeps both', async (t) => {
  const { add, read, move, open } = await aStore(t);
  const top = await add('Top');
  const page = await add('Page', top);
  const one = await open(page);
  const { changed_at: seen } = await read(page);
  await move(page, null, seen);
  one.edit({ content: text('mine') });
  assert.equal(await one.flush(), true);
  const { parent, content } = await read(page);
  assert.equal(parent, null);
  assert.equal(content, text('mine'));
  // The other way round: a list that is out of date moves nothing.
  await assert.rejects(move(page, top, seen), hasChanged);
  assert.equal((await read(page)).parent, null);
  assert.equal((await read(page)).content, text('mine'));
});

test('a page written in two windows is never written over', async (t) => {
  const { add, read, open } = await aStore(t);
  const page = await add('Page');
  const [one, two] = [await open(page), await open(page)];
  two.edit({ content: text('theirs') });
  assert.equal(await two.flush(), true);
  one.edit({ content: text('mine') });
  assert.equal(await one.flush(), false);
  assert.equal(one.get().failure?.why, 'changed');
  assert.equal(one.get().draft.content, text('mine'));
  assert.equal((await read(page)).content, text('theirs'));
});

test('a page goes neither into itself nor into a page below it', async (t) => {
  const { add, read, move } = await aStore(t);
  const top = await add('Top');
  const middle = await add('Middle', top);
  const low = await add('Low', middle);
  const other = await add('Other');
  const { changed_at: seen } = await read(top);
  for (const into of [top, middle, low])
    await assert.rejects(move(top, into, seen), refusedAt('parent'));
  assert.equal((await read(top)).parent, null);
  await move(top, other, seen);
  assert.equal((await read(top)).parent, other);
});

test('pages go into the trash together, and none is out of reach afterwards', async (t) => {
  const { ask, add, list } = await aStore(t);
  const top = await add('Top');
  const early = await add('Early', top);
  const middle = await add('Middle', top);
  const low = await add('Low', middle);
  const other = await add('Other');
  const value = (id: string) => ({ kind: 'doc', id });
  /** What the list shows once everything in it is unfolded, with its level. */
  const shown = async () => {
    const rows = await list();
    const all = new Set(rows.map(({ id }) => id));
    const leaves = treeOf(rows, all);
    assert.deepEqual(new Set(leaves.map(({ id }) => id)), all);
    return Object.fromEntries(leaves.map(({ id, level }) => [id, level]));
  };
  const whole = { [top]: 0, [early]: 1, [middle]: 1, [low]: 2, [other]: 0 };
  assert.deepEqual(await shown(), whole);

  // The page says this number: how many went along.
  assert.equal(await ask('remove', value(early)), 0);
  assert.equal(await ask('remove', value(top)), 2);
  assert.deepEqual(await shown(), { [other]: 0 });
  await ask('bringBack', value(top));
  assert.deepEqual(await shown(), {
    [top]: 0,
    [middle]: 1,
    [low]: 2,
    [other]: 0,
  });

  // One that comes back without the page it lay in stands at the top.
  await ask('remove', value(top));
  await ask('bringBack', value(middle));
  assert.deepEqual(await shown(), { [middle]: 0, [low]: 1, [other]: 0 });
  await ask('bringBack', value(top));
  assert.deepEqual(await shown(), {
    [top]: 0,
    [middle]: 0,
    [low]: 1,
    [other]: 0,
  });
});
