import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { earlierLayout } from '../src/main/habits/table.ts';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  layoutTable,
  localLayout,
  type LayoutScope,
} from '../src/main/home/layout.ts';
import { openLayout } from '../src/main/home/open-layout.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import {
  checkedLayout,
  defaults,
  localCards,
  move,
  readLayout,
  spans,
} from '../src/shared/home-layout.ts';

const yes = () => true;
const chosen = [{ id: 'tasks', wide: true }];
const first = { person: 'A', workspace: 'W', session: 'S' };
function setup(t: test.TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'home-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // A stand-in for the Keychain. Only the fake has the mapping, never the file.
  const secrets = new Map<string, string>();
  const keys = {
    async encryptStringAsync(text: string) {
      const token = String(secrets.size + 1);
      secrets.set(token, text);
      return Buffer.from(token);
    },
    async decryptStringAsync(token: Buffer) {
      const result = secrets.get(token.toString());
      if (!result) throw new Error('Locked');
      return { result };
    },
  };
  let scope: LayoutScope | null = first;
  const open = () => layoutTable(folder, keys, () => scope);
  let table = open();
  const ask = (name: string, data: object = {}, current = yes) =>
    table.run(name, { session: scope?.session, ...data }, current, {} as Page);
  return {
    folder,
    keys,
    secrets,
    ask,
    switchTo(next: LayoutScope | null) {
      scope = next;
    },
    reopen() {
      table = open();
    },
    read: () => ask('home.layout'),
    save: (revision = 'new', layout: unknown = chosen) =>
      ask('home.customize', { revision, layout }),
  };
}

test('old widgets drop out, unknown input is rejected and half rows collapse in reading order', () => {
  const old = [...chosen, null, { id: 'gone', wide: false }, ...chosen];
  assert.deepEqual(readLayout(old), chosen);
  assert.throws(() => checkedLayout(old));
  assert.throws(() => checkedLayout([{ ...chosen[0], path: 'extra' }]));
  assert.deepEqual(readLayout([]), []);
  const layout = defaults();
  assert.deepEqual([...spans(layout)], ['recent', 'habits']);
  assert.deepEqual(
    [...spans(move(layout, 2, -1))],
    ['calendar', 'recent', 'tasks', 'habits']
  );
  assert.deepEqual(
    move(layout, 0, 3).map((v) => v.id),
    ['tasks', 'recent', 'habits', 'calendar']
  );
  assert.deepEqual(move(layout, 0, -1), layout);
});

test('independent local, workspace and account layouts survive reopening', async (t) => {
  const { folder, keys, secrets, read, save, switchTo, reopen, ask } = setup(t);
  const fresh = { ok: true, value: { revision: 'new', layout: null } };
  assert.deepEqual(await read(), fresh);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal((await ask('home.layout', { workspace: 'other' })).ok, false);
  assert.equal((await ask('home.layout', { session: 'old' })).ok, false);
  assert.equal((await save('new', [{ id: 'unknown', wide: true }])).ok, false);
  const [saved, conflict] = await Promise.all([save(), save()]);
  assert.ok(saved.ok);
  assert.deepEqual(conflict, { ok: false, why: 'changed' });
  assert.doesNotMatch(JSON.stringify(saved), /owner|person|workspace|session/);
  const path = join(folder, readdirSync(folder)[0]!);
  assert.equal(readFileSync(path, 'utf8'), '1');
  const record = JSON.parse(secrets.get('1')!);
  assert.equal(record.version, 1);
  assert.ok(record.id);
  reopen();
  assert.deepEqual(await read(), saved);
  const local = localLayout(folder, keys);
  assert.deepEqual(await local('homeLayout', {}, yes), {
    ok: true,
    value: { revision: 'new', layout: defaults(localCards) },
  });
  const write = (layout: unknown) =>
    local('customizeHome', { revision: 'new', layout }, yes);
  assert.equal((await write(defaults())).ok, false);
  const hidden = await write([]);
  assert.ok(hidden.ok);
  assert.deepEqual(
    await localLayout(folder, keys)('homeLayout', {}, yes),
    hidden
  );
  for (const next of [
    { ...first, workspace: 'two' },
    { ...first, person: 'B' },
  ]) {
    switchTo({ ...next, session: 'another' });
    assert.deepEqual(await read(), fresh);
    assert.ok((await save('new', [])).ok);
  }
  switchTo(null);
  assert.equal((await read()).ok, false);
  switchTo({ ...first, session: 'back' });
  assert.deepEqual(await read(), saved);
  assert.equal((await save(record.revision, [])).ok, true);
  const updated = JSON.parse(secrets.get(readFileSync(path, 'utf8'))!);
  assert.equal(updated.id, record.id);
  assert.notEqual(updated.revision, record.revision);
  writeFileSync(path, '2');
  assert.equal((await read()).ok, false);
  assert.equal((await save()).ok, false);
  assert.equal(readFileSync(path, 'utf8'), '2');
});

