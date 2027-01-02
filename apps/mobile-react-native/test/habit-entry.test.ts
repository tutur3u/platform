import { HabitEntryController } from '../src/state/habit-entry-controller';
import { HabitsController } from '../src/state/habits-controller';
import type { HabitEntryContent } from '../src/data/habits-api';
import { json } from './fakes';
import { HabitsServer, ME, OTHER, WS } from './habits-server';

const VN = 'Asia/Ho_Chi_Minh';
const TODAY = '2026-06-10';
const EARLIER = '2026-06-09';

const says = (
  value: number | boolean,
  extra: Partial<HabitEntryContent> = {}
): HabitEntryContent => ({
  entryDate: TODAY,
  values: { value },
  note: null,
  tags: [],
  ...extra,
});

async function form(
  server: HabitsServer,
  habitId: string,
  entryId: string | null = null,
  day: string | null = null
) {
  let ids = 0;
  const controller = new HabitEntryController({
    workspaceId: WS,
    habitId,
    entryId,
    day,
    userId: ME,
    api: server.api(),
    clock: () => ({ now: server.now, timeZone: VN }),
    newId: () => `operation-${++ids}`,
  });
  await controller.load();
  return controller;
}

/** The server does it, but the phone never hears back. */
const loseAnswers = (server: HabitsServer) => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};
/** The request never gets there. */
const loseRequests = (server: HabitsServer) => {
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    throw new Error('connection lost');
  };
};

/** Habits whose entries add up, and with one entry a day. */
function habits() {
  const server = new HabitsServer();
  server.habit('water');
  server.habit('weight', { tracking_mode: 'daily_summary' });
  return server;
}

const stored = (server: HabitsServer, habitId: string) =>
  server.entries
    .filter(({ tracker_id }) => tracker_id === habitId)
    .map(({ entry_date, values, note }) => [entry_date, values.value, note]);

test("logs under the person's day with a key of its own", async () => {
  const server = habits();
  // 00:30 on 11 June in Vietnam, still 10 June by UTC.
  server.now = new Date('2026-06-10T17:30:00Z');
  const entry = await form(server, 'water');
  expect(await entry.save(says(2, { entryDate: '2026-06-11' }))).toBe('saved');
  expect(stored(server, 'water')).toEqual([['2026-06-11', 2, null]]);
  expect(server.writes[0]?.body).toEqual({
    entry_date: '2026-06-11',
    values: { value: 2 },
    occurred_at: '2026-06-10T17:30:00.000Z',
    idempotency_key: 'operation-1',
  });
});

test('a lost answer is not saved, and trying again never logs twice', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  loseAnswers(server);
  expect(await entry.save(says(2))).toBe('unconfirmed');
  // Nothing is sent again by itself.
  expect(server.writes).toHaveLength(1);
  server.rule = null;
  expect(await entry.save(says(2))).toBe('saved');
  expect(stored(server, 'water')).toEqual([[TODAY, 2, null]]);
  expect(server.writes.map(({ body }) => body.idempotency_key)).toEqual([
    'operation-1',
    'operation-1',
  ]);
});

test('a request that never arrived is logged once', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  loseRequests(server);
  expect(await entry.save(says(2))).toBe('unconfirmed');
  server.rule = null;
  expect(await entry.save(says(2))).toBe('saved');
  expect(stored(server, 'water')).toEqual([[TODAY, 2, null]]);
});

test.each([
  ['arrived', loseAnswers],
  ['never arrived', loseRequests],
])(
  'an amount changed after a request that %s ends as one entry',
  async (_, lose) => {
    for (const habit of ['water', 'weight']) {
      const server = habits();
      const entry = await form(server, habit);
      lose(server);
      expect(await entry.save(says(2))).toBe('unconfirmed');
      server.rule = null;
      expect(await entry.save(says(5, { note: 'Later' }))).toBe('saved');
      expect(stored(server, habit)).toEqual([[TODAY, 5, 'Later']]);
    }
  }
);

