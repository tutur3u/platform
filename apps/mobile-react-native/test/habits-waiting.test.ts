import { KeptEntries } from '../src/data/kept-entries';
import { HabitsController } from '../src/state/habits-controller';
import { shownTotal } from '../src/connected/habits/habitItems';
import { HabitsServer, ME, WS } from './habits-server';
import { OfflineError } from '../src/data/request';
import { json } from './fakes';
import { FakeEntry } from './kept-entry';

const VN = 'Asia/Ho_Chi_Minh';
const TODAY = '2026-06-10';

let server: HabitsServer;
let phone: FakeEntry;
let ids: number;

beforeEach(() => {
  server = new HabitsServer();
  server.habit('water', { quick_add_values: [1, 2] });
  server.check('read');
  phone = new FakeEntry();
  ids = 0;
});

/** Opens the app on the same phone, with nothing in memory. */
async function start({ userId = ME, workspaceId = WS } = {}) {
  const ended = jest.fn();
  const entries = new KeptEntries(phone);
  const clock = () => ({ now: server.now, timeZone: VN });
  const controller = new HabitsController(
    workspaceId,
    server.api(),
    clock,
    () => `operation-${++ids}`,
    ended,
    entries.for(userId, workspaceId)
  );
  controller.start();
  await controller.refresh();
  const state = controller.getSnapshot;
  const total = (id = 'water') => {
    const row = state().habits?.find(({ card }) => card.tracker.id === id);
    return (
      row && shownTotal(row.card.tracker, row.total, state().waiting, clock())
    );
  };
  return { controller, ended, entries, state, total };
}

const offline = () => {
  server.rule = () => {
    throw new Error('no network');
  };
};
const endSession = () => {
  server.rule = (r, next) => (r.method === 'POST' ? json({}, 401) : next());
};
/** The server does it, but the phone never hears back. */
const loseAnswers = () => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};
const stored = (id = 'water') =>
  server.entries
    .filter(({ tracker_id }) => tracker_id === id)
    .map(({ entry_date, values }) => [entry_date, Object.values(values)[0]]);

async function addOffline(
  { controller }: Awaited<ReturnType<typeof start>>,
  values: readonly number[]
) {
  offline();
  for (const value of values) {
    await controller.quickAdd('water', value);
    await controller.refresh();
  }
}

test('what was logged offline is sent once, also after a restart', async () => {
  server.entry('water', TODAY, 1);
  const first = await start();
  expect(first.total()).toBe(1);
  await addOffline(first, [1, 1]);
  expect(first.total()).toBe(3);
  expect(first.state().waiting).toHaveLength(2);
  first.controller.dispose();
  expect(stored()).toHaveLength(1);

  server.rule = null;
  const second = await start();
  expect(second.state().waiting).toEqual([]);
  expect(second.total()).toBe(3);
  await second.controller.refresh();
  await second.controller.refresh();
  expect(second.total()).toBe(3);
  expect(stored()).toEqual([
    [TODAY, 1],
    [TODAY, 1],
    [TODAY, 1],
  ]);
  expect(phone.value).toBeNull();
});

test('a lost answer never logs twice, also after a restart', async () => {
  const first = await start();
  loseAnswers();
  await first.controller.quickAdd('water', 2);
  await first.controller.refresh();
  expect(stored()).toHaveLength(1);
  expect(phone.value).not.toBeNull();
  first.controller.dispose();

  server.rule = null;
  const second = await start();
  expect(stored()).toEqual([[TODAY, 2]]);
  expect(second.total()).toBe(2);
  expect(second.state().waiting).toEqual([]);
  const keys = server.writes.map(({ body }) => body);
  expect(keys.length).toBeGreaterThan(1);
  for (const body of keys) expect(body).toEqual(keys[0]);
});

test('an entry keeps the day it was logged on', async () => {
  const app = await start();
  server.now = new Date('2026-06-10T16:59:00Z');
  await addOffline(app, [2]);
  app.controller.dispose();
  server.now = new Date('2026-06-10T17:01:00Z');
  server.rule = null;
  const next = await start();
  expect(stored()).toEqual([[TODAY, 2]]);
  expect(next.total()).toBe(0);
});

test('an entry that was deleted elsewhere does not come back', async () => {
  const first = await start();
  loseAnswers();
  await first.controller.quickAdd('water', 2);
  await first.controller.refresh();
  first.controller.dispose();
  server.entries = [];
  server.rule = null;
  const second = await start();
  expect(stored()).toEqual([]);
  expect(second.state().waiting).toEqual([]);
  expect(second.total()).toBe(0);
});

