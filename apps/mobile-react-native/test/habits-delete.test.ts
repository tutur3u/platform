// Deleting what waits on the phone, which the server may have already.
// Synthetic fixtures only. No real people or habits.
import {
  delayWrite,
  loseConnection,
  offline,
  phone,
  reset,
  server,
  start,
  stored,
  TODAY,
} from './habit-phone';
import { partOf } from './kept-entry';

beforeEach(reset);

type App = Awaited<ReturnType<typeof start>>;
const keyOf = (app: App) => app.state().waiting[0]?.key ?? '';
const isSettle = (path: string) => path.endsWith('/settle');
const noted = (): { key: string }[] =>
  phone.value === null ? [] : partOf(phone.value).entries;
const deletions = () =>
  server.writes.filter(({ method }) => method === 'DELETE');

test('what never left the phone is deleted there, at once', async () => {
  const app = await start();
  offline();
  await app.add('water', 2);
  expect(await app.habits.dropWaiting(keyOf(app), false)).toBe('deleted');
  expect(phone.value).toBeNull();
  server.rule = null;
  const before = server.writes.length;
  await app.habits.refresh();
  expect(server.writes).toHaveLength(before);
  expect(stored('water')).toEqual([]);
});

describe.each([
  ['water', 2],
  ['mood', 4],
] as const)(
  '%s that the server saved without the phone knowing',
  (id, value) => {
    async function saved() {
      const app = await start();
      loseConnection();
      await app.add(id, value);
      expect(stored(id)).toEqual([[TODAY, value]]);
      return { app, key: keyOf(app) };
    }

    test('stays everywhere without agreement to delete it there', async () => {
      const { app, key } = await saved();
      expect(await app.habits.dropWaiting(key, false)).toBe('sent');
      expect(app.state()).toMatchObject({ waiting: [{ key }], undoing: [] });
      server.rule = null;
      await app.habits.refresh();
      expect(deletions()).toEqual([]);
      expect(stored(id)).toEqual([[TODAY, value]]);
      expect(app.state().waiting).toEqual([]);
    });

    test('is deleted there once, however often and wherever it is asked', async () => {
      const { app, key } = await saved();
      expect(await app.habits.dropWaiting(key, true)).toBe('deleted');
      const undoing = [{ key, undone: true, stopped: null }];
      for (const alsoSent of [true, false, true]) {
        expect(await app.habits.dropWaiting(key, alsoSent)).toBe('deleted');
        expect(app.state()).toMatchObject({ waiting: [], undoing });
      }
      expect(deletions()).toEqual([]);
      app.close();

      // Still offline, and then with a connection.
      const second = await start();
      await second.habits.dropWaiting(key, true);
      second.close();
      expect(phone.value).not.toBeNull();
      server.rule = null;
      const third = await start();
      expect(stored(id)).toEqual([]);
      expect(deletions()).toHaveLength(1);
      expect(phone.value).toBeNull();

      // Nothing that is logged after that is deleted by another press.
      server.entry(id, TODAY, value, { occurred_at: '2026-06-10T04:00:00Z' });
      await third.habits.dropWaiting(key, true);
      await third.habits.settled();
      expect(deletions()).toHaveLength(1);
      expect(stored(id)).toEqual([[TODAY, value]]);
    });

    test('a request that arrives after all that logs nothing', async () => {
      const app = await start();
      const arrive = delayWrite();
      await app.add(id, value);
      const key = keyOf(app);
      await app.habits.dropWaiting(key, true);
      await app.habits.dropWaiting(key, true);
      app.close();
      (await start()).close();
      expect(phone.value).not.toBeNull();
      server.rule = null;
      const next = await start();
      expect(phone.value).toBeNull();
      expect(arrive().status).toBe(409);
      await next.habits.refresh();
      expect(stored(id)).toEqual([]);
    });

    test('stays on the phone until an archived habit can be asked', async () => {
      const { app, key } = await saved();
      const tracker = server.trackers.find((row) => row.id === id);
      if (!tracker) throw new Error(`no ${id}`);
      tracker.archived_at = '2026-06-10T05:00:00Z';
      server.rule = null;
      await app.habits.refresh();
      expect(app.state().waiting).toMatchObject([{ key, stopped: 'gone' }]);
      expect(await app.habits.dropWaiting(key, false)).toBe('sent');
      expect(await app.habits.dropWaiting(key, true)).toBe('deleted');
      await app.habits.refresh();
      app.close();

      const next = await start();
      for (const alsoSent of [false, true]) {
        await next.habits.dropWaiting(key, alsoSent);
        await next.habits.refresh();
        expect(next.state()).toMatchObject({
          waiting: [],
          undoing: [{ key, stopped: 'gone' }],
        });
        expect(noted()).toMatchObject([{ key, undone: true }]);
      }
      expect(deletions()).toEqual([]);
      expect(stored(id)).toEqual([[TODAY, value]]);

      tracker.archived_at = null;
      await next.habits.retryWaiting(key);
      expect(deletions()).toHaveLength(1);
      expect(stored(id)).toEqual([]);
      expect(phone.value).toBeNull();
    });
  }
);