test('the same entry from another device is not taken for the lost one', async () => {
  const server = habits();
  const entry = await form(server, 'weight');
  loseRequests(server);
  expect(await entry.save(says(70))).toBe('unconfirmed');
  server.rule = null;
  server.entry('weight', TODAY, 70, { occurred_at: '2026-06-10T04:00:00Z' });
  expect(await entry.save(says(71))).toBe('conflict');
  expect(stored(server, 'weight')).toEqual([[TODAY, 70, null]]);
});

test.each(['water', 'weight'])(
  'a lost entry of %s that was changed elsewhere is shown first',
  async (habit) => {
    const server = habits();
    const entry = await form(server, habit);
    loseAnswers(server);
    expect(await entry.save(says(2))).toBe('unconfirmed');
    server.rule = null;
    server.elsewhere({ note: 'Tablet' });
    expect(await entry.save(says(5))).toBe('conflict');
    expect(stored(server, habit)).toEqual([[TODAY, 2, 'Tablet']]);
    expect(await entry.replaceTheirs()).toBe('saved');
    expect(stored(server, habit)).toEqual([[TODAY, 5, null]]);
  }
);

test('asks before it logs an entry anew that was deleted elsewhere', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  loseAnswers(server);
  await entry.save(says(2));
  server.rule = null;
  server.entries = [];
  expect(await entry.save(says(2))).toBe('conflict');
  expect(entry.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  expect(stored(server, 'water')).toEqual([]);
  expect(await entry.replaceTheirs()).toBe('saved');
  expect(stored(server, 'water')).toEqual([[TODAY, 2, null]]);
});

test('does not log anew when the key belongs to other content', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  loseAnswers(server);
  await entry.save(says(2));
  server.rule = null;
  // The habit's fields changed meanwhile, so the server reads the repeat as
  // another entry.
  for (const receipt of server.receipts.values()) receipt.body = 'other';
  expect(await entry.save(says(2))).toBe('unconfirmed');
  expect(await entry.save(says(2))).toBe('unconfirmed');
  expect(stored(server, 'water')).toEqual([[TODAY, 2, null]]);
});

test('saving again changes what the form has just logged', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  expect(await entry.save(says(500))).toBe('saved');
  expect(await entry.save(says(600))).toBe('saved');
  expect(stored(server, 'water')).toEqual([[TODAY, 600, null]]);
  // Also under another day, where a habit has one entry a day.
  const other = habits();
  const daily = await form(other, 'weight');
  expect(await daily.save(says(70))).toBe('saved');
  expect(await daily.save(says(70, { entryDate: '2026-06-09' }))).toBe('saved');
  expect(stored(other, 'weight')).toEqual([['2026-06-09', 70, null]]);
});

test("logging for yesterday leaves today's entry alone", async () => {
  const server = habits();
  server.entry('weight', TODAY, 70, { note: 'Today' });
  const entry = await form(server, 'weight');
  const yesterday = '2026-06-09';
  loseAnswers(server);
  expect(await entry.save(says(69, { entryDate: yesterday }))).toBe(
    'unconfirmed'
  );
  server.rule = null;
  expect(await entry.save(says(68, { entryDate: yesterday }))).toBe('saved');
  expect(stored(server, 'weight')).toEqual([
    [TODAY, 70, 'Today'],
    [yesterday, 68, null],
  ]);
  // Back on today, the entry the form opened with is no surprise.
  const back = await form(server, 'weight');
  expect(await back.save(says(71))).toBe('saved');
  expect(stored(server, 'weight')[0]).toEqual([TODAY, 71, null]);
});

test('a second tap while saving sends nothing', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  const [first, second] = await Promise.all([
    entry.save(says(2)),
    entry.save(says(2)),
  ]);
  expect([first, second]).toEqual(['saved', 'stopped']);
  expect(stored(server, 'water')).toHaveLength(1);
});

