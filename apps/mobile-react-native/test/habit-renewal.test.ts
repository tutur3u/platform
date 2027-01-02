// What a waiting entry may do by itself when another one is met on its day, it
// gets a new key, the phone cannot note something, or the app ends.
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
import { partOf } from './kept-entry';

beforeEach(reset);

type App = Awaited<ReturnType<typeof start>>;

const theirs = { occurred_at: '2026-06-10T04:00:00Z' };
const isSettle = (path: string) => path.endsWith('/settle');
const isDetail = (method: string, path: string) =>
  method === 'GET' && /\/habit-trackers\/mood\?/.test(path);

/** What the phone has noted, as the next start of the app finds it. */
const noted = (): {
  id: string;
  key: string;
  stopped: string | null;
  checking: boolean;
}[] => (phone.value === null ? [] : partOf(phone.value).entries);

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

/** The phone kept 4 without a connection, and nothing was sent. */
async function kept() {
  const app = await start();
  offline();
  await app.mood(4);
  return { app, key: noted()[0]?.key ?? '' };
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

  test.each([false, true])(
    'sends the entry after a restart when it met nothing (renewed: %s)',
    async (isRenewed) => {
      const { app } = isRenewed ? await replaced() : await kept();
      server.rule = ({ method, path }, next) => {
        // The phone has noted that it looks at the day, and loses the connection.
        if (isDetail(method, path) && noted()[0]?.checking) offline();
        if (isSettle(path)) offline();
        return next();
      };
      await app.habits.refresh();
      expect(noted()).toMatchObject([{ stopped: null, checking: false }]);
      app.close();
      server.rule = null;
      const next = await start();
      expect(stored('mood')).toEqual([[TODAY, isRenewed ? 2 : 4]]);
      expect(next.state().waiting).toEqual([]);
      expect(phone.value).toBeNull();
    }
  );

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
        await app.kept.takeBack(noted()[0]?.id ?? '');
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
          {
            key: server.writes.at(-1)?.body.idempotency_key,
            stopped: null,
            // Noted before the day was read, and kept until the answer.
            checking: true,
          },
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
      if (id === 'mood' && moment === 'before') {
        // The phone cannot tell this from a day that had another entry.
        expect(stored(id)).toEqual([]);
        expect(again.state().waiting).toMatchObject([{ stopped: 'changed' }]);
        await add(again);
      }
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
  /** Another device fills the day, and from then on nothing can be noted. */
  async function unnoted(isRenewed: boolean, moment: 'read' | 'sent') {
    const { app, key } = isRenewed ? await replaced() : await kept();
    let repair = () => {};
    let isFilled = false;
    server.rule = ({ method, path }, next) => {
      const [row] = noted();
      const isNow =
        moment === 'read'
          ? isDetail(method, path)
          : path.endsWith('/if-absent');
      if (
        !isFilled &&
        isNow &&
        row?.checking &&
        (row.key !== key) === isRenewed
      ) {
        isFilled = true;
        server.entry('mood', TODAY, 3, theirs);
        repair = breakNotes();
      }
      return next();
    };
    await app.habits.refresh();
    expect(isFilled).toBe(true);
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
    expect(noted()).toMatchObject([{ stopped: null, checking: true }]);
    server.entries = [];
    server.rule = null;
    const before = server.writes.length;
    return { app, repair, before, key: noted()[0]?.key ?? '' };
  }

  test.each([
    [false, 'read'],
    [false, 'sent'],
    [true, 'read'],
    [true, 'sent'],
  ] as const)(
    'asks after a restart (renewed: %s, met when it was %s)',
    async (isRenewed, moment) => {
      const { app, repair, before } = await unnoted(isRenewed, moment);
      const wanted = isRenewed ? 2 : 4;
      await app.habits.refresh();
      expect(moodsSentSince(before)).toEqual([]);
      // Nothing could be noted until the app was gone.
      app.close();
      repair();
      const next = await start();
      await next.habits.refresh();
      expect(moodsSentSince(before)).toEqual([]);
      expect(stored('mood')).toEqual([]);
      expect(next.state().waiting).toMatchObject([
        { stopped: 'changed', content: { values: { rating: wanted } } },
      ]);
      expect(noted()).toMatchObject([{ stopped: 'changed' }]);

      await add(next);
      expect(stored('mood')).toEqual([[TODAY, wanted]]);
      expect(phone.value).toBeNull();
    }
  );

  test.each([false, true])(
    'asks when the day could not be read after that (restart: %s)',
    async (isRestarted) => {
      const { app } = await kept();
      let isMet = false;
      server.rule = ({ path }, next) => {
        if (!path.endsWith('/if-absent')) return next();
        isMet = true;
        server.entry('mood', TODAY, 3, theirs);
        const answer = next();
        offline();
        return answer;
      };
      await app.habits.refresh();
      expect(isMet).toBe(true);
      expect(noted()).toMatchObject([{ stopped: null, checking: true }]);
      server.entries = [];
      server.rule = null;
      const before = server.writes.length;
      if (isRestarted) app.close();
      const next = isRestarted ? await start() : app;
      await next.habits.refresh();
      expect(moodsSentSince(before)).toEqual([]);
      expect(next.state().waiting).toMatchObject([{ stopped: 'changed' }]);
      await add(next);
      expect(stored('mood')).toEqual([[TODAY, 4]]);
    }
  );

  test('asks as well when a form met the other entry', async () => {
    const app = await start();
    app.habits.openForm('mood', null, TODAY);
    const { form } = app.state();
    if (!form) throw new Error('no form');
    await form.load();
    let repair = () => {};
    server.rule = ({ path }, next) => {
      if (path.endsWith('/if-absent')) {
        server.entry('mood', TODAY, 3, theirs);
        repair = breakNotes();
      }
      return next();
    };
    const typed = { entryDate: TODAY, values: { rating: 1 }, note: 'Typed' };
    expect(await form.save({ ...typed, tags: [] })).toBe('conflict');
    expect(form.getSnapshot().failure).toBe('notKept');
    app.close();
    repair();
    server.entries = [];
    server.rule = null;
    const before = server.writes.length;
    const next = await start();
    expect(moodsSentSince(before)).toEqual([]);
    expect(next.state().waiting).toMatchObject([
      { stopped: 'changed', content: { note: 'Typed' } },
    ]);
  });

  test('looks at nothing that it could not note', async () => {
    const { app } = await kept();
    // Another device fills the day and empties it again meanwhile.
    server.entry('mood', TODAY, 3, theirs);
    const reads: string[] = [];
    server.rule = ({ method, path }, next) => {
      if (isDetail(method, path)) reads.push(path);
      return next();
    };
    const before = server.writes.length;
    const repair = breakNotes();
    await app.habits.refresh();
    expect(reads).toEqual([]);
    expect(server.writes).toHaveLength(before);
    server.entries = [];
    expect(app.state().waiting).toMatchObject([{ stopped: null }]);
    app.close();
    repair();
    await start();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
  });

  test('notes it once it can', async () => {
    const { app, repair, before } = await unnoted(false, 'read');
    repair();
    await app.habits.refresh();
    expect(noted()).toMatchObject([{ stopped: 'changed' }]);
    expect(moodsSentSince(before)).toEqual([]);
  });

  test('sends it when the person tries again', async () => {
    const { app, repair, key } = await unnoted(false, 'read');
    repair();
    await app.habits.retryWaiting(key);
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toEqual([]);
  });
});

