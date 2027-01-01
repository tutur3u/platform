import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceCalendar } from '../src/main/places/apps/calendar.ts';
import { ANNA, aPlace, BEN, SCHOOL, TEAM, type Site } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const app = workspaceCalendar;
const list = app.lists.events!;
const range = { from: '2026-12-29T17:00:00Z', to: '2026-12-30T17:00:00Z' };
const item = {
  id: '00000000-0000-4000-8000-000000000001',
  ws_id: TEAM,
  start_at: '2026-12-30T09:00:00+07:00',
  end_at: '2026-12-30T03:00:00Z',
  title: 'Workshop',
  description: 'Agenda',
  location: null,
  color: 'GREEN',
  provider: 'google',
  external_event_id: 'private',
  scheduling_metadata: { series: 'private' },
};

test('local instants are exact and other workspaces and provider data stay out', async () => {
  const result = await run(async (name, given) => {
    assert.equal(name, 'events');
    assert.deepEqual(given, { start_at: range.from, end_at: range.to });
    return {
      count: 2,
      data: [item, { ...item, ws_id: SCHOOL, locked: true, title: 'private' }],
    };
  }, range);
  assert.equal(result.rows.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|google|ws_id/);
  const row = result.rows[0]!;
  assert.equal(row.fields.start, Date.parse('2026-12-30T02:00:00Z'));
  assert.equal(row.fields.end, Date.parse('2026-12-30T03:00:00Z'));
  assert.equal(row.cannot?.change, 'not-yet');
  assert.deepEqual(
    Object.values(app.routes).map((route) => route.method),
    ['GET', 'GET', 'GET']
  );
  assert.deepEqual(Object.keys(app.kinds.event!).sort(), ['load', 'notices']);
});

test('an event without a location still has readable text', async () => {
  const plain = { ...item, location: undefined, is_encrypted: false };
  const row = await load(async () => plain, item.id);
  assert.equal(row?.fields.hidden, false);
  assert.equal(row?.fields.location, '');
  assert.equal(row?.fields.title, item.title);
});

test('encrypted text stays out of both the list and the detail', async () => {
  const secret = { ...item, location: 'Room', is_encrypted: true };
  const page = await run(async () => ({ count: 1, data: [secret] }), range);
  const detail = await load(async () => secret, item.id);
  for (const row of [page.rows[0], detail]) {
    assert.equal(row?.fields.hidden, true);
    assert.equal(row?.fields.title, '');
    assert.equal(row?.fields.description, '');
    assert.equal(row?.fields.location, '');
  }
});

test('unreadable fields are withheld individually after decryption', async () => {
  const secret = 'AbCd'.repeat(10);
  const title = 'An ordinary long event title with words and spaces';
  for (const field of ['title', 'description', 'location'] as const) {
    const mixed = { ...item, title, is_encrypted: false, [field]: secret };
    const page = await run(async () => ({ count: 1, data: [mixed] }), range);
    const detail = await load(async () => mixed, item.id);
    for (const row of [page.rows[0], detail]) {
      assert.equal(row?.fields.hidden, true);
      assert.equal(row?.fields[field], '');
      assert.ok(!JSON.stringify(row).includes(secret));
      if (field !== 'title') assert.equal(row?.fields.title, title);
    }
  }
});

test('an instant at the start of the range keeps its time and its neighbours', async () => {
  const point = {
    ...item,
    id: item.id.replace(/1$/, '2'),
    start_at: range.from,
    end_at: range.from,
  };
  const result = await run(
    async () => ({ count: 2, data: [point, item] }),
    range
  );
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0]!.fields.start, Date.parse(range.from));
  assert.equal(result.rows[0]!.fields.end, Date.parse(range.from));
  assert.equal(result.rows[1]!.id, item.id);
});