test('an archived habit is not logged, and the person is told', async () => {
  const first = await start();
  await addOffline(first, [2]);
  const water = server.trackers.find(({ id }) => id === 'water');
  if (water) water.archived_at = '2026-06-10T05:00:00Z';
  server.rule = null;
  await first.controller.refresh();
  const [entry] = first.state().waiting;
  expect(entry).toMatchObject({ habitId: 'water', stopped: 'gone' });
  expect(stored()).toEqual([]);

  await first.controller.dropWaiting(entry?.key ?? '', false);
  expect(first.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});

describe('a habit with one entry a day', () => {
  const mood = { tracking_mode: 'daily_summary', aggregation_strategy: 'max' };

  async function different() {
    server.habit('mood', mood);
    const app = await start();
    offline();
    app.controller.openForm('mood');
    const { form } = app.state();
    await form?.load();
    expect(
      await form?.save({
        entryDate: TODAY,
        values: { value: 2 },
        note: null,
        tags: [],
      })
    ).toBe('kept');
    app.controller.closeForm();
    server.entry('mood', TODAY, 4);
    server.rule = null;
    await app.controller.refresh();
    await app.controller.refresh();
    return app;
  }

  test('another entry for that day is shown, not replaced', async () => {
    const app = await different();
    const [entry] = app.state().waiting;
    expect(entry).toMatchObject({ stopped: 'changed' });
    expect(stored('mood')).toEqual([[TODAY, 4]]);

    app.controller.reviewWaiting(entry?.key ?? '');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { form } = app.state();
    expect(form?.getSnapshot().conflict).toMatchObject({
      kind: 'changed',
      theirs: { values: { value: 4 } },
    });
    expect(await form?.replaceTheirs()).toBe('saved');
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    app.controller.closeForm();
    await app.controller.refresh();
    expect(app.state().waiting).toEqual([]);
  });

  test('closing the comparison keeps both as they are', async () => {
    const app = await different();
    const key = app.state().waiting[0]?.key ?? '';
    app.controller.reviewWaiting(key);
    await new Promise((resolve) => setTimeout(resolve, 0));
    app.controller.closeForm();
    await app.controller.refresh();
    expect(app.state().waiting).toMatchObject([{ key, stopped: 'changed' }]);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
  });

  test('the same tick from another device needs no decision', async () => {
    const app = await start();
    offline();
    await app.controller.checkOff('read');
    server.entry('read', TODAY, true, { note: 'On the computer' });
    server.rule = null;
    await app.controller.refresh();
    await app.controller.refresh();
    expect(app.state().waiting).toEqual([]);
    expect(app.total('read')).toBe(1);
    expect(server.entries).toMatchObject([{ note: 'On the computer' }]);
    expect(server.writes).toHaveLength(0);
  });

  test('a tick without a connection counts once it is sent', async () => {
    const app = await start();
    offline();
    await app.controller.checkOff('read');
    expect(app.state()).toMatchObject({ problem: null });
    expect(app.total('read')).toBe(1);
    server.rule = null;
    await app.controller.refresh();
    expect(stored('read')).toEqual([[TODAY, true]]);
    expect(app.state().waiting).toEqual([]);
    expect(app.total('read')).toBe(1);
  });
});

test('one refused entry does not hold back the others', async () => {
  const app = await start();
  await addOffline(app, [1, 2]);
  server.rule = ({ body, method }, next) =>
    method === 'POST' && (body.values as Record<string, unknown>).value === 1
      ? json({ error: 'Invalid entry' }, 400)
      : next();
  await app.controller.refresh();
  expect(app.state().waiting).toMatchObject([{ stopped: 'refused' }]);
  expect(stored()).toEqual([[TODAY, 2]]);
  expect(app.total()).toBe(2);
});

test('an ended session keeps what was not sent', async () => {
  const app = await start();
  await addOffline(app, [2]);
  server.rule = () => json({}, 401);
  await app.controller.refresh();
  expect(app.ended).toHaveBeenCalled();
  expect(phone.value).not.toBeNull();
});

test('a refused entry can be sent again', async () => {
  const app = await start();
  await addOffline(app, [2]);
  server.rule = ({ method }, next) =>
    method === 'POST' ? json({ error: 'No' }, 400) : next();
  await app.controller.refresh();
  const [entry] = app.state().waiting;
  expect(entry?.stopped).toBe('refused');
  server.rule = null;
  await app.controller.retryWaiting(entry?.key ?? '');
  expect(stored()).toEqual([[TODAY, 2]]);
  expect(app.state().waiting).toEqual([]);
});

test('an entry waits while the date on the phone is wrong', async () => {
  const app = await start();
  await addOffline(app, [2]);
  server.rule = ({ path }, next) =>
    path.includes('today=') ? json({ error: 'Invalid request' }, 400) : next();
  await app.controller.refresh();
  expect(app.state()).toMatchObject({
    failure: 'refused',
    waiting: [{ stopped: null }],
  });
  server.rule = null;
  await app.controller.refresh();
  expect(stored()).toEqual([[TODAY, 2]]);
  expect(app.state().waiting).toEqual([]);
});

test('logging offline after midnight starts from zero', async () => {
  server.entry('water', TODAY, 2);
  const app = await start();
  expect(app.total()).toBe(2);
  server.now = new Date('2026-06-10T17:01:00Z');
  offline();
  app.controller.openForm('water');
  const { form } = app.state();
  await form?.load();
  expect(form?.getSnapshot().total).toBe(0);
});

test('a habit that cannot be read does not hold back the others', async () => {
  const app = await start();
  await addOffline(app, [2]);
  await app.controller.checkOff('read');
  server.rule = ({ path }, next) =>
    path.includes('/water') ? json({}, 503) : next();
  await app.controller.refresh();
  expect(app.state().waiting).toMatchObject([
    { habitId: 'water', stopped: null },
  ]);
  expect(stored('read')).toEqual([[TODAY, true]]);
});

test('a server that fails for every habit is not asked about all', async () => {
  const names = ['water', 'tea', 'milk', 'juice'];
  for (const name of names.slice(1)) server.habit(name);
  const app = await start();
  offline();
  for (const name of names) await app.controller.quickAdd(name, 1);
  await app.controller.refresh();
  server.requests.length = 0;
  server.rule = ({ path }, next) =>
    names.some((name) => path.includes(`/${name}`)) ? json({}, 503) : next();
  await app.controller.refresh();
  const paths = server.requests.map(({ path }) => path);
  // The list comes after the waiting entries.
  const sent = paths.slice(
    0,
    paths.findIndex((path) => path.includes('/habit-trackers?'))
  );
  expect(sent.some((path) => path.includes('/milk'))).toBe(true);
  expect(sent.some((path) => path.includes('/juice'))).toBe(false);
  expect(app.state().waiting).toHaveLength(4);
});

test('trying again during a round sends the entry after it', async () => {
  const app = await start();
  await addOffline(app, [1, 2]);
  let turn = 0;
  let retry: Promise<void> | undefined;
  server.rule = ({ method }, next) => {
    if (method !== 'POST') return next();
    turn++;
    if (turn === 1) return json({ error: 'No' }, 400);
    // The first one is stopped by now, and its round still goes on.
    if (turn === 2) {
      const key = app.state().waiting.find(({ stopped }) => stopped)?.key;
      retry = app.controller.retryWaiting(key ?? '');
    }
    return next();
  };
  await app.controller.refresh();
  await retry;
  expect(retry).toBeDefined();
  expect(stored().sort()).toEqual([
    [TODAY, 1],
    [TODAY, 2],
  ]);
  expect(app.state().waiting).toEqual([]);
});

test('an entry the phone cannot delete is still waiting, and is said', async () => {
  const app = await start();
  await addOffline(app, [2]);
  const key = app.state().waiting[0]?.key ?? '';
  phone.broken = true;
  await app.controller.dropWaiting(key, false);
  expect(app.state()).toMatchObject({ problem: 'notKept', waiting: [{ key }] });
  phone.broken = false;
  await app.controller.dropWaiting(key, false);
  expect(app.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});

test('a deleted entry stays away when the phone cannot read after that', async () => {
  const app = await start();
  await addOffline(app, [2]);
  const key = app.state().waiting[0]?.key ?? '';
  const { remove } = phone;
  phone.remove = async () => {
    await remove.call(phone);
    phone.unreadable = true;
  };
  await app.controller.dropWaiting(key, false);
  expect(app.state()).toMatchObject({ problem: null, waiting: [] });
  server.rule = null;
  await app.controller.refresh();
  expect(stored()).toEqual([]);
});

test('asks for the totals of the day on the phone', async () => {
  server.now = new Date('2026-06-10T17:30:00Z');
  const app = await start();
  app.controller.openHabit('water');
  await app.controller.refresh();
  for (const { path } of server.requests) {
    expect(path).toContain('?scope=self&today=2026-06-11');
  }
});

test('an entry says when it was logged, not when it was sent', async () => {
  const app = await start();
  const logged = server.now.toISOString();
  await addOffline(app, [2]);
  server.now = new Date('2026-06-10T12:00:00Z');
  server.rule = null;
  await app.controller.refresh();
  expect(server.entries).toMatchObject([{ occurred_at: logged }]);
});

describe('saving again in the same form', () => {
  const says = (value: number) => ({
    entryDate: TODAY,
    values: { value },
    note: null,
    tags: [],
  });

  async function openForm() {
    const app = await start();
    app.controller.openForm('water');
    const { form } = app.state();
    if (!form) throw new Error('no form');
    await form.load();
    const close = async () => {
      app.controller.closeForm();
      await app.controller.refresh();
    };
    return { ...app, form, close };
  }

  test('after an ended session logs one entry', async () => {
    const { form, close } = await openForm();
    endSession();
    expect(await form.save(says(2))).toBe('signInAgain');
    expect(phone.value).not.toBeNull();
    server.rule = null;
    expect(await form.save(says(2))).toBe('saved');
    await close();
    expect(stored()).toEqual([[TODAY, 2]]);
    expect(phone.value).toBeNull();
  });

  test.each([
    ['the server has too many requests', 'rateLimited'],
    ['the connection is lost before it is sent', 'offline'],
  ] as const)(
    'after an ended session keeps one entry when %s',
    async (_, outcome) => {
      const { form, close, entries } = await openForm();
      const kept = () => entries.for(ME, WS).read();
      endSession();
      expect(await form.save(says(2))).toBe('signInAgain');
      const first = await kept();
      expect(first).toHaveLength(1);

      const { token } = server;
      server.rule = ({ method }, next) => {
        if (method === 'POST') return json({}, 429);
        if (outcome === 'offline') {
          server.token = async () => {
            throw new OfflineError();
          };
        }
        return next();
      };
      expect(await form.save(says(5))).toBe(outcome);
      expect(await kept()).toEqual(first);

      server.rule = null;
      server.token = token;
      expect(await form.save(says(5))).toBe('saved');
      await close();
      expect(stored()).toEqual([[TODAY, 5]]);
      expect(phone.value).toBeNull();
    }
  );

  test('after an ended session takes a corrected amount', async () => {
    const { form, close } = await openForm();
    endSession();
    expect(await form.save(says(2))).toBe('signInAgain');
    // The server refuses the first amount, and takes the corrected one.
    server.rule = ({ body, method }, next) =>
      method === 'POST' && (body.values as { value: number }).value === 2
        ? json({ error: 'Invalid entry' }, 400)
        : next();
    expect(await form.save(says(2))).toBe('refused');
    expect(await form.save(says(5))).toBe('saved');
    await close();
    expect(stored()).toEqual([[TODAY, 5]]);
    expect(phone.value).toBeNull();
  });

  const denials = [
    ['access is refused', 'forbidden', json({ error: 'No' }, 403)],
    [
      'a security check is not passed',
      'securityCheck',
      { status: 403, body: '{}', headers: { 'x-abuse-challenge': '1' } },
    ],
  ] as const;

  test.each(denials)(
    'an entry a round sends during the first save stays one when %s',
    async (_, outcome, answer) => {
      const { form, close, controller } = await openForm();
      server.challenge.failNext = true;
      server.rule = async ({ method }, next) => {
        if (method !== 'POST') return next();
        server.rule = null;
        await controller.refresh();
        return answer;
      };
      expect(await form.save(says(2))).toBe(outcome);
      expect(stored()).toEqual([[TODAY, 2]]);
      expect(await form.save(says(5))).toBe('saved');
      await close();
      expect(stored()).toEqual([[TODAY, 5]]);
      expect(phone.value).toBeNull();
    }
  );

  test('a wrong date on the phone keeps what the phone has', async () => {
    const { form } = await openForm();
    endSession();
    expect(await form.save(says(2))).toBe('signInAgain');
    server.rule = () => json({ error: 'Invalid request' }, 400);
    expect(await form.save(says(2))).toBe('kept');
    expect(phone.value).not.toBeNull();
  });

  test.each(denials)(
    'an entry a round has sent stays one entry when %s',
    async (_, outcome, answer) => {
      const { form, close, controller } = await openForm();
      endSession();
      expect(await form.save(says(2))).toBe('signInAgain');
      server.rule = null;
      await controller.refresh();
      expect(stored()).toEqual([[TODAY, 2]]);

      server.challenge.failNext = true;
      server.rule = ({ method }, next) => (method === 'POST' ? answer : next());
      expect(await form.save(says(5))).toBe(outcome);
      server.rule = null;
      expect(await form.save(says(5))).toBe('saved');
      await close();
      expect(stored()).toEqual([[TODAY, 5]]);
      expect(phone.value).toBeNull();
    }
  );

  test('keeps the latest amount while nothing was sent', async () => {
    const { form, close } = await openForm();
    offline();
    expect(await form.save(says(2))).toBe('kept');
    server.now = new Date('2026-06-10T06:00:00Z');
    expect(await form.save(says(5))).toBe('kept');
    server.rule = null;
    await close();
    expect(stored()).toEqual([[TODAY, 5]]);
    expect(phone.value).toBeNull();
  });

  test('keeps the corrected amount when the first was not kept', async () => {
    const { form, close } = await openForm();
    offline();
    phone.broken = true;
    expect(await form.save(says(2))).toBe('offline');
    phone.broken = false;
    expect(await form.save(says(5))).toBe('kept');
    server.rule = null;
    await close();
    expect(stored()).toEqual([[TODAY, 5]]);
    expect(phone.value).toBeNull();
  });

  test('stays open while a sent amount differs from the new one', async () => {
    const { form, close } = await openForm();
    loseAnswers();
    phone.broken = true;
    expect(await form.save(says(2))).toBe('unconfirmed');
    phone.broken = false;
    expect(await form.save(says(5))).toBe('unconfirmed');
    server.rule = null;
    expect(await form.save(says(5))).toBe('saved');
    await close();
    expect(stored()).toEqual([[TODAY, 5]]);
    expect(phone.value).toBeNull();
  });
});

test('a tick that met an ended session is sent once', async () => {
  const app = await start();
  endSession();
  await app.controller.checkOff('read');
  expect(app.ended).toHaveBeenCalled();
  server.rule = null;
  await app.controller.refresh();
  expect(stored('read')).toEqual([[TODAY, true]]);
  expect(app.state().waiting).toEqual([]);
});

test('a phone that cannot keep the entry says so', async () => {
  const app = await start();
  phone.broken = true;
  await app.controller.quickAdd('water', 1);
  expect(app.state().problem).toBe('notKept');
  expect(server.writes).toHaveLength(0);
});

describe('what the phone keeps', () => {
  const content = {
    entryDate: TODAY,
    values: { value: 1 },
    note: null,
    tags: [],
  };
  const loggedAt = '2026-06-10T05:00:00.000Z';
  const add = (entries: KeptEntries, userId: string, workspaceId: string) =>
    entries.for(userId, workspaceId).add({
      key: `${userId}-${workspaceId}`,
      habitId: 'water',
      content,
      loggedAt,
    });

  test('belongs to one workspace', async () => {
    const entries = new KeptEntries(phone);
    await add(entries, ME, 'one');
    await add(entries, ME, 'two');
    expect(await entries.for(ME, 'one').read()).toMatchObject([
      { key: `${ME}-one` },
    ]);
    await entries.for(ME, 'one').remove(`${ME}-one`);
    expect(await entries.for(ME, 'two').read()).toHaveLength(1);
  });

  test('is deleted once another account signs in', async () => {
    const entries = new KeptEntries(phone);
    await entries.keepOnlyFor(ME);
    await add(entries, ME, WS);
    expect(await entries.unsaved(ME)).toEqual(['habitsEntriesKept']);
    await entries.keepOnlyFor('user-9');
    expect(phone.value).toBeNull();
    // What the earlier account still does must not reach the next one.
    await expect(add(entries, ME, WS)).rejects.toThrow();
    expect(await entries.for(ME, WS).read()).toEqual([]);
    expect(phone.value).toBeNull();
  });

  test('is deleted at sign-out', async () => {
    const entries = new KeptEntries(phone);
    await add(entries, ME, WS);
    await entries.forget();
    expect(phone.value).toBeNull();
    await expect(add(entries, ME, WS)).rejects.toThrow();
  });

  test('has an end, and never drops an entry for a new one', async () => {
    const list = new KeptEntries(phone).for(ME, WS);
    for (let index = 0; index < 200; index++) {
      await list.add({
        key: `key-${index}`,
        habitId: 'water',
        content,
        loggedAt,
      });
    }
    await expect(
      list.add({ key: 'one-more', habitId: 'water', content, loggedAt })
    ).rejects.toThrow();
    expect(await list.read()).toHaveLength(200);
  });

  test.each(['not json', '{"version":9,"entries":[]}'])(
    'is empty when it cannot be read: %s',
    async (value) => {
      phone.value = value;
      expect(await new KeptEntries(phone).for(ME, WS).read()).toEqual([]);
    }
  );
});
