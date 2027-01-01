// Changing a waiting entry while the phone is settling or sending it.
// Synthetic fixtures only. No real people or habits.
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
});