test('overflow, partial answers and ambiguous times surface as errors', async () => {
  for (const result of [
    { count: 2, data: [item] },
    { count: 1, data: [{ ...item, ws_id: SCHOOL }] },
    { count: 1, data: [{ ...item, ws_id: 'invalid', locked: true }] },
    { count: 1, data: [item], has_more: true },
    { count: 1, data: [{ ...item, start_at: '2026-12-30T01:00:00' }] },
    { count: 1, data: [{ ...item, end_at: range.from }] },
    { count: 1, data: [{ ...item, start_at: range.to, end_at: range.to }] },
    { count: 2, data: [item, item] },
  ])
    await assert.rejects(run(async () => result, range));
  let sent = false;
  await assert.rejects(
    run(
      async () => {
        sent = true;
      },
      {
        ...range,
        to: '2030-01-01T00:00:00Z',
      }
    )
  );
  assert.equal(sent, false);
});

test('only the requested event can open', async () => {
  assert.equal((await load(async () => item, item.id))?.id, item.id);
  await assert.rejects(load(async () => ({ ...item, ws_id: SCHOOL }), item.id));
  await assert.rejects(load(async () => item, item.id.replace(/1$/, '2')));
});

type Reply = (
  name: string,
  given?: Record<string, unknown>
) => Promise<unknown>;
function run(reply: Reply, fields: typeof range) {
  return list.run(
    Object.assign(reply, {
      workspace: TEAM,
      person: ANNA,
      dated: async () => {
        throw new Error('Unexpected dated read');
      },
    }),
    fields
  );
}
function load(reply: Reply, id: string) {
  return app.kinds.event!.load(
    Object.assign(reply, {
      workspace: TEAM,
      person: ANNA,
      dated: async () => {
        throw new Error('Unexpected dated read');
      },
    }),
    id
  );
}

test('an omitted place and an empty description are not hidden text', async () => {
  const empty = await load(async () => ({ ...item, description: '' }), item.id);
  const omitted = await load(
    async () => ({ ...item, location: undefined }),
    item.id
  );
  // Only text that can't be read is hidden.
  assert.equal(empty?.fields.hidden, false);
  assert.equal(omitted?.fields.hidden, false);
});

function status(state: string, reason: string, more = {}) {
  return {
    health: { state, reason, lastSuccessAt: null },
    unavailable: [],
    accounts: [{ id: 'private', account_email: 'private@example.invalid' }],
    connections: [{ calendar_id: 'private', calendar_name: 'private' }],
    ...more,
  };
}

test('the state of the sync is one word, and never better than it is', async () => {
  const sync = async (value: unknown) => {
    const asked = async (name: string) => {
      assert.equal(name, 'sync');
      return value;
    };
    const { rows } = await app.lists.sync!.run(
      Object.assign(asked, {
        workspace: TEAM,
        person: ANNA,
        dated: async () => assert.fail('Unexpected dated read'),
      }),
      {}
    );
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /private|1111/);
    return rows[0]!.fields;
  };
  for (const [state, reason, word] of [
    ['healthy', 'ok', 'fine'],
    ['syncing', 'running', 'fine'],
    ['disconnected', 'no_accounts', 'gone'],
    ['paused', 'no_enabled_calendars', 'off'],
    ['degraded', 'reconnect_required', 'again'],
    ['degraded', 'auth', 'again'],
    ['degraded', 'sync_stale', 'late'],
    ['degraded', 'not_synced', 'late'],
    ['something new', 'ok', 'unsure'],
    ['toString', 'ok', 'unsure'],
  ] as const)
    assert.deepEqual(await sync(status(state, reason)), {
      state: word,
      at: null,
      lost: '',
    });
  const part = status('healthy', 'ok', { unavailable: ['dashboard'] });
  assert.equal((await sync(part)).state, 'unsure');
  const lastSuccessAt = '2026-12-30T01:02:03.456+00:00';
  const late = { state: 'degraded', reason: 'sync_stale', lastSuccessAt };
  assert.deepEqual(
    await sync(status('degraded', 'sync_stale', { health: late })),
    { state: 'late', at: Date.parse(lastSuccessAt), lost: '' }
  );
  for (const wrong of [null, {}, { health: {} }, { unavailable: [] }])
    await assert.rejects(sync(wrong));
});