test("opens the day's entry where a habit has one a day", async () => {
  const server = habits();
  server.entry('weight', TODAY, 70, { note: 'Morning' });
  server.entry('weight', TODAY, 90, { user_id: OTHER });
  const entry = await form(server, 'weight');
  expect(entry.getSnapshot().entry?.values.value).toBe(70);
  // Emptied fields are sent, or the server would keep them.
  expect(await entry.save(says(71))).toBe('saved');
  expect(server.writes[0]).toMatchObject({
    method: 'PATCH',
    body: { primary_value: 71, note: null, tags: [] },
  });
  expect(stored(server, 'weight')).toEqual([
    [TODAY, 71, null],
    [TODAY, 90, null],
  ]);
});

test('asks before replacing an entry the person has not seen', async () => {
  const server = habits();
  const entry = await form(server, 'weight');
  const theirs = server.entry('weight', TODAY, 70, { note: 'Tablet' });
  expect(await entry.save(says(71))).toBe('conflict');
  expect(entry.getSnapshot().conflict).toMatchObject({
    kind: 'changed',
    theirs: { note: 'Tablet' },
  });
  expect(server.writes).toHaveLength(0);

  // It changes once more while the question is open.
  Object.assign(theirs, { note: 'Again', updated_at: '2026-06-10T06:00:00Z' });
  expect(await entry.replaceTheirs()).toBe('conflict');
  expect(entry.getSnapshot().conflict?.theirs?.note).toBe('Again');
  expect(await entry.replaceTheirs()).toBe('saved');
  expect(stored(server, 'weight')).toEqual([[TODAY, 71, null]]);
});

test('asks before replacing a change made elsewhere', async () => {
  const server = habits();
  const row = server.entry('water', TODAY, 1);
  const entry = await form(server, 'water', row.id);
  Object.assign(row, { note: 'Phone 2', updated_at: '2026-06-10T06:00:00Z' });
  expect(await entry.save(says(3))).toBe('conflict');
  entry.keepEditing();
  expect(entry.getSnapshot().conflict).toBeNull();
  expect(stored(server, 'water')).toEqual([[TODAY, 1, 'Phone 2']]);
});

describe('a change that arrives between reading and saving', () => {
  async function open(change: (server: HabitsServer) => void) {
    const server = habits();
    const row = server.entry('water', TODAY, 1);
    const entry = await form(server, 'water', row.id);
    let left = 1;
    server.rule = ({ method }, next) => {
      if (method === 'PATCH' && left-- > 0) change(server);
      return next();
    };
    return { server, entry };
  }
  const later = { updated_at: '2026-06-10T06:00:00Z' };

  test('is shown, not replaced', async () => {
    const { server, entry } = await open(({ entries }) =>
      Object.assign(entries[0] ?? {}, { note: 'Tablet', ...later })
    );
    expect(await entry.save(says(3))).toBe('conflict');
    expect(entry.getSnapshot().conflict?.theirs?.note).toBe('Tablet');
    expect(stored(server, 'water')).toEqual([[TODAY, 1, 'Tablet']]);
    expect(await entry.replaceTheirs()).toBe('saved');
    expect(stored(server, 'water')).toEqual([[TODAY, 3, null]]);
  });

  test('does not bring back an entry that was deleted', async () => {
    const { server, entry } = await open((at) => {
      at.entries = [];
    });
    expect(await entry.save(says(3))).toBe('gone');
    expect(server.entries).toEqual([]);
  });

  test('is saved when it was the same change, sent twice', async () => {
    const { server, entry } = await open(({ entries }) =>
      Object.assign(entries[0] ?? {}, { values: { value: 3 }, ...later })
    );
    expect(await entry.save(says(3))).toBe('saved');
    expect(server.writes).toHaveLength(1);
  });

  test('is not chased forever', async () => {
    const { server, entry } = await open(() => {});
    server.rule = ({ method }, next) =>
      method === 'PATCH' ? json({ error: 'Changed' }, 409) : next();
    expect(await entry.save(says(3))).toBe('unconfirmed');
    expect(server.writes).toHaveLength(2);
  });
});

