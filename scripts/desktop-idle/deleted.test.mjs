import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { deleteFirst, isUnasked, lostData } from './deleted.mjs';

/** The few requests of the engine that the case uses, with its refusals. */
async function engine(change = {}) {
  const records = new Map();
  const state = { deleted: false, asked: [] };
  const answers = {
    'POST collections': ({ of }) => {
      const id = `list-${of}`;
      records.set(id, { of, rows: [] });
      return { id };
    },
    'GET answers': ({ of }) => (of === 'first' ? [] : (change.answers ?? [])),
    'POST workspaces': () => ({ id: 'second' }),
    'GET workspaces': () => ({
      root: 'first',
      workspaces: [
        { projects: [{ id: 'first', name: 'My project' }] },
        { projects: [{ id: 'second', name: 'Storeroom' }] },
      ],
    }),
    'POST workspaces/first/delete': ({ body }) => {
      if (body.name !== 'My project') return null;
      state.deleted = true;
      return { ids: ['first'] };
    },
    'GET deleted-projects': () => ({
      projects: state.deleted ? [{ id: 'first', first: true }] : [],
    }),
    'POST deleted-projects/first/restore': () => {
      state.deleted = false;
      return { id: 'first' };
    },
  };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const body = text && JSON.parse(text);
    const path = request.url.slice('/api/'.length);
    const named = request.headers['x-lumen-project'];
    const of = named ?? 'first';
    const say = (status, value) =>
      response.writeHead(status).end(JSON.stringify(value));
    state.asked.push(`${request.method} ${path}`);
    const list = records.get(path.split('/')[1]);
    if (/^(?:collections|answers)/u.test(path)) {
      if (of === 'first' && state.deleted && !change.open)
        return say(410, { error: 'workspace_deleted' });
      if (list) {
        if (list.of !== of) return say(404, { error: 'not_found' });
        if (request.method === 'POST') list.rows.push(body);
        if (change.lost === of) list.rows = [];
        return say(200, { id: 'one', records: list.rows });
      }
    }
    const value = answers[`${request.method} ${path}`]?.({ of, body });
    return value ? say(200, value) : say(400, { error: 'refused' });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { session: { origin, secret: 's' }, state, server };
}
async function use(change, action) {
  const made = await engine(change);
  try {
    return await action(made);
  } finally {
    made.server.closeAllConnections();
    made.server.close();
  }
}

test('the first project is deleted, nothing is asked, and all data is found again', () =>
  use({}, async ({ session, state }) => {
    const made = await deleteFirst(session);
    assert.equal(made.first, 'first');
    assert.equal(made.project, 'second');
    assert.ok(await isUnasked(session, made));
    assert.equal(await lostData(session, made), null);
    assert.ok(!state.asked.some((one) => /^POST (?:chat|ask)/u.test(one)));
    // It is back now, so this is no longer the state of the fault.
    assert.equal(await isUnasked(session, made), false);
  }));

test('another state than that of the fault does not count', async () => {
  for (const change of [{ open: true }, { answers: [{ state: 'writing' }] }])
    await use(change, async ({ session }) =>
      assert.equal(await isUnasked(session, await deleteFirst(session)), false)
    );
});

test('a lost record of either project is named', async () => {
  for (const [lost, words] of [
    ['first', /record of the first/u],
    ['second', /record of the other/u],
  ])
    await use({ lost }, async ({ session }) =>
      assert.match(await lostData(session, await deleteFirst(session)), words)
    );
  await use({}, async ({ session }) =>
    assert.match(
      await lostData(session, { first: 'first', project: 'second', lists: [] }),
      /not in Recently deleted/u
    )
  );
});