describe('an entry that meets another one while it is sent', () => {
  const theirs = { occurred_at: '2026-06-10T04:00:00Z' };
  const undone = { undone: true, stopped: null };
  const cannotSettle = () => {
    server.rule = ({ path }, next) => {
      if (isSettle(path)) throw new Error('connection lost');
      return next();
    };
  };

  /** Kept without a connection. `onSent` runs before the server answers. */
  async function meets(onSent: (app: App, key: string) => unknown) {
    const app = await start();
    offline();
    await app.mood(4);
    const key = keyOf(app);
    let arrive = (): { status: number } => {
      throw new Error('nothing was sent');
    };
    server.rule = async ({ path }, next) => {
      if (isSettle(path)) throw new Error('connection lost');
      if (!path.endsWith('/if-absent')) return next();
      arrive = next;
      server.entry('mood', TODAY, 3, theirs);
      await onSent(app, key);
      const answer = next();
      expect(answer.status).toBe(409);
      return answer;
    };
    await app.habits.refresh();
    await app.habits.settled();
    return { app, key, arrive: () => arrive() };
  }

  test.each(['before', 'after'] as const)(
    'is still taken back when a copy of the request arrives %s that',
    async (moment) => {
      const { app, key, arrive } = await meets(async (sender, sent) => {
        expect(await sender.habits.dropWaiting(sent, true)).toBe('deleted');
      });
      // The answer was about logging it, not about taking it back.
      expect(noted()).toMatchObject([{ key, ...undone }]);
      expect(app.state()).toMatchObject({
        waiting: [],
        undoing: [{ key, ...undone }],
      });
      app.close();

      const second = await start();
      await second.habits.dropWaiting(key, false);
      await second.habits.settled();
      expect(noted()).toMatchObject([{ key, ...undone }]);
      second.close();

      if (moment === 'before') {
        server.entries = [];
        expect(arrive().status).toBe(201);
        expect(stored('mood')).toEqual([[TODAY, 4]]);
      }
      server.rule = null;
      await start();
      expect(phone.value).toBeNull();
      if (moment === 'after') {
        expect(stored('mood')).toEqual([[TODAY, 3]]);
        server.entries = [];
        expect(arrive().status).toBe(409);
      }
      expect(stored('mood')).toEqual([]);
    }
  );

  test.each([false, true])(
    'is taken back after the phone could not note the answer (while it is noted: %s)',
    async (isMeanwhile) => {
      const { app, key } = await meets(() => {
        phone.set = async () => {
          throw new Error('storage');
        };
      });
      Reflect.deleteProperty(phone, 'set');
      expect(app.state().waiting).toMatchObject([{ key, stopped: 'changed' }]);
      expect(noted()).toMatchObject([{ undone: false, stopped: null }]);
      cannotSettle();
      if (isMeanwhile) {
        const { read } = app.kept;
        // Taken back between reading the entry and noting the answer.
        const spy = jest.spyOn(app.kept, 'read');
        spy.mockImplementationOnce(async () => {
          const entries = await read();
          expect(await app.kept.drop(key, true)).toBe('deleted');
          return entries;
        });
      } else expect(await app.habits.dropWaiting(key, true)).toBe('deleted');
      await app.habits.refresh();
      await app.habits.settled();
      expect(noted()).toMatchObject([{ key, ...undone }]);
      expect(app.state().undoing).toMatchObject([{ key, ...undone }]);

      server.rule = null;
      await app.habits.refresh();
      expect(phone.value).toBeNull();
      expect(stored('mood')).toEqual([[TODAY, 3]]);
    }
  );
});

