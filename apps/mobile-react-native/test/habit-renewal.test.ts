// A waiting entry that gets a new key while it is sent, because the server will
// never log anything under the first one.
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

const theirs = { occurred_at: '2026-06-10T04:00:00Z' };
const isSettle = (path: string) => path.endsWith('/settle');
const isDetail = (method: string, path: string) =>
  method === 'GET' && /\/habit-trackers\/mood\?/.test(path);

/** What the phone has noted, as the next start of the app finds it. */
const noted = (): { key: string; stopped: string | null }[] =>
  phone.value === null ? [] : JSON.parse(phone.value).entries;

/** 4 was sent and never arrived, and the person wants 2 by now. */
async function replaced() {
  const app = await start();
  const arrive = delayWrite();
  await app.mood(4);
  await app.mood(2);
  const key = app.state().waiting[0]?.key ?? '';
  expect(key).not.toBe('');
  return { app, arrive, key };
}

/** The phone refuses every note until this is called. */
function breakNotes() {
  phone.set = async () => {
    throw new Error('storage');
  };
  return () => {
    Reflect.deleteProperty(phone, 'set');
  };
}

const moodsSentSince = (from: number) =>
  server.writes
    .slice(from)
    .filter(({ path }) => path.includes('/mood/') && !isSettle(path));

/** The person is asked about an empty day, and logs the entry there. */
async function add({ habits, state }: App) {
  const [entry] = state().waiting;
  habits.reviewWaiting(entry?.key ?? '');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { form } = state();
  expect(form?.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  expect(await form?.replaceTheirs()).toBe('saved');
  habits.closeForm();
  await habits.refresh();
}

describe('another entry that appears after the first key was given up', () => {
  /** With `isShort` it is deleted as soon as the phone has read it. */
  function fillAfterSettling(isShort: boolean) {
    let isFilled = false;
    server.rule = ({ method, path }, next) => {
      const answer = next();
      if (isSettle(path)) {
        server.entry('mood', TODAY, 3, theirs);
        isFilled = true;
      } else if (isShort && isFilled && isDetail(method, path)) {
        server.entries = server.entries.filter(
          ({ tracker_id }) => tracker_id !== 'mood'
        );
      }
      return answer;
    };
  }

  test.each([
    ['later', false],
    ['before the round goes on', true],
  ] as const)(
    'is not passed over when it is deleted %s',
    async (_, isShort) => {
      const { app, arrive, key } = await replaced();
      // Gives the round something to go on with.
      await app.add('water', 1);
      const before = server.writes.length;
      fillAfterSettling(isShort);
      await app.habits.refresh();
      expect(stored('water')).toEqual([[TODAY, 1]]);
      expect(app.state().waiting).toMatchObject([
        { stopped: 'changed', content: { values: { rating: 2 } } },
      ]);
      const [entry] = noted();
      expect(entry).toMatchObject({ stopped: 'changed' });
      expect(entry?.key).not.toBe(key);

      server.entries = [];
      server.rule = null;
      await app.habits.refresh();
      await app.habits.refresh();
      app.close();
      const next = await start();
      await next.habits.refresh();
      expect(moodsSentSince(before)).toEqual([]);
      expect(stored('mood')).toEqual([]);
      expect(next.state().waiting).toMatchObject([
        { key: entry?.key, stopped: 'changed' },
      ]);

      await add(next);
      expect(stored('mood')).toEqual([[TODAY, 2]]);
      expect(next.state().waiting).toEqual([]);
      expect(phone.value).toBeNull();
      expect(arrive().status).toBe(409);
      expect(stored('mood')).toEqual([[TODAY, 2]]);
    }
  );

  test('is not passed over when the phone cannot note it', async () => {
    const { app } = await replaced();
    const before = server.writes.length;
    let repair = () => {};
    fillAfterSettling(true);
    const fill = server.rule;
    server.rule = (request, next) => {
      const answer = fill?.(request, next) ?? next();
      // By now the phone keeps the entry under its new key.
      if (stored('mood').length === 0 && noted()[0]?.stopped) {
        repair = breakNotes();
      }
      return answer;
    };
    await app.habits.refresh();
    server.rule = null;
    await app.habits.refresh();
    app.close();
    repair();
    const next = await start();
    expect(moodsSentSince(before)).toEqual([]);
    expect(next.state().waiting).toMatchObject([{ stopped: 'changed' }]);
    await add(next);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });
});

describe('a round that ends early', () => {
  const offlineAfterSettling = () => {
    server.rule = ({ path }, next) => {
      const answer = next();
      if (isSettle(path)) offline();
      return answer;
    };
  };

  test('sends the entry later when only the connection was gone', async () => {
    const { app, key } = await replaced();
    offlineAfterSettling();
    await app.habits.refresh();
    const [entry] = noted();
    expect(entry).toMatchObject({ stopped: null });
    expect(entry?.key).not.toBe(key);
    expect(app.state().waiting).toMatchObject([
      { key: entry?.key, stopped: null },
    ]);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    expect(phone.value).toBeNull();
  });

  test('asks when the app ended before the day was read again', async () => {
    const { app } = await replaced();
    let atTheEnd: string | null = null;
    let isSettled = false;
    server.rule = ({ method, path }, next) => {
      if (isSettled && isDetail(method, path)) {
        atTheEnd = phone.value;
        app.close();
        offline();
        throw new Error('the app ended');
      }
      isSettled ||= isSettle(path);
      return next();
    };
    await app.habits.refresh();
    expect(atTheEnd).not.toBeNull();
    phone.value = atTheEnd;
    server.rule = null;
    const next = await start();
    expect(stored('mood')).toEqual([]);
    expect(next.state().waiting).toMatchObject([
      { stopped: 'changed', content: { values: { rating: 2 } } },
    ]);
    await add(next);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });

  test('does not bring back what was undone meanwhile', async () => {
    const { app } = await replaced();
    let isSettled = false;
    server.rule = async ({ method, path }, next) => {
      if (isSettled && isDetail(method, path)) {
        isSettled = false;
        await app.kept.takeBack(noted()[0]?.key ?? '');
      }
      isSettled ||= isSettle(path);
      return next();
    };
    await app.habits.refresh();
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([]);
    expect(phone.value).toBeNull();
  });
});

describe('the app ends while the entry is sent under its new key', () => {
  test.each([
    ['mood', 'before', 4, 2],
    ['mood', 'after', 4, 2],
    ['water', 'before', 1, 3],
    ['water', 'after', 1, 3],
  ] as const)(
    '%s, directly %s the server has it',
    async (id, moment, first, wanted) => {
      const app = await start();
      const arrive = delayWrite();
      await app.add(id, first);
      const [sent] = app.state().waiting;
      if (!sent) throw new Error('nothing is waiting');
      const [metric = ''] = Object.keys(sent.content.values);
      await app.habits.changeWaiting(sent.key, {
        ...sent.content,
        values: { [metric]: wanted },
      });
      let atTheEnd: string | null = null;
      server.rule = ({ method, path }, next) => {
        if (method === 'GET' || isSettle(path)) return next();
        // The new key is on the phone before anything leaves under it.
        expect(noted()).toMatchObject([
          { key: server.writes.at(-1)?.body.idempotency_key, stopped: null },
        ]);
        atTheEnd = phone.value;
        if (moment === 'after') next();
        app.close();
        offline();
        throw new Error('the app ended');
      };
      await app.habits.refresh();
      expect(atTheEnd).not.toBeNull();
      phone.value = atTheEnd;
      server.rule = null;

      const again = await start();
      expect(stored(id)).toEqual([[TODAY, wanted]]);
      expect(again.state().waiting).toEqual([]);
      expect(phone.value).toBeNull();
      expect(arrive().status).toBe(409);
      expect(stored(id)).toEqual([[TODAY, wanted]]);
    }
  );

  test('a lost answer is asked about under the new key', async () => {
    const { app, key } = await replaced();
    server.rule = ({ method, path }, next) => {
      const answer = next();
      if (method === 'GET' || isSettle(path)) return answer;
      offline();
      throw new Error('connection lost');
    };
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    const renewed = noted()[0]?.key;
    expect(renewed).not.toBe(key);
    await app.mood(5);
    const before = server.writes.length;
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 5]]);
    const asked = server.writes
      .slice(before)
      .filter(({ path }) => isSettle(path))
      .map(({ body }) => body.idempotency_key);
    expect(asked).toEqual([renewed]);
  });
});

