// The app ends after the server refused a habit entry, and before the phone
// could note that.
// Synthetic fixtures only. No real people or habits.
import { json } from './fakes';
import {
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

const isSettle = (path: string) => path.endsWith('/settle');

describe.each([
  ['water', 'value', 1, 5],
  ['mood', 'rating', 4, 2],
] as const)('%s', (id, metric, refused, corrected) => {
  const sent = () =>
    server.writes
      .filter(({ path }) => !isSettle(path))
      .map(({ body }) => (body.values as Record<string, unknown>)[metric]);
  /** The key of each of them, in the same order. */
  const keys = () =>
    server.writes
      .filter(({ path }) => !isSettle(path))
      .map(({ body }) => body.idempotency_key);
  const waiting = (stopped: string | null, value: number) => [
    { stopped, content: { values: { [metric]: value } } },
  ];

  /** The phone stores nothing from the refusal until `repair`. */
  async function unnoted() {
    const app = await start();
    offline();
    await app.add(id, refused);
    await app.habits.settled();
    expect(sent()).toEqual([]);
    server.rule = ({ method, path, body }, next) => {
      const values = body.values as Record<string, unknown> | undefined;
      if (method === 'GET' || isSettle(path)) return next();
      if (values?.[metric] !== refused) return next();
      phone.set = async () => {
        throw new Error('storage');
      };
      return json({ error: 'No' }, 400);
    };
    await app.habits.refresh();
    expect(sent()).toEqual([refused]);
    expect(app.state().waiting).toMatchObject(waiting('refused', refused));
    app.close();
    return () => {
      Reflect.deleteProperty(phone, 'set');
      const answer = server.rule;
      // From here on the phone can note the refusal.
      server.rule = async (request, next) => {
        const result = await answer?.(request, next);
        Reflect.deleteProperty(phone, 'set');
        return result ?? next();
      };
    };
  }

  test('sends nothing as long as the phone cannot store', async () => {
    await unnoted();
    for (let round = 0; round < 2; round += 1) {
      const app = await start();
      await app.habits.refresh();
      expect(app.state().waiting).toMatchObject(waiting(null, refused));
      app.close();
    }
    expect(sent()).toEqual([refused]);
    expect(stored(id)).toEqual([]);
  });

  // Nothing on the phone tells a refusal from an answer that was lost. An
  // amount is then sent once more, and the day of the other habit is asked about.
  const [again, reason] = id === 'water' ? [1, 'refused'] : [0, 'changed'];

  test('stops for good once the phone can store again', async () => {
    const repair = await unnoted();
    repair();
    const expected = Array.from({ length: 1 + again }, () => refused);
    for (let round = 0; round < 2; round += 1) {
      const app = await start();
      await app.habits.refresh();
      expect(sent()).toEqual(expected);
      expect(app.state().waiting).toMatchObject(waiting(reason, refused));
      app.close();
    }
    const [key] = keys();
    expect(key).toEqual(expect.stringMatching(/./));
    expect(keys()).toEqual(expected.map(() => key));
    expect(stored(id)).toEqual([]);
  });

  test.each([
    [400, 0],
    [400, 1],
    [403, 0],
    [403, 1],
  ])(
    'is not repeated as new when a %d is followed by %d stored notes',
    async (status, notes) => {
      const app = await start();
      offline();
      await app.add(id, refused);
      await app.habits.settled();
      const store = phone.set.bind(phone);
      const states: { stopped: string | null; checking: boolean }[] = [];
      server.rule = ({ method, path }, next) => {
        if (method === 'GET' || isSettle(path)) return next();
        let left = notes;
        phone.set = async (value) => {
          left -= 1;
          if (left < 0) throw new Error('storage');
          await store(value);
          states.push(...partOf(value).entries);
        };
        return json({ error: 'No' }, status);
      };
      await app.habits.refresh();
      app.close();
      expect(states).toHaveLength(notes);
      // At no moment does the phone have the entry as one that met nothing.
      for (const state of states) {
        expect(state.stopped !== null || state.checking).toBe(true);
      }
      Reflect.deleteProperty(phone, 'set');
      server.rule = null;
      const before = sent().length;
      const next = await start();
      await next.habits.refresh();
      const isLost = notes === 0;
      if (id === 'water' && isLost) {
        // Nothing was noted, as after a lost answer, and the server takes it now.
        expect(sent().slice(before)).toEqual([refused]);
        expect(stored(id)).toEqual([[TODAY, refused]]);
        return;
      }
      expect(sent().slice(before)).toEqual([]);
      expect(stored(id)).toEqual([]);
      expect(next.state().waiting).toMatchObject(
        waiting(isLost ? 'changed' : 'refused', refused)
      );
    }
  );

  test('takes a correction after that', async () => {
    const repair = await unnoted();
    repair();
    const app = await start();
    const [entry] = app.state().waiting;
    if (!entry) throw new Error('nothing is waiting');
    const before = sent().length;
    const earlier = keys();
    await app.habits.changeWaiting(entry.id, {
      ...entry.content,
      values: { [metric]: corrected },
    });
    await app.habits.refresh();
    await app.habits.settled();
    expect(sent().slice(before)).toEqual([corrected]);
    const key = keys().at(-1);
    expect(key).toEqual(expect.stringMatching(/./));
    expect(earlier).not.toContain(key);
    expect(stored(id)).toEqual([[TODAY, corrected]]);
    expect(app.state().waiting).toEqual([]);
    expect(phone.value).toBeNull();
  });
});
