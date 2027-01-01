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

beforeEach(reset);

type App = Awaited<ReturnType<typeof start>>;
const keyOf = (app: App) => app.state().waiting[0]?.key ?? '';
const deletions = () =>
  server.writes.filter(({ method }) => method === 'DELETE');

test('what never left the phone is deleted there, at once', async () => {
  const app = await start();
  offline();
  await app.add('water', 2);
  expect(await app.habits.dropWaiting(keyOf(app), false)).toBe(true);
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
      expect(await app.habits.dropWaiting(key, false)).toBe(false);
      expect(app.state()).toMatchObject({ waiting: [{ key }], undoing: [] });
      server.rule = null;
      await app.habits.refresh();
      expect(deletions()).toEqual([]);
      expect(stored(id)).toEqual([[TODAY, value]]);
      expect(app.state().waiting).toEqual([]);
    });

    test('is deleted there once, however often and wherever it is asked', async () => {
      const { app, key } = await saved();
      expect(await app.habits.dropWaiting(key, true)).toBe(true);
      const undoing = [{ key, undone: true, stopped: null }];
      for (const alsoSent of [true, false, true]) {
        expect(await app.habits.dropWaiting(key, alsoSent)).toBe(true);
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
  }
);