describe.each([
  ['water', 1, 3],
  ['mood', 4, 2],
] as const)('%s that gets another key', (id, first, wanted) => {
  /** `first` was sent and never arrived. `onRenewed` runs under the new key. */
  async function renewed(
    moment: 'before' | 'after',
    onRenewed: (app: App, entry: string) => Promise<void>
  ) {
    const app = await start();
    const arrive = delayWrite();
    await app.add(id, first);
    const [entry] = app.state().waiting;
    if (!entry) throw new Error('nothing is waiting');
    const [metric = ''] = Object.keys(entry.content.values);
    await app.habits.changeWaiting(entry.id, {
      ...entry.content,
      values: { [metric]: wanted },
    });
    let isSettled = false;
    let isDone = false;
    const run = async () => {
      isDone = true;
      expect(noted()).toHaveLength(1);
      expect(noted()).not.toMatchObject([{ key: entry.key }]);
      await onRenewed(app, entry.id);
    };
    server.rule = async ({ method, path }, next) => {
      const isRead = method === 'GET' && path.includes(`/${id}?`);
      if (isSettled && !isDone && isRead && moment === 'before') await run();
      const answer = next();
      const isSent = method === 'POST' && !isSettle(path);
      if (isSettled && !isDone && isSent && moment === 'after') await run();
      isSettled ||= isSettle(path);
      return answer;
    };
    await app.habits.refresh();
    await app.habits.refresh();
    expect(isDone).toBe(true);
    return { app, entry, arrive };
  }

  test.each([
    ['deleted', 'before'],
    ['deleted', 'after'],
    ['undone', 'before'],
    ['undone', 'after'],
  ] as const)(
    'is %s for good when that is %s it was sent',
    async (action, moment) => {
      const { app, arrive } = await renewed(moment, async (now, entry) => {
        if (action === 'undone') {
          expect(await now.habits.takeBack(entry)).toBe(true);
        } else {
          expect(await now.habits.dropWaiting(entry, true)).toBe('deleted');
        }
      });
      expect(phone.value).toBeNull();
      expect(app.state()).toMatchObject({ waiting: [], undoing: [] });
      expect(stored(id)).toEqual([]);
      expect(deletions()).toHaveLength(moment === 'after' ? 1 : 0);
      expect(arrive().status).toBe(409);
      expect(stored(id)).toEqual([]);
    }
  );

  test('asks again when the person agreed to less', async () => {
    const { entry } = await renewed('after', async ({ habits }, one) => {
      expect(await habits.dropWaiting(one, false)).toBe('sent');
    });
    expect(stored(id)).toEqual([[TODAY, wanted]]);
    const next = await start();
    expect(await next.habits.dropWaiting(entry.id, true)).toBe('missing');
    await next.habits.settled();
    expect(deletions()).toEqual([]);
    expect(stored(id)).toEqual([[TODAY, wanted]]);
  });
});