test("the person's own unconfirmed change is no conflict", async () => {
  const server = habits();
  const row = server.entry('water', TODAY, 1);
  const entry = await form(server, 'water', row.id);
  loseAnswers(server);
  expect(await entry.save(says(3))).toBe('unconfirmed');
  server.rule = null;
  expect(await entry.save(says(4))).toBe('saved');
  expect(stored(server, 'water')).toEqual([[TODAY, 4, null]]);
});

test('does not move an entry onto a day that has one', async () => {
  const server = habits();
  const row = server.entry('weight', TODAY, 70);
  server.entry('weight', '2026-06-09', 69);
  const entry = await form(server, 'weight', row.id);
  expect(await entry.save(says(70, { entryDate: '2026-06-09' }))).toBe(
    'dayTaken'
  );
  expect(server.writes).toHaveLength(0);
});

test('asks when an older day may have an entry that is not listed', async () => {
  const server = habits();
  for (let index = 0; index < 50; index++) {
    server.entry('weight', TODAY, index, { user_id: OTHER });
  }
  const entry = await form(server, 'weight');
  const old = says(70, { entryDate: '2026-02-01' });
  expect(await entry.save(old)).toBe('conflict');
  expect(entry.getSnapshot().conflict?.kind).toBe('maybe');
  expect(await entry.replaceTheirs()).toBe('saved');
  expect(server.writes).toHaveLength(1);
});

test('an entry of an older day that is not listed is shown, not replaced', async () => {
  const server = habits();
  for (let index = 0; index < 50; index++) {
    server.entry('weight', TODAY, index, { user_id: OTHER });
  }
  const older = '2026-02-01';
  server.entry('weight', older, 69);
  const own = () => stored(server, 'weight').at(-1);
  const entry = await form(server, 'weight', null, older);
  expect(await entry.save(says(70, { entryDate: older }))).toBe('conflict');
  expect(entry.getSnapshot().conflict?.kind).toBe('maybe');
  expect(await entry.replaceTheirs()).toBe('conflict');
  expect(entry.getSnapshot().conflict).toMatchObject({
    kind: 'changed',
    theirs: { values: { value: 69 } },
  });
  expect(own()).toEqual([older, 69, null]);
  expect(await entry.replaceTheirs()).toBe('saved');
  expect(own()).toEqual([older, 70, null]);
});

test.each([
  ['refused', json({ error: 'Missing required field' }, 400), 'refused'],
  ['not allowed', json({ error: 'Workspace access denied' }, 403), 'forbidden'],
  ['too many', json({}, 429), 'rateLimited'],
  ['a server fault', json({}, 500), 'unconfirmed'],
  ['an unreadable answer', { status: 200, body: 'ok' }, 'unconfirmed'],
  ['an answer without the entry', json({ success: true }), 'unconfirmed'],
])('%s is not saved, and is sent once', async (_, answer, outcome) => {
  const server = habits();
  const entry = await form(server, 'water');
  server.rule = ({ method }, next) => (method === 'GET' ? next() : answer);
  expect(await entry.save(says(2))).toBe(outcome);
  expect(server.writes).toHaveLength(1);
});

test('a security check is answered before anything is saved', async () => {
  const server = habits();
  const entry = await form(server, 'water');
  server.rule = ({ method, headers }, next) =>
    method === 'GET' || headers.get('x-tuturuuu-turnstile-token')
      ? next()
      : { status: 403, body: '{}', headers: { 'x-abuse-challenge': '1' } };
  expect(await entry.save(says(2))).toBe('saved');
  expect(stored(server, 'water')).toHaveLength(1);
  server.challenge.failNext = true;
  expect(await entry.save(says(3))).toBe('securityCheck');
});