test('lock or a workspace switch during encryption prevents publication', async (t) => {
  const { keys, switchTo, folder, save, ask } = setup(t);
  assert.equal((await ask('home.layout', {}, () => false)).ok, false);
  keys.encryptStringAsync = async () => {
    switchTo({ ...first, session: 'reopened' });
    return Buffer.from('late');
  };
  assert.equal((await save()).ok, false);
  assert.deepEqual(readdirSync(folder), []);
});

test('legacy hidden cards stay hidden until a workspace saves its own choice', async (t) => {
  const { folder, keys } = setup(t);
  let reads = 0;
  const table = layoutTable(
    folder,
    keys,
    () => first,
    async (person) => {
      assert.equal(person, first.person);
      reads++;
      return [];
    }
  );
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  assert.deepEqual(await read(), {
    ok: true,
    value: { revision: 'new', layout: [] },
  });
  assert.deepEqual(readdirSync(folder), []);
  const saved = await table.run(
    'home.customize',
    {
      session: first.session,
      revision: 'new',
      layout: chosen,
    },
    yes,
    {} as Page
  );
  assert.ok(saved.ok);
  assert.deepEqual(await read(), saved);
  assert.equal(reads, 1);
});

test('unknown formats cannot be replaced and a lost decryption reply cannot escape its scope', async (t) => {
  const { folder, keys, secrets, read, save, switchTo } = setup(t);
  assert.ok((await save()).ok);
  const path = join(folder, readdirSync(folder)[0]!);
  const stored = JSON.parse(secrets.get('1')!);
  secrets.set('1', JSON.stringify({ ...stored, version: 2 }));
  assert.equal((await read()).ok, false);
  assert.equal((await save(stored.revision)).ok, false);
  assert.equal(readFileSync(path, 'utf8'), '1');
  keys.decryptStringAsync = async () => {
    switchTo(null);
    return { result: JSON.stringify(stored) };
  };
  assert.equal((await read()).ok, false);
});

test('a first workspace projects the earlier encrypted preference without writing to it', async (t) => {
  const { folder, keys } = setup(t);
  const owner = createHash('sha256')
    .update(JSON.stringify(first.person))
    .digest('hex');
  const path = join(folder, 'habits-' + owner);
  const table = layoutTable(
    folder,
    keys,
    () => first,
    (person) => earlierLayout(folder, keys, person)
  );
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  for (const layout of [
    undefined,
    [],
    chosen,
    [...chosen, { id: 'retired', wide: true }],
  ]) {
    const old = await keys.encryptStringAsync(
      JSON.stringify({ version: 1, owner, state: { book: { layout } } })
    );
    writeFileSync(path, old);
    assert.deepEqual(await read(), {
      ok: true,
      value: {
        revision: 'new',
        layout: layout ? readLayout(layout) : defaults(),
      },
    });
    assert.deepEqual(readFileSync(path), old);
    assert.deepEqual(readdirSync(folder), ['habits-' + owner]);
  }
  for (const bad of [
    { version: 2, owner },
    { version: 1, owner: 'other' },
  ]) {
    const old = await keys.encryptStringAsync(
      JSON.stringify({ ...bad, state: { book: { layout: chosen } } })
    );
    writeFileSync(path, old);
    assert.equal((await read()).ok, false);
    assert.deepEqual(readFileSync(path), old);
  }
});

test('the open Home keeps its layout only for the person signed in', async (t) => {
  const { folder, keys } = setup(t);
  let person: string | null = 'B';
  const table = openLayout(folder, keys, { person: () => person }, () => first);
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  assert.deepEqual(await read(), { ok: false, why: 'failed' });
  person = null;
  assert.deepEqual(await read(), { ok: false, why: 'failed' });
  person = first.person;
  assert.deepEqual(await read(), {
    ok: true,
    value: { revision: 'new', layout: defaults() },
  });
  assert.deepEqual(readdirSync(folder), []);
});
