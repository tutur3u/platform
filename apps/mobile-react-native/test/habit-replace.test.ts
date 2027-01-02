// Another mood in the place of one that the phone may have sent already.
// Synthetic fixtures only. No real people or habits.
import {
  delayWrite,
  EARLIER,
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

/** Another device logs after the phone saw an empty day, before it logs. */
function fillAtTheLastMoment(id: string, value: number | boolean) {
  let isFilled = false;
  server.rule = ({ method, path }, next) => {
    if (method === 'POST' && !path.endsWith('/settle') && !isFilled) {
      isFilled = true;
      server.entry(id, TODAY, value, { occurred_at: '2026-06-10T04:00:00Z' });
    }
    return next();
  };
  return () => isFilled;
}

/** The person compares both and takes the one on the phone. */
async function choose(
  { habits, state }: Awaited<ReturnType<typeof start>>,
  key = '',
  kind = 'changed'
) {
  habits.reviewWaiting(key);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { form } = state();
  expect(form?.getSnapshot().conflict).toMatchObject({ kind });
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
        partOf(value).entries.map(
          ({ content }: { content: { values: object } }) => content.values
        )
      );
      await set.call(phone, value);
    };
    const remove = jest.spyOn(phone, 'remove');
    await app.mood(2);
    expect(written.length).toBeGreaterThan(0);
    for (const values of written) expect(values).toEqual([{ rating: 2 }]);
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

  test('a mood deleted elsewhere is not replaced without asking', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    await app.mood(2);
    server.entries = [];
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([]);
    const [entry] = app.state().waiting;
    expect(entry).toMatchObject({
      stopped: 'changed',
      content: { values: { rating: 2 } },
    });
    await choose(app, entry?.key, 'missing');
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
          ...partOf(value).entries.map(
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
    server.elsewhere({ occurred_at: '2026-06-10T05:30:00Z' });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
  });

  test('a mood logged elsewhere at the last moment is not replaced', async () => {
    const { app } = await replaced();
    const isFilled = fillAtTheLastMoment('mood', 3);
    await app.habits.refresh();
    expect(isFilled()).toBe(true);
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
      { stopped: null, content: { values: { rating: 2 } } },
    ]);
    server.canLogOnlyNew = true;
    await next.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
  });

  test('the change names the version that the phone wrote', async () => {
    const { app, arrive } = await replaced();
    arrive();
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    const change = server.writes.find(({ method }) => method === 'PATCH');
    expect(change?.body).toMatchObject({
      expected_revision: 1,
      expected_updated_at: expect.any(String),
    });
  });

  test.each([
    ['proves nothing', () => (server.proof = () => ({}))],
    [
      'leaves out the time of the version',
      () =>
        (server.proof = (_, revision) => ({
          entry: { ...server.entries[0], updated_at: undefined },
          is_own_version: true,
          revision,
        })),
    ],
    [
      'cannot compare the version',
      () =>
        (server.rule = ({ method }, next) =>
          method === 'PATCH' ? { status: 501, body: '{}' } : next()),
    ],
    [
      'has a later one',
      () =>
        (server.rule = ({ method }, next) => {
          const { updated_at } = server.entries[0] ?? {};
          if (method === 'PATCH') server.elsewhere({ updated_at });
          return next();
        }),
    ],
  ])('a server that %s changes nothing', async (_, prepare) => {
    const { app, arrive } = await replaced();
    arrive();
    server.rule = null;
    prepare();
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toMatchObject([
      { stopped: 'changed', content: { values: { rating: 2 } } },
    ]);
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

  test.each([undefined, null, 'later'])(
    'waits while the server says %p of the first',
    async (outcome) => {
      const { app } = await replaced();
      const { proof } = server;
      server.proof = (isOwn, revision) => ({
        ...proof(isOwn, revision),
        outcome,
      });
      server.rule = null;
      await app.habits.refresh();
      expect(stored('mood')).toEqual([]);
      expect(app.state().waiting).toMatchObject([
        { stopped: null, content: { values: { rating: 2 } } },
      ]);
      server.proof = proof;
      await app.habits.refresh();
      expect(stored('mood')).toEqual([[TODAY, 2]]);
    }
  );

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

describe('the first entry of a day', () => {
  const compared = { stopped: 'changed' };

  test('a mood from another device at the last moment stays', async () => {
    const app = await start();
    const isFilled = fillAtTheLastMoment('mood', 3);
    await app.mood(4);
    expect(isFilled()).toBe(true);
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    const [entry] = app.state().waiting;
    expect(entry).toMatchObject({
      ...compared,
      content: { values: { rating: 4 } },
    });
    await choose(app, entry?.key);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(phone.value).toBeNull();
  });

  test('a tick does not replace what another device said', async () => {
    const app = await start();
    const isFilled = fillAtTheLastMoment('read', false);
    await app.habits.checkOff('read');
    await app.habits.refresh();
    expect(isFilled()).toBe(true);
    expect(stored('read')).toEqual([[TODAY, false]]);
    expect(app.state().waiting).toMatchObject([compared]);
  });

  test('a mood that was replaced before it left the phone is compared', async () => {
    const app = await start();
    offline();
    await app.mood(4);
    await app.mood(2);
    expect(app.state().waiting).toMatchObject([{ sent: [] }]);
    const isFilled = fillAtTheLastMoment('mood', 3);
    await app.habits.refresh();
    expect(isFilled()).toBe(true);
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(app.state().waiting).toMatchObject([
      { ...compared, content: { values: { rating: 2 } } },
    ]);
  });

  test('the same mood from another device needs no decision', async () => {
    const app = await start();
    const isFilled = fillAtTheLastMoment('mood', 4);
    await app.mood(4);
    expect(isFilled()).toBe(true);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(phone.value).toBeNull();
  });

  test('a form keeps what was typed when the app ends at the question', async () => {
    const app = await start();
    app.habits.openForm('mood', null, TODAY);
    const { form } = app.state();
    await form?.load();
    fillAtTheLastMoment('mood', 3);
    const typed = { entryDate: TODAY, values: { rating: 1 }, tags: [] };
    expect(await form?.save({ ...typed, note: 'Typed' })).toBe('conflict');
    app.close();
    server.rule = null;
    const next = await start();
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(next.state().waiting).toMatchObject([
      { ...compared, content: { note: 'Typed' } },
    ]);
  });

  test.each([404, 405, 501])(
    'waits while the server answers %d, and is not sent another way',
    async (status) => {
      const app = await start();
      server.rule = ({ path }, next) =>
        path.endsWith('/if-absent') ? { status, body: '' } : next();
      await app.mood(4);
      await app.habits.checkOff('read');
      app.close();
      const next = await start();
      expect(server.entries).toEqual([]);
      expect(server.writes.length).toBeGreaterThan(0);
      for (const { path } of server.writes) {
        expect(path).toMatch(/\/if-absent$/);
      }
      expect(next.state().waiting).toMatchObject([
        { habitId: 'mood', stopped: null },
        { habitId: 'read', stopped: null },
      ]);
      server.rule = null;
      await next.habits.refresh();
      expect(stored('mood')).toEqual([[TODAY, 4]]);
      expect(stored('read')).toEqual([[TODAY, true]]);
      expect(phone.value).toBeNull();
    }
  );

  test('a server that is not ready stored nothing, and gets the same key', async () => {
    const app = await start();
    server.rule = ({ path }, next) =>
      path.endsWith('/if-absent') ? { status: 503, body: '{}' } : next();
    await app.mood(4);
    expect(stored('mood')).toEqual([]);
    expect(app.state().waiting).toMatchObject([{ stopped: null }]);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(
      new Set(server.writes.map(({ body }) => body.idempotency_key)).size
    ).toBe(1);
    expect(phone.value).toBeNull();
  });

  test('an amount, which adds up, needs no such answer', async () => {
    const app = await start();
    server.canLogOnlyNew = false;
    await app.add('water', 2);
    expect(stored('water')).toEqual([[TODAY, 2]]);
    expect(phone.value).toBeNull();
  });
});

describe('what was typed when another device filled the day', () => {
  const typed = (rating: number, note: string) => ({
    entryDate: TODAY,
    values: { rating },
    note,
    tags: [],
  });
  const question = { kind: 'changed', theirs: { values: { rating: 3 } } };

  /** A form that was opened before the other device logged. */
  async function opened(before?: number) {
    if (before !== undefined) server.entry('mood', TODAY, before);
    const app = await start();
    app.habits.openForm('mood', null, TODAY);
    const { form } = app.state();
    if (!form) throw new Error('no form');
    await form.load();
    if (before === undefined) server.entry('mood', TODAY, 3);
    else server.elsewhere({ values: { rating: 3 }, primary_value: 3 });
    return { app, form };
  }

  test.each([
    ['empty', undefined],
    ['filled', 4],
  ])('is kept on a day that was %s, also after a restart', async (_, was) => {
    const { app, form } = await opened(was);
    // The app can end as soon as the question is on the screen.
    let keptThen: string | null | undefined;
    form.subscribe(() => {
      if (form.getSnapshot().conflict) keptThen ??= phone.value;
    });
    expect(await form.save(typed(1, 'Typed'))).toBe('conflict');
    expect(form.getSnapshot().conflict).toMatchObject(question);
    expect(keptThen).toContain('Typed');
    app.close();

    const next = await start();
    await next.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    const [entry] = next.state().waiting;
    expect(next.state().waiting).toHaveLength(1);
    expect(entry).toMatchObject({
      stopped: 'changed',
      content: { values: { rating: 1 }, note: 'Typed' },
    });
    await choose(next, entry?.key);
    expect(server.entries).toMatchObject([
      { values: { rating: 1 }, note: 'Typed' },
    ]);
    expect(phone.value).toBeNull();
  });

  test('is kept for another day than the form was opened with', async () => {
    server.entry('mood', TODAY, 4);
    const app = await start();
    app.habits.openForm('mood');
    const { form } = app.state();
    await form?.load();
    server.entry('mood', EARLIER, 3);
    const earlier = { ...typed(1, 'Typed'), entryDate: EARLIER };
    expect(await form?.save(earlier)).toBe('conflict');
    app.close();
    expect((await start()).state().waiting).toMatchObject([
      { stopped: 'changed', content: { note: 'Typed', entryDate: EARLIER } },
    ]);
    expect(stored('mood')).toEqual([
      [TODAY, 4],
      [EARLIER, 3],
    ]);
  });

  test('is kept once, as it was typed last', async () => {
    const { app, form } = await opened();
    expect(await form.save(typed(1, 'First'))).toBe('conflict');
    form.keepEditing();
    expect(await form.save(typed(2, 'Second'))).toBe('conflict');
    app.close();
    expect((await start()).state().waiting).toMatchObject([
      { stopped: 'changed', content: { note: 'Second' } },
    ]);
  });

  test('is not kept any more once it took the place', async () => {
    const { app, form } = await opened();
    expect(await form.save(typed(1, 'Typed'))).toBe('conflict');
    expect(await form.replaceTheirs()).toBe('saved');
    expect(stored('mood')).toEqual([[TODAY, 1]]);
    expect(phone.value).toBeNull();
    app.habits.closeForm();
    await app.habits.refresh();
    expect(app.state().waiting).toEqual([]);
  });

  test('stays for a decision when replacing gets no answer', async () => {
    const { app, form } = await opened();
    expect(await form.save(typed(1, 'Typed'))).toBe('conflict');
    server.rule = ({ method }, next) => {
      if (method === 'GET') return next();
      throw new Error('connection lost');
    };
    expect(await form.replaceTheirs()).toBe('unconfirmed');
    app.close();
    server.rule = null;
    const next = await start();
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(next.state().waiting).toMatchObject([
      { stopped: 'changed', content: { note: 'Typed' } },
    ]);
  });
});