describe('deleting an entry that the day had no room for', () => {
  async function refused() {
    const app = await start();
    let late = (): { status: number } => {
      throw new Error('nothing was sent');
    };
    server.rule = ({ path }, next) => {
      if (path.endsWith('/if-absent')) {
        late = next;
        server.entry('mood', TODAY, 3, theirs);
      }
      return next();
    };
    await app.mood(4);
    server.rule = null;
    const [entry] = app.state().waiting;
    expect(entry).toMatchObject({ stopped: 'changed' });
    return { app, key: entry?.key ?? '', arriveLate: () => late() };
  }

  test('settles its key, so that a late copy logs nothing', async () => {
    const { app, key, arriveLate } = await refused();
    await app.habits.dropWaiting(key, true);
    await app.habits.settled();
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 3]]);
    expect(app.state()).toMatchObject({ waiting: [], undoing: [] });
    expect(phone.value).toBeNull();
    server.entries = [];
    expect(arriveLate().status).toBe(409);
    expect(stored('mood')).toEqual([]);
  });

  test('waits for the connection to do so, also after a restart', async () => {
    const { app, key, arriveLate } = await refused();
    offline();
    await app.habits.dropWaiting(key, true);
    await app.habits.refresh();
    expect(app.state()).toMatchObject({ waiting: [], undoing: [{ key }] });
    app.close();
    server.rule = null;
    await start();
    expect(phone.value).toBeNull();
    server.entries = [];
    expect(arriveLate().status).toBe(409);
    expect(stored('mood')).toEqual([]);
  });
});

describe('another entry that is gone at the next read', () => {
  test.each([false, true])(
    'still needs an answer (renewed: %s)',
    async (isRenewed) => {
      const { app } = isRenewed ? await replaced() : await kept();
      const before = server.writes.length;
      // It says something else, so the key of what was sent has to be settled.
      server.rule = ({ method, path }, next) => {
        if (!isDetail(method, path)) return next();
        expect(noted()).toMatchObject([{ checking: true }]);
        server.entry('mood', TODAY, 3, theirs);
        const answer = next();
        server.entries = [];
        server.rule = null;
        return answer;
      };
      await app.habits.refresh();
      await app.habits.refresh();
      expect(moodsSentSince(before)).toEqual([]);
      expect(stored('mood')).toEqual([]);
      expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
      app.close();
      const next = await start();
      expect(moodsSentSince(before)).toEqual([]);
      await add(next);
      expect(stored('mood')).toEqual([[TODAY, isRenewed ? 2 : 4]]);
    }
  );
});

test('a round leaves alone what a form that was opened meanwhile saves', async () => {
  const app = await start();
  offline();
  await app.add('water', 1);
  const gate = () => {
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { opened, open: () => open() };
  };
  const [water, mood] = [gate(), gate()];
  const [waterSent, moodSent] = [gate(), gate()];
  server.rule = async ({ method, path }, next) => {
    if (method === 'POST' && path.includes('/water/')) {
      waterSent.open();
      await water.opened;
    }
    if (path.endsWith('/if-absent')) {
      moodSent.open();
      await mood.opened;
    }
    return next();
  };
  const round = app.habits.refresh();
  await waterSent.opened;
  app.habits.openForm('mood', null, TODAY);
  const { form } = app.state();
  if (!form) throw new Error('no form');
  await form.load();
  const typed = { entryDate: TODAY, values: { rating: 4 }, note: null };
  const saving = form.save({ ...typed, tags: [] });
  await moodSent.opened;
  expect(noted()).toContainEqual(expect.objectContaining({ checking: true }));
  // The round goes on while the form is still saving.
  water.open();
  await round;
  expect(stored('water')).toEqual([[TODAY, 1]]);
  expect(server.writes.some(({ path }) => isSettle(path))).toBe(false);
  mood.open();
  expect(await saving).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
  app.habits.closeForm();
  await app.habits.refresh();
  expect(app.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});
