import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  EARLIER,
  localLayout,
  type LayoutScope,
} from '../src/main/home/layout.ts';
import { cards, defaults } from '../src/shared/home-layout.ts';
import { first, setup, yes } from './home-layout-help.ts';

const HERE: LayoutScope = {
  ...{ person: '', workspace: '', session: 'M' },
  isHere: true,
};
const ids = (answer: { ok: boolean; value?: unknown }) => {
  assert.ok(answer.ok);
  const { layout } = answer.value as { layout: { id: string }[] | null };
  return layout?.map(({ id }) => id);
};

test('this Mac and an account take the same widgets and start with the same ones', async (t) => {
  const { read, save, switchTo } = setup(t);
  const usual = defaults().map(({ id }) => id);
  const all = cards.map((id) => ({ id, wide: id === 'week-ahead' }));
  // An account without a layout says so, and its page then shows the usual one.
  assert.equal(ids(await read()), undefined);
  assert.deepEqual(ids(await save('new', all)), [...cards]);
  switchTo(HERE);
  assert.deepEqual(ids(await read()), usual);
  assert.deepEqual(ids(await save('new', all)), [...cards]);
  assert.deepEqual(ids(await read()), [...cards]);
});

test('a layout from Dev 1011 is taken over on both sides, and its file is kept as it was', async (t) => {
  const { folder, keys, secrets, read, save, switchTo } = setup(t);
  /** The form that Dev 1011 writes, with made-up cards. */
  const put = async (owner: unknown[], layout: object[]) => {
    const hash = createHash('sha256')
      .update(JSON.stringify(owner))
      .digest('hex');
    const path = join(folder, 'home-layout-' + hash);
    const record = {
      ...{ owner: hash, version: 1, id: 'made-up', revision: 'r1011' },
      layout,
    };
    writeFileSync(path, await keys.encryptStringAsync(JSON.stringify(record)));
    return path;
  };
  const mine = [
    { id: 'week-ahead', wide: true },
    { id: 'tasks', wide: false },
    { id: 'day-line', wide: false },
  ];
  const theirs = [
    { id: 'garden', wide: true },
    { id: 'calendar', wide: false },
  ];
  const owners = [
    [HERE, ['local'], mine],
    [first, ['workspace', first.person, first.workspace], theirs],
  ] as const;
  for (const [scope, owner, layout] of owners) {
    const path = await put([...owner], [...layout]);
    const before = readFileSync(path, 'utf8');
    switchTo(scope);
    const shown = await read();
    assert.deepEqual(shown, {
      ok: true,
      value: { revision: 'r1011', layout },
    });
    // Looking changes nothing and leaves no copy.
    assert.equal(readFileSync(path, 'utf8'), before);
    assert.equal(existsSync(path + EARLIER), false);
    const next = await save('r1011', [...layout, { id: 'focus', wide: false }]);
    assert.ok(next.ok);
    assert.equal(readFileSync(path + EARLIER, 'utf8'), before);
    const { revision } = next.value as { revision: string };
    assert.ok((await save(revision, [])).ok);
    // Only the first save makes the copy, so it stays the one from 1011.
    assert.equal(readFileSync(path + EARLIER, 'utf8'), before);
    assert.deepEqual(ids(await read()), []);
    assert.deepEqual(JSON.parse(secrets.get(before)!).layout, layout);
  }
  switchTo(HERE);
  assert.deepEqual(ids(await read()), []);
});

test('the earlier page of this Mac keeps the cards that it cannot show', async (t) => {
  const { folder, keys, read, save, switchTo } = setup(t);
  switchTo(HERE);
  const all = ['recent', 'tasks', 'garden', 'week-ahead'];
  assert.ok(
    (
      await save(
        'new',
        all.map((id) => ({ id, wide: false }))
      )
    ).ok
  );
  const old = localLayout(folder, keys);
  const seen = await old('homeLayout', {}, yes);
  assert.deepEqual(ids(seen), ['tasks', 'week-ahead']);
  assert.ok(seen.ok);
  const { revision } = seen.value as { revision: string };
  const layout = [{ id: 'calendar', wide: true }];
  const saved = await old('customizeHome', { revision, layout }, yes);
  assert.deepEqual(ids(saved), ['calendar']);
  assert.deepEqual(ids(await read()), ['calendar', 'recent', 'garden']);
});

test('without its copy, the first save of the shared page changes nothing', async (t) => {
  const { folder, read, save, switchTo, keys } = setup(t);
  switchTo(HERE);
  const old = localLayout(folder, keys);
  const layout = [{ id: 'tasks', wide: true }];
  assert.ok((await old('customizeHome', { revision: 'new', layout }, yes)).ok);
  const [name] = readdirSync(folder);
  assert.ok(name);
  // Only the copy finds something in its way.
  const inTheWay = join(folder, `${name}${EARLIER}.partial`);
  mkdirSync(inTheWay);
  const now = await read();
  assert.ok(now.ok);
  const { revision } = now.value as { revision: string };
  assert.equal((await save(revision, [])).ok, false);
  rmdirSync(inTheWay);
  assert.deepEqual(ids(await read()), ['tasks']);
});