test('deletes an entry only once the server confirmed it', async () => {
  const server = habits();
  const row = server.entry('water', TODAY, 1);
  const entry = await form(server, 'water', row.id);
  loseRequests(server);
  expect(await entry.remove()).toBe('unconfirmed');
  server.rule = null;
  expect(await entry.remove()).toBe('saved');
  expect(server.entries).toEqual([]);
});

test('a delete the phone repeated by itself is a delete', async () => {
  const server = habits();
  const row = server.entry('water', TODAY, 1);
  const entry = await form(server, 'water', row.id);
  server.rule = ({ method }, next) => {
    const answer = next();
    return method === 'DELETE' ? json({ error: 'Not found' }, 404) : answer;
  };
  expect(await entry.remove()).toBe('saved');
  expect(server.entries).toEqual([]);

  // Still there after all.
  const other = server.entry('water', TODAY, 2);
  const kept = await form(server, 'water', other.id);
  server.rule = ({ method }, next) =>
    method === 'DELETE' ? json({ error: 'Not found' }, 404) : next();
  expect(await kept.remove()).toBe('gone');
});

test('an unexpected error while replacing leaves the form usable', async () => {
  const server = habits();
  const entry = await form(server, 'weight');
  server.entry('weight', TODAY, 70);
  expect(await entry.save(says(71))).toBe('conflict');
  const { challenge } = server;
  server.rule = ({ method }, next) =>
    method === 'GET'
      ? next()
      : { status: 403, body: '{}', headers: { 'x-abuse-challenge': '1' } };
  jest.spyOn(challenge, 'obtain').mockRejectedValue(new Error('broken'));
  expect(await entry.replaceTheirs()).toBe('unconfirmed');
  expect(entry.getSnapshot()).toMatchObject({
    conflict: null,
    failure: 'unconfirmed',
  });
  server.rule = null;
  // Over anything newer than what the person chose to replace, it asks again.
  Object.assign(server.entries[0] ?? {}, {
    values: { value: 72 },
    updated_at: '2026-06-10T06:00:00Z',
  });
  expect(await entry.save(says(71))).toBe('conflict');
  expect(await entry.replaceTheirs()).toBe('saved');
  expect(stored(server, 'weight')).toEqual([[TODAY, 71, null]]);
});

test("cannot open or delete someone else's entry", async () => {
  const server = habits();
  const row = server.entry('water', TODAY, 1, { user_id: OTHER });
  const entry = await form(server, 'water', row.id);
  expect(entry.getSnapshot()).toMatchObject({
    load: 'failed',
    failure: 'gone',
  });
  expect(await entry.remove()).toBe('stopped');
});