test('events of a calendar that is no longer synced can be told apart', async () => {
  const connections = [
    { calendar_id: 'private-off', auth_token_id: null, is_enabled: false },
    { calendar_id: 'private-on', auth_token_id: null, is_enabled: true },
    { calendar_id: 'private-ended', auth_token_id: 'gone', is_enabled: true },
    // Two people have connected it, and one of them still brings it.
    { calendar_id: 'private-both', auth_token_id: null, is_enabled: false },
    { calendar_id: 'private-both', auth_token_id: 'private', is_enabled: true },
  ];
  const run = async (list: string, given: object, value: unknown) => {
    const ask = Object.assign(async () => value, {
      workspace: TEAM,
      person: ANNA,
      dated: async () => assert.fail('Unexpected dated read'),
    });
    const { rows } = await app.lists[list]!.run(ask, given as never);
    assert.doesNotMatch(JSON.stringify(rows), /private|google/);
    return rows;
  };
  const lostIn = async (state: string, reason: string) => {
    const [row] = await run('sync', {}, status(state, reason, { connections }));
    return String(row?.fields.lost).split(',');
  };
  const originOf = async (external_calendar_id: string) => {
    const event = { ...item, ws_id: TEAM, external_calendar_id };
    const [row] = await run('events', range, { data: [event], count: 1 });
    return String(row?.fields.origin);
  };
  const [off, on, ended, both] = [
    await originOf('private-off'),
    await originOf('private-on'),
    await originOf('private-ended'),
    await originOf('private-both'),
  ];
  assert.equal(new Set([off, on, ended, both]).size, 4);
  assert.deepEqual(await lostIn('healthy', 'ok'), [off]);
  // Only then is it sure that a missing account isn't somebody else's.
  assert.deepEqual(
    await lostIn('degraded', 'reconnect_required'),
    [off, ended].sort()
  );
});

function site(): Site {
  return {
    another() {},
    answer({ method, path }) {
      assert.equal(method, 'GET');
      const base = '/calendar/api/v1/workspaces/' + TEAM + '/calendar/events';
      const event = { ...item, ws_id: TEAM };
      if (path === base.replace(/events$/, 'sync-status'))
        return { value: status('healthy', 'ok') };
      if (path === base + '/' + item.id) return { value: event };
      assert.equal(
        path,
        base +
          '?start_at=' +
          encodeURIComponent(range.from) +
          '&end_at=' +
          encodeURIComponent(range.to)
      );
      return { value: { data: [event], count: 1 } };
    },
  };
}
placeRules({
  app,
  site,
  kind: 'event',
  id: item.id,
  lists: [
    ['events', range],
    ['sync', {}],
  ],
});

test('an inaccessible event is never presented as an empty one', async () => {
  for (const status of [403, 404]) {
    const session = aPlace(app, {
      ...site(),
      answer: () => ({ status, value: {} }),
    });
    const result = await session.online.read(
      'calendar',
      await session.word(),
      'event',
      item.id
    );
    assert.ok(
      result.is === 'gone' ||
        (result.is === 'closed' && result.why === 'no-access')
    );
    assert.equal(session.writes().length, 0);
  }
});

test('a different person never receives an event that was still loading', async () => {
  const served = site();
  const session = aPlace(app, {
    ...served,
    answer(request) {
      session.change(BEN);
      return served.answer(request);
    },
  });
  const result = await session.online.read(
    'calendar',
    await session.word(),
    'event',
    item.id
  );
  assert.equal(result.is, 'closed');
  assert.equal(session.sent.length, 1);
  assert.equal(session.writes().length, 0);
});
