// Changing a waiting entry while the phone is settling or sending it.
// Synthetic fixtures only. No real people or habits.
import { json } from './fakes';
import {
  delayWrite,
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
type Id = 'water' | 'mood';
const METRIC = { water: 'value', mood: 'rating' } as const;
const isSettle = (path: string) => path.endsWith('/settle');
const entryOf = (app: App) => {
  const [entry] = app.state().waiting;
  if (!entry) throw new Error('nothing is waiting');
  return entry;
};

/** Returns as soon as the phone has noted it, while the round goes on. */
async function edit(app: App, id: Id, value: number) {
  const entry = entryOf(app);
  const isKept = await app.habits.changeWaiting(entry.id, {
    ...entry.content,
    values: { [METRIC[id]]: value },
  });
  expect(isKept).toBe(true);
}

/** What was sent to log or change an entry, in order. */
const sentSince = (from: number, id: Id) =>
  server.writes
    .slice(from)
    .filter(({ path }) => !isSettle(path))
    .map(({ method, body }) => [
      method,
      (body.values as Record<string, unknown>)[METRIC[id]],
    ]);

describe.each([
  ['water', [1, 3, 5]],
  ['mood', [4, 2, 5]],
] as const)('%s', (id, [first, second, latest]) => {
  /** `first` was sent and never arrived, and the person wants `second` now. */
  async function replaced() {
    const app = await start();
    const arrive = delayWrite();
    await app.add(id, first);
    await edit(app, id, second);
    await app.habits.settled();
    return { app, arrive, before: server.writes.length };
  }

  /** Nothing of `first` and `second` comes back later. */
  async function expectLatest(app: App, arrive: () => { status: number }) {
    expect(stored(id)).toEqual([[TODAY, latest]]);
    expect(app.state()).toMatchObject({ waiting: [], undoing: [] });
    expect(phone.value).toBeNull();
    expect(arrive().status).toBe(409);
    app.close();
    const next = await start();
    await next.habits.refresh();
    expect(stored(id)).toEqual([[TODAY, latest]]);
  }

  test.each([
    ['while the first key is settled', 'settle'],
    ['before it is sent under the new key', 'read'],
  ] as const)('only the latest value is sent, changed %s', async (_, at) => {
    const { app, arrive, before } = await replaced();
    let isSettled = false;
    let isEdited = false;
    server.rule = async ({ method, path }, next) => {
      const isNow =
        at === 'settle'
          ? isSettle(path)
          : isSettled && method === 'GET' && path.includes(`/${id}?`);
      const answer = next();
      isSettled ||= isSettle(path);
      if (isNow && !isEdited) {
        isEdited = true;
        expect(JSON.parse(answer.body)).toMatchObject(
          at === 'settle' ? { outcome: 'never_saved' } : {}
        );
        await edit(app, id, latest);
      }
      return answer;
    };
    await app.habits.refresh();
    expect(isEdited).toBe(true);
    expect(sentSince(before, id)).toEqual([['POST', latest]]);
    await expectLatest(app, arrive);
  });

  test('a value that was never sent stays on the phone', async () => {
    const app = await start();
    offline();
    await app.add(id, first);
    const before = server.writes.length;
    let isEdited = false;
    server.rule = async ({ method, path }, next) => {
      const answer = next();
      if (!isEdited && method === 'GET' && path.includes(`/${id}?`)) {
        isEdited = true;
        await edit(app, id, latest);
      }
      return answer;
    };
    await app.habits.refresh();
    expect(isEdited).toBe(true);
    expect(sentSince(before, id)).toEqual([['POST', latest]]);
    expect(stored(id)).toEqual([[TODAY, latest]]);
    expect(phone.value).toBeNull();
  });

  test('a change while it is logged is made to that entry', async () => {
    const { app, arrive, before } = await replaced();
    let isEdited = false;
    server.rule = async ({ method, path }, next) => {
      const answer = next();
      if (!isEdited && method === 'POST' && !isSettle(path)) {
        isEdited = true;
        await edit(app, id, latest);
      }
      return answer;
    };
    await app.habits.refresh();
    expect(isEdited).toBe(true);
    const [posted, ...changes] = sentSince(before, id);
    expect(posted).toEqual(['POST', second]);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.[1]).toBe(latest);
    await expectLatest(app, arrive);
  });

  test('changed and then deleted while it is settled, it is not sent', async () => {
    const { app, arrive, before } = await replaced();
    let isDone = false;
    server.rule = async ({ path }, next) => {
      const answer = next();
      if (!isDone && isSettle(path)) {
        isDone = true;
        const { id: entry } = entryOf(app);
        await edit(app, id, latest);
        expect(await app.habits.dropWaiting(entry, true)).toBe('deleted');
      }
      return answer;
    };
    await app.habits.refresh();
    expect(isDone).toBe(true);
    expect(sentSince(before, id)).toEqual([]);
    expect(stored(id)).toEqual([]);
    expect(phone.value).toBeNull();
    expect(arrive().status).toBe(409);
    expect(stored(id)).toEqual([]);
  });

  describe('a refusal that comes late', () => {
    /**
     * `first` waits without a connection. Then the server refuses each value in
     * `edits` with `status`, after the person has changed it to the one there.
     */
    async function refuse(
      edits: readonly (readonly [value: number, next: number | null])[],
      status = 400
    ) {
      const app = await start();
      offline();
      await app.add(id, first);
      await app.habits.settled();
      const before = server.writes.length;
      server.rule = async ({ method, path, body }, next) => {
        if (method === 'GET' || isSettle(path)) return next();
        const { [METRIC[id]]: value } = body.values as Record<string, unknown>;
        const refused = edits.find(([one]) => one === value);
        if (!refused) return next();
        if (refused[1] !== null) await edit(app, id, refused[1]);
        return json({ error: 'No' }, status);
      };
      await app.habits.refresh();
      await app.habits.settled();
      return { app, sent: () => sentSince(before, id) };
    }

    test('does not stop the corrected value', async () => {
      const { app, sent } = await refuse([[first, latest]]);
      expect(sent()).toEqual([
        ['POST', first],
        ['POST', latest],
      ]);
      expect(stored(id)).toEqual([[TODAY, latest]]);
      expect(app.state().waiting).toEqual([]);
      expect(phone.value).toBeNull();
    });

    test('leaves each of several corrections its own turn', async () => {
      const { app, sent } = await refuse([
        [first, second],
        [second, latest],
      ]);
      expect(sent()).toEqual([
        ['POST', first],
        ['POST', second],
        ['POST', latest],
      ]);
      expect(stored(id)).toEqual([[TODAY, latest]]);
      expect(app.state().waiting).toEqual([]);
      expect(phone.value).toBeNull();
    });

    test.each([
      ['what was not changed', [[first, null]], first],
      [
        'a correction that is refused too',
        [
          [first, second],
          [second, null],
        ],
        second,
      ],
    ] as const)('stops %s', async (_, edits, left) => {
      const { app, sent } = await refuse(edits);
      const values = edits.map(([value]) => ['POST', value]);
      expect(sent()).toEqual(values);
      const stopped = {
        stopped: 'refused',
        content: { values: { [METRIC[id]]: left } },
      };
      expect(app.state().waiting).toMatchObject([stopped]);
      await app.habits.refresh();
      app.close();
      const next = await start();
      await next.habits.refresh();
      expect(sent()).toEqual(values);
      expect(next.state().waiting).toMatchObject([stopped]);
      expect(stored(id)).toEqual([]);
    });

    test('stops any value when the account may not log it', async () => {
      const { app, sent } = await refuse([[first, latest]], 403);
      await app.habits.refresh();
      expect(sent()).toEqual([['POST', first]]);
      expect(app.state().waiting).toMatchObject([
        {
          stopped: 'refused',
          content: { values: { [METRIC[id]]: latest } },
        },
      ]);
      expect(stored(id)).toEqual([]);
    });
  });
});

test('a refusal the phone could not note does not stop a later correction', async () => {
  const app = await start();
  offline();
  await app.add('water', 1);
  await app.habits.settled();
  server.rule = ({ method, path }, next) => {
    if (method === 'GET' || isSettle(path)) return next();
    phone.set = async () => {
      throw new Error('storage');
    };
    return json({ error: 'No' }, 400);
  };
  await app.habits.refresh();
  expect(app.state().waiting).toMatchObject([{ stopped: 'refused' }]);
  const { length } = server.writes;
  await app.habits.refresh();
  expect(server.writes).toHaveLength(length);
  Reflect.deleteProperty(phone, 'set');
  server.rule = null;
  await edit(app, 'water', 5);
  await app.habits.refresh();
  await app.habits.settled();
  expect(stored('water')).toEqual([[TODAY, 5]]);
  expect(app.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});