describe('one tap', () => {
  async function list(server: HabitsServer) {
    let ids = 0;
    const ended = jest.fn();
    const controller = new HabitsController(
      WS,
      server.api(),
      () => ({ now: server.now, timeZone: VN }),
      () => `operation-${++ids}`,
      ended
    );
    controller.start();
    await controller.refresh();
    return { controller, ended, state: controller.getSnapshot };
  }
  const done = (server: HabitsServer) =>
    server.entries.map(({ entry_date, values }) => [entry_date, values.done]);

  test('marks the day as done', async () => {
    const server = new HabitsServer();
    server.check('read');
    const { controller, state } = await list(server);
    await Promise.all([
      controller.checkOff('read'),
      controller.checkOff('read'),
    ]);
    expect(done(server)).toEqual([[TODAY, true]]);
    expect(state()).toMatchObject({ problem: null, habits: [{ total: 1 }] });
  });

  test('counts what was confirmed even when reading it again fails', async () => {
    const server = new HabitsServer();
    server.check('gym', {
      tracking_mode: 'event_log',
      aggregation_strategy: 'count_entries',
      target_period: 'weekly',
      target_value: 3,
    });
    server.entry('gym', '2026-06-09', true);
    const { controller, state } = await list(server);
    server.rule = ({ method }, next) => {
      const wrote = server.writes.length > 0 && method === 'GET';
      return wrote ? { status: 503, body: '' } : next();
    };
    await controller.checkOff('gym');
    expect(state()).toMatchObject({
      failure: 'unavailable',
      habits: [{ total: 2 }],
    });
  });

  test('after a lost answer the next tap logs nothing new', async () => {
    const server = new HabitsServer();
    server.check('gym', { tracking_mode: 'event_log', target_value: 3 });
    const { controller, state } = await list(server);
    loseAnswers(server);
    await controller.checkOff('gym');
    expect(state().problem).toBe('unconfirmed');
    server.rule = null;
    await controller.checkOff('gym');
    expect(state().problem).toBeNull();
    expect(done(server)).toEqual([[TODAY, true]]);

    // The next day is a new entry, whatever became of the last one.
    loseAnswers(server);
    await controller.checkOff('gym');
    server.rule = null;
    server.now = new Date('2026-06-10T17:30:00Z');
    await controller.checkOff('gym');
    expect(done(server)).toEqual([
      [TODAY, true],
      [TODAY, true],
      ['2026-06-11', true],
    ]);
  });

  test("opens the form instead of replacing the day's entry", async () => {
    const server = new HabitsServer();
    server.check('read');
    const { controller, state } = await list(server);
    server.entry('read', TODAY, false, { note: 'Too tired' });
    await controller.checkOff('read');
    expect(server.writes).toHaveLength(0);
    expect(state().form?.habitId).toBe('read');
  });

  test('an ended session leads to signing in', async () => {
    const server = new HabitsServer();
    server.check('read');
    const { controller, ended } = await list(server);
    server.rule = ({ method }, next) =>
      method === 'GET' ? next() : json({}, 401);
    await controller.checkOff('read');
    expect(ended).toHaveBeenCalledTimes(1);
  });

  test('shows nothing after the workspace changed', async () => {
    const server = new HabitsServer();
    server.check('read');
    const { controller, state } = await list(server);
    server.rule = ({ method }, next) => {
      if (method !== 'GET') controller.dispose();
      return next();
    };
    await controller.checkOff('read');
    expect(state()).toMatchObject({ problem: null, habits: [{ total: 0 }] });
  });
});

describe('the form of a day', () => {
  test('changes the entry of that day', async () => {
    const server = habits();
    server.entry('weight', TODAY, 4);
    const { id } = server.entry('weight', EARLIER, 3);
    const entry = await form(server, 'weight', null, EARLIER);
    expect(entry.getSnapshot().entry).toMatchObject({ id });
    expect(await entry.save(says(1, { entryDate: EARLIER }))).toBe('saved');
    expect(stored(server, 'weight')).toEqual([
      [TODAY, 4, null],
      [EARLIER, 1, null],
    ]);
  });

  test('without a day it changes the entry of today', async () => {
    const server = habits();
    const { id } = server.entry('weight', TODAY, 4);
    server.entry('weight', EARLIER, 3);
    expect((await form(server, 'weight')).getSnapshot().entry).toMatchObject({
      id,
    });
  });

  test('a day that the server does not list is asked about', async () => {
    const server = habits();
    const before = (days: number) =>
      new Date(Date.parse(TODAY) - days * 864e5).toISOString().slice(0, 10);
    for (let days = 0; days < 60; days++)
      server.entry('weight', before(days), 3);
    const entry = await form(server, 'weight', null, before(55));
    expect(entry.getSnapshot().entry).toBeNull();
    expect(await entry.save(says(1, { entryDate: before(55) }))).toBe(
      'conflict'
    );
    expect(entry.getSnapshot().conflict).toMatchObject({ kind: 'maybe' });
    expect(stored(server, 'weight').every(([, value]) => value === 3)).toBe(
      true
    );
  });
});