test('a form keeps what was typed last when the connection goes', async () => {
  const app = await start();
  app.habits.openForm('mood', null, TODAY);
  const { form } = app.state();
  if (!form) throw new Error('no form');
  await form.load();
  const typed = (rating: number) => ({
    entryDate: TODAY,
    values: { rating },
    note: 'Typed',
    tags: [],
  });
  delayWrite();
  expect(await form.save(typed(4))).toBe('kept');
  server.rule = ({ path }, next) => {
    const answer = next();
    if (isSettle(path)) offline();
    return answer;
  };
  expect(await form.save(typed(2))).toBe('kept');
  expect(noted()).toMatchObject([
    { stopped: null, content: { values: { rating: 2 } } },
  ]);
  server.rule = null;
  app.habits.closeForm();
  await app.habits.refresh();
  expect(stored('mood')).toEqual([[TODAY, 2]]);
});

describe('a phone that cannot note that an entry has to wait', () => {
  /** The phone kept 4, and the day has 3 from another device. */
  async function unkept() {
    const app = await start();
    offline();
    await app.mood(4);
    server.entry('mood', TODAY, 3, theirs);
    server.rule = null;
    const repair = breakNotes();
    await app.habits.refresh();
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
    expect(noted()).toMatchObject([{ stopped: null }]);
    server.entries = [];
    return { app, repair, key: noted()[0]?.key ?? '' };
  }

  test('sends nothing, and notes it once it can', async () => {
    const { app, repair } = await unkept();
    const before = server.writes.length;
    await app.habits.refresh();
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
    repair();
    await app.habits.refresh();
    expect(noted()).toMatchObject([{ stopped: 'changed' }]);
    app.close();
    const next = await start();
    expect(moodsSentSince(before)).toEqual([]);
    expect(stored('mood')).toEqual([]);
    await add(next);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
  });

  test('sends it when the person tries again', async () => {
    const { app, repair, key } = await unkept();
    repair();
    await app.habits.retryWaiting(key);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toEqual([]);
  });

  test('sends what the person enters instead', async () => {
    const { app, repair, key } = await unkept();
    repair();
    const [entry] = app.state().waiting;
    if (!entry) throw new Error('nothing is waiting');
    const values = { rating: 2 };
    await app.habits.changeWaiting(key, { ...entry.content, values });
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    expect(app.state().waiting).toEqual([]);
  });
});
