import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { type AppActions, createCalls } from '../src/main/this-mac/calls.ts';
import { Places } from '../src/main/this-mac/places.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES } from './this-mac-help.ts';

type Value = Record<string, unknown>;

/** The store of this Mac with the messages that the page of the CMS sends. */
async function begin(t: TestContext) {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  let time = 0;
  /** As the app starts: the same folder, read anew. */
  const start = () => {
    const thisMac = new ThisMac({
      places: new Places(mac.root),
      keychain: mac.chain.keychain,
      now: () => mac.clock.now,
      names: NAMES,
      refused: async () => null,
      copyFailed: (error) => mac.warnings.push(error),
    });
    const call = createCalls(thisMac, {} as AppActions, () => (time += 1000));
    const ask = async <T = Value>(name: string, value: object = {}) => {
      const answer = await call(name, value);
      assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
      return answer.value as T;
    };
    return { thisMac, call, ask };
  };
  return start;
}

const section = {
  format: 1,
  slug: 'tea',
  type: 'blog-posts',
  description: 'Invented teas',
  body: true,
  fields: [
    {
      key: 'author',
      label: 'Author',
      description: '',
      scope: 'profile_data',
      type: 'string',
      required: false,
      options: [],
    },
  ],
};
const content = {
  format: 1,
  slug: 'moon-tea',
  subtitle: 'Trà trăng',
  summary: '',
  body: '# Hot\n\n<script>window.bad=1</script>',
  profile_data: { author: 'Nobody' },
  metadata: {},
};
const fields = (title: string, given: object, parent: unknown = null) => ({
  title,
  content: given,
  parent,
  position: 0,
  archived: 0,
});

test('a draft is there again after the app was closed', async (t) => {
  const start = await begin(t);
  const first = start();
  assert.deepEqual(await first.ask('cmsCollections'), []);
  assert.deepEqual(await first.ask('cmsEntries'), []);
  const tea = await first.ask('add', {
    kind: 'cms-collection',
    fields: fields('Tea', section),
  });
  const draft = await first.ask('add', {
    kind: 'cms-entry',
    fields: fields('Moon tea', content, tea.id),
  });
  // The page chooses the ID, so sending it again adds nothing.
  const id = '0b9f3c52-6d0e-4b7e-9a51-2f4c8d7e6a10';
  const sent = {
    kind: 'cms-entry',
    id,
    fields: fields('Sun tea', content, tea.id),
  };
  const once = await first.ask('add', sent);
  assert.deepEqual([once.id, await first.ask('add', sent)], [id, once]);
  assert.equal(await first.ask('remove', { kind: 'cms-entry', id }), 0);
  await first.thisMac.close();

  const { thisMac, ask } = start();
  t.after(() => thisMac.close());
  const [row, ...more] = await ask<Value[]>('cmsEntries');
  assert.deepEqual(more, []);
  assert.deepEqual(
    [row?.id, row?.title, row?.parent, row?.changed_at],
    [draft.id, 'Moon tea', tea.id, draft.changed_at]
  );
  const read = await ask('read', { kind: 'cms-entry', id: draft.id });
  assert.equal(read.deleted_at, null);
  assert.deepEqual(JSON.parse(read.content as string), content);
  const kept = await ask('read', { kind: 'cms-collection', id: tea.id });
  assert.deepEqual(JSON.parse(kept.content as string), section);
});

test('two windows, the trash and foreign fields: nothing is replaced unseen', async (t) => {
  const { thisMac, call, ask } = (await begin(t))();
  t.after(() => thisMac.close());
  const tea = await ask('add', {
    kind: 'cms-collection',
    fields: fields('Tea', section),
  });
  const kind = 'cms-entry';
  const { id, changed_at: seen } = await ask('add', {
    kind,
    fields: fields('Moon tea', content, tea.id),
  });
  const change = (title: string, at: unknown, given: object = content) =>
    call('changeSeen', {
      kind,
      id,
      seen: at,
      fields: { title, content: given },
    });
  const one = await change('One', seen);
  assert.ok(one.ok);
  assert.deepEqual(await change('Two', seen), { ok: false, why: 'changed' });
  assert.equal((await ask('read', { kind, id })).title, 'One');

  // A draft has no place for the ID or the state of something published.
  const now = (one.value as Value).changed_at;
  for (const name of ['id', 'status', 'published_at', 'workspace']) {
    const answer = await change('Live', now, { ...content, [name]: 'x' });
    assert.equal(answer.ok, false, name);
  }

  // The page tells these apart by the name of the field.
  await ask('remove', { kind: 'cms-collection', id: tea.id });
  assert.deepEqual(await ask('cmsEntries'), []);
  assert.notEqual((await ask('read', { kind, id })).deleted_at, null);
  assert.deepEqual(await change('Late', now), {
    ok: false,
    why: 'not-allowed',
    field: 'id',
  });
  const late = await call('add', {
    kind,
    fields: fields('Late', content, tea.id),
  });
  assert.deepEqual(late, { ok: false, why: 'not-allowed', field: 'parent' });
  await ask('bringBack', { kind: 'cms-collection', id: tea.id });
  assert.equal((await ask<Value[]>('cmsEntries')).length, 1);
  assert.equal((await ask('read', { kind, id })).title, 'One');
});
