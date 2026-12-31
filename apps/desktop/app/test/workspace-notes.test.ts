import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceNotes } from '../src/main/places/apps/notes.ts';
import { ANNA, aPlace, BEN, TEAM, type Site } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const app = workspaceNotes;
const list = app.lists.notes!;
const body = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Đà Lạt' }] }],
};
const first = {
  id: '00000000-0000-4000-8000-000000000001',
  ws_id: 'place',
  creator_id: 'writer',
  deleted: false,
  archived: false,
  title: null,
  content: body,
  updated_at: '2026-12-30T01:02:03.123456Z',
};
const second = {
  ...first,
  id: '00000000-0000-4000-8000-000000000002',
  archived: true,
  title: 'Private title',
  content: { ...body, attrs: { tuturuuuLock: { text: 'Private envelope' } } },
};

test('one read covers the inbox and archive without exposing locked text', async () => {
  const { rows, next } = await run(async (name, given) => {
    assert.equal(name, 'notes');
    return given?.archived === '1' ? [second] : [first];
  }, {});
  assert.equal(next, null);
  assert.deepEqual(
    rows.map((row) => row.id),
    [first.id, second.id]
  );
  assert.deepEqual(JSON.parse(String(rows[0]!.fields.content)), body);
  assert.equal(rows[1]!.fields.locked, true);
  assert.equal(rows[1]!.fields.content, null);
  assert.equal(rows[1]!.fields.title, '');
  assert.doesNotMatch(JSON.stringify(rows), /Private|writer|creator_id|ws_id/);
  assert.deepEqual(
    Object.values(app.routes).map((route) => route.method),
    ['GET']
  );
});

test('an incomplete or mixed answer never becomes an empty or partial list', async () => {
  for (const patch of [
    { ws_id: 'other' },
    { creator_id: 'other' },
    { deleted: true },
    { archived: true },
    { id: 'bad' },
  ]) {
    await assert.rejects(run(async () => [{ ...first, ...patch }], {}));
  }
  await assert.rejects(
    run(async (_, given) => (given?.archived === '1' ? null : [first]), {})
  );
  await assert.rejects(
    run(
      async (_, given) => [{ ...first, archived: given?.archived === '1' }],
      {}
    )
  );
});

test('opening reads again and a missing note stays missing', async () => {
  assert.equal(await load(async () => [], first.id), null);
  const row = await load(
    async (_, given) => (given?.archived === '1' ? [second] : []),
    second.id
  );
  assert.equal(row?.fields.archived, true);
  assert.equal(row?.fields.locked, true);
});

type Reply = (
  name: string,
  given?: Record<string, unknown>
) => Promise<unknown>;
function run(reply: Reply, fields: Record<string, never>) {
  return list.run(
    Object.assign(reply, {
      workspace: 'place',
      person: 'writer',
      dated: async () => {
        throw new Error('Unexpected dated read');
      },
    }),
    fields
  );
}
function load(reply: Reply, id: string) {
  return app.kinds.note!.load(
    Object.assign(reply, {
      workspace: 'place',
      person: 'writer',
      dated: async () => {
        throw new Error('Unexpected dated read');
      },
    }),
    id
  );
}

test('missing, empty and unsupported documents stay distinct', async () => {
  const answer = async (note: object) =>
    load(async (_, given) => (given?.archived === '0' ? [note] : []), first.id);
  const { content, ...missing } = first;
  assert.equal((await answer(missing))?.fields.hidden, true);
  const empty = await answer({
    ...first,
    content: { type: 'doc', content: [] },
  });
  assert.equal(empty?.fields.hidden, false);
  assert.equal(empty?.fields.text, '');
  const malformed = await answer({
    ...first,
    content: { ...content, content: 'bad' },
  });
  assert.equal(malformed?.fields.content, null);
  assert.equal(malformed?.fields.hidden, false);
});

function site(): Site {
  return {
    another() {},
    answer({ method, path }) {
      assert.equal(method, 'GET');
      const base = '/api/v1/workspaces/' + TEAM + '/notes?archived=';
      assert.ok(path === base + '0' || path === base + '1');
      const row = path.endsWith('1') ? second : first;
      return { value: [{ ...row, ws_id: TEAM, creator_id: ANNA }] };
    },
  };
}
placeRules({ app, site, kind: 'note', id: first.id, lists: [['notes', {}]] });

test('a refused list never appears as an empty notebook', async () => {
  for (const status of [403, 404]) {
    const session = aPlace(app, {
      ...site(),
      answer: () => ({ status, value: {} }),
    });
    const result = await session.online.list(
      'notes',
      await session.word(),
      'notes',
      {}
    );
    assert.deepEqual(result, { is: 'closed', why: 'no-access' });
    assert.equal(session.sent.length, 1);
    assert.equal(session.writes().length, 0);
  }
});

test('leaving while the inbox loads drops the reply before the archive request', async () => {
  const served = site();
  const session = aPlace(app, {
    ...served,
    answer(request) {
      session.change(BEN);
      return served.answer(request);
    },
  });
  const result = await session.online.list(
    'notes',
    await session.word(),
    'notes',
    {}
  );
  assert.equal(result.is, 'closed');
  assert.equal(session.sent.length, 1);
  assert.equal(session.writes().length, 0);
});
