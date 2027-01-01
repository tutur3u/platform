// Another mood in the place of one that the phone may have sent already.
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

/** The person compares both and takes the one on the phone. */
async function choose(
  { habits, state }: Awaited<ReturnType<typeof start>>,
  key = ''
) {
  habits.reviewWaiting(key);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { form } = state();
  expect(form?.getSnapshot().conflict).toMatchObject({ kind: 'changed' });
  expect(await form?.replaceTheirs()).toBe('saved');
  habits.closeForm();
  await habits.refresh();
}

describe('another mood for a day', () => {
  test('a mood that cannot be replaced stays', async () => {
    const app = await start();
    offline();
    await app.mood(4);
    phone.broken = true;
    await app.mood(2);
    expect(app.state()).toMatchObject({
      problem: 'notKept',
      waiting: [{ content: { values: { rating: 4 } } }],
    });
    phone.broken = false;
    app.close();
    server.rule = null;
    await start();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
  });

  test('takes one write, which never leaves the phone without a mood', async () => {
    const app = await start();
    offline();
    await app.mood(4);
    const { set } = phone;
    const written: unknown[] = [];
    phone.set = async (value) => {
      written.push(
        JSON.parse(value).entries.map(
          ({ content }: { content: { values: object } }) => content.values
        )
      );
      await set.call(phone, value);
    };
    const remove = jest.spyOn(phone, 'remove');
    await app.mood(2);
    expect(written).toEqual([[{ rating: 2 }]]);
    expect(remove).not.toHaveBeenCalled();
    app.close();
    server.rule = null;
    await start();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });

  test('replaces one whose answer was lost, also after a restart', async () => {
    const first = await start();
    loseConnection();
    await first.mood(4);
    await first.mood(2);
    await first.mood(5);
    first.close();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    server.rule = null;
    const second = await start();
    expect(stored('mood')).toEqual([[TODAY, 5]]);
    expect(second.state()).toMatchObject({ waiting: [], problem: null });
    expect(phone.value).toBeNull();
  });

  test('a change with a lost answer is compared, and then replaced', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    loseConnection();
    await app.mood(2);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    offline();
    await app.mood(5);
    server.rule = null;
    await app.habits.refresh();
    // Nothing proves that the change to 2 was this phone's.
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    const [entry] = app.state().waiting;
    expect(entry).toMatchObject({
      stopped: 'changed',
      content: { values: { rating: 5 } },
    });
    await choose(app, entry?.key);
    expect(stored('mood')).toEqual([[TODAY, 5]]);
    expect(phone.value).toBeNull();
  });

  test('a mood deleted elsewhere does not take the new one along', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    await app.mood(2);
    server.entries = [];
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    expect(app.state().waiting).toEqual([]);
    expect(phone.value).toBeNull();
  });

  test('a mood from another device is compared, not replaced', async () => {
    const app = await start();
    offline();
    await app.mood(4);
    await app.mood(2);
    server.entry('mood', TODAY, 3);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
  });

  /** 4 never got there, as far as the phone knows, and 2 took its place. */
  async function replaced() {
    const app = await start();
    const arrive = delayWrite();
    await app.mood(4);
    await app.mood(2);
    expect(app.state().waiting).toMatchObject([
      { content: { values: { rating: 2 } }, sent: [{ values: { rating: 4 } }] },
    ]);
    return { app, arrive };
  }

  test.each([1, 2])(
    'an app that ends at write %d of the repeat keeps the new mood',
    async (last) => {
      const { app, arrive } = await replaced();
      const { set } = phone;
      const wanted: unknown[] = [];
      phone.set = async (value) => {
        wanted.push(
          ...JSON.parse(value).entries.map(
            ({ content }: { content: { values: object } }) => content.values
          )
        );
        await set.call(phone, value);
      };
      let writes = 0;
      server.rule = ({ method }, next) => {
        if (method === 'GET') return next();
        if (++writes < last) return next();
        app.close();
        offline();
        throw new Error('the app ended');
      };
      await app.habits.refresh();
      expect(writes).toBe(last);
      for (const values of wanted) expect(values).toEqual({ rating: 2 });
      phone.set = set;
      server.rule = null;
      await start();
      expect(stored('mood')).toEqual([[TODAY, 2]]);
      expect(phone.value).toBeNull();
      expect(arrive().status).toBe(409);
      expect(stored('mood')).toEqual([[TODAY, 2]]);
    }
  );

  test('the same mood from another device is not taken for its own', async () => {
    const { app } = await replaced();
    server.entry('mood', TODAY, 4, { occurred_at: '2026-06-10T04:00:00Z' });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(server.writes.some(({ method }) => method === 'PATCH')).toBe(false);
    expect(app.state().waiting).toMatchObject([
      { stopped: 'changed', content: { values: { rating: 2 } } },
    ]);
  });

  test('the same mood logged over its own is compared as well', async () => {
    const { app, arrive } = await replaced();
    arrive();
    Object.assign(server.entries[0] ?? {}, {
      occurred_at: '2026-06-10T05:30:00Z',
      updated_at: '2026-06-10T05:30:00Z',
    });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
  });

  test('a mood logged elsewhere at the last moment is not replaced', async () => {
    const { app } = await replaced();
    let left = 1;
    server.rule = ({ path }, next) => {
      // After the phone saw an empty day, and before its entry gets there.
      if (path.endsWith('/if-absent') && left-- > 0) {
        server.entry('mood', TODAY, 3, { occurred_at: '2026-06-10T04:00:00Z' });
      }
      return next();
    };
    await app.habits.refresh();
    expect(left).toBe(0);
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    const [entry] = app.state().waiting;
    expect(app.state().waiting).toHaveLength(1);
    expect(entry).toMatchObject({
      stopped: 'changed',
      content: { values: { rating: 2 } },
    });
    await choose(app, entry?.key);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    expect(phone.value).toBeNull();
  });

  test('is never sent in a way that could replace another', async () => {
    const { app } = await replaced();
    server.rule = null;
    server.canLogOnlyNew = false;
    const before = server.writes.length;
    await app.habits.refresh();
    app.close();
    const next = await start();
    expect(stored('mood')).toEqual([]);
    for (const { path } of server.writes.slice(before)) {
      expect(path).toMatch(/\/(settle|if-absent)$/);
    }
    expect(next.state().waiting).toMatchObject([
      { stopped: null, onlyNew: true, content: { values: { rating: 2 } } },
    ]);
    server.canLogOnlyNew = true;
    await next.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });

  test('waits while the server cannot say what became of the first', async () => {
    const { app } = await replaced();
    server.rule = null;
    server.canSettle = false;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([]);
    expect(app.state().waiting).toMatchObject([
      { stopped: null, content: { values: { rating: 2 } } },
    ]);
    server.canSettle = true;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });

  test('a replaced mood can be undone', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    await app.mood(2);
    await app.undo('mood');
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([]);
    expect(phone.value).toBeNull();
  });
});
