// Undoing what the phone sent without hearing back, and the day a form belongs to.
// Synthetic fixtures only. No real people or habits.
import { KeptEntries } from '../src/data/kept-entries';
import { json } from './fakes';
import {
  delayWrite,
  EARLIER,
  loseAnswers,
  loseConnection,
  loseRequests,
  offline,
  phone,
  reset,
  server,
  start,
  stored,
  TODAY,
} from './habit-phone';
import { ME, WS } from './habits-server';

beforeEach(reset);

describe('undoing what the server may already have', () => {
  /** Logged with a lost answer, then undone without a connection. */
  async function undone(id: string, value: number | boolean) {
    const app = await start();
    loseConnection();
    await app.add(id, value);
    expect(stored(id)).toEqual([[TODAY, value]]);
    await app.undo(id);
    expect(app.state()).toMatchObject({
      waiting: [],
      undoing: [{ habitId: id, undone: true }],
    });
    return app;
  }

  test.each([
    ['an amount', 'water', 2],
    ['a tick', 'read', true],
  ] as const)('%s is gone after a restart', async (_, id, value) => {
    const first = await undone(id, value);
    first.close();
    expect(phone.value).not.toBeNull();

    server.rule = null;
    const second = await start();
    expect(stored(id)).toEqual([]);
    expect(second.total(id)).toBe(0);
    expect(second.state()).toMatchObject({ undoing: [], problem: null });
    expect(phone.value).toBeNull();
    await second.habits.refresh();
    expect(stored(id)).toEqual([]);
  });

  test('an amount that the server already lists is not shown any more', async () => {
    const app = await start();
    server.entry('water', TODAY, 1);
    loseAnswers();
    await app.add('water', 2);
    offline();
    await app.undo('water');
    expect(app.total('water')).toBe(1);
    server.rule = null;
    await app.habits.refresh();
    expect(app.total('water')).toBe(1);
    expect(stored('water')).toEqual([[TODAY, 1]]);
  });

  test('of two that look the same only the one from this phone goes', async () => {
    const app = await start();
    const other = server.entry('water', TODAY, 2);
    loseAnswers();
    await app.add('water', 2);
    offline();
    await app.undo('water');
    // Nobody can tell yet which one it is.
    expect(app.total('water')).toBe(4);
    await app.undo('water');
    expect(server.writes.some(({ method }) => method === 'DELETE')).toBe(false);
    server.rule = null;
    await app.habits.refresh();
    expect(server.entries.map(({ id }) => id)).toEqual([other.id]);
    expect(app.total('water')).toBe(2);
    expect(app.state().undoing).toEqual([]);
  });

  test('a restart without a connection keeps it', async () => {
    (await undone('water', 2)).close();
    (await start()).close();
    expect(stored('water')).toEqual([[TODAY, 2]]);
    server.rule = null;
    await start();
    expect(stored('water')).toEqual([]);
  });

  test.each([
    ['water', 2, 5],
    ['mood', 4, 1],
  ] as const)(
    'what another device changed in %s since stays',
    async (id, value, later) => {
      const first = await undone(id, value);
      first.close();
      const [key] = Object.keys(server.entries[0]?.values ?? {});
      server.elsewhere({
        values: { [String(key)]: later },
        primary_value: later,
      });
      server.rule = null;
      const second = await start();
      expect(stored(id)).toEqual([[TODAY, later]]);
      expect(second.state()).toMatchObject({
        undoing: [{ stopped: 'changed' }],
        waiting: [],
      });
      // The person can read it until they decide.
      second.close();
      const third = await start();
      const [kept] = third.state().undoing;
      await third.habits.dropWaiting(kept?.key ?? '', false);
      expect(phone.value).toBeNull();
      expect(stored(id)).toEqual([[TODAY, later]]);
    }
  );

  test('a change that arrives just before the deletion stays', async () => {
    const app = await undone('water', 2);
    server.rule = ({ method }, next) => {
      if (method === 'DELETE') server.elsewhere({ values: { value: 7 } });
      return next();
    };
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 7]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test('another entry of that day from elsewhere stays', async () => {
    (await undone('mood', 4)).close();
    server.entries = [];
    server.entry('mood', TODAY, 4, { occurred_at: '2026-06-10T04:00:00Z' });
    server.rule = null;
    await start();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(phone.value).toBeNull();
  });

  test('another day that was logged at the same moment stays', async () => {
    const app = await start();
    loseRequests();
    await app.add('mood', 4);
    const at = app.state().waiting[0]?.loggedAt ?? '';
    await app.undo('mood');
    server.entry('mood', EARLIER, 4, { occurred_at: at });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[EARLIER, 4]]);
    expect(app.state()).toMatchObject({ problem: null, undoing: [] });
  });

  test('a wrong date on the phone keeps the undo', async () => {
    const app = await undone('water', 2);
    server.rule = ({ path }, next) =>
      path.includes('today=') ? json({ error: 'Invalid' }, 400) : next();
    await app.habits.refresh();
    expect(app.state().undoing).toMatchObject([{ stopped: null }]);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([]);
  });

  test.each([
    ['read', true],
    ['mood', 4],
    ['water', 2],
  ] as const)(
    'a first request for %s that arrives after the undo logs nothing',
    async (id, value) => {
      const first = await start();
      const arrive = delayWrite();
      await first.add(id, value);
      await first.undo(id);
      first.close();
      server.rule = null;
      const second = await start();
      expect(second.state().undoing).toEqual([]);
      expect(phone.value).toBeNull();
      expect(arrive().status).toBe(409);
      expect(stored(id)).toEqual([]);
    }
  );

  test('the undo stays until the server can say what became of it', async () => {
    const first = await start();
    const arrive = delayWrite();
    await first.add('mood', 4);
    await first.undo('mood');
    first.close();
    server.rule = null;
    server.canSettle = false;
    const second = await start();
    expect(second.state().undoing).toMatchObject([{ stopped: null }]);
    second.close();
    arrive();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    await (await start()).habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    server.canSettle = true;
    await start();
    expect(stored('mood')).toEqual([]);
    expect(phone.value).toBeNull();
  });

  test('an amount that was changed elsewhere and back again stays', async () => {
    const app = await undone('water', 2);
    // It was 7 in between, and says what this phone sent once more.
    server.elsewhere();
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 2]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test('the same times do not prove that nobody changed it', async () => {
    const app = await undone('water', 2);
    const { updated_at } = server.entries[0] ?? {};
    server.elsewhere({ updated_at });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 2]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test.each([
    ['nothing', {}],
    ['only whose it is', { is_own_version: true }],
    ['only a revision', { revision: 1 }],
    ['no revision', { is_own_version: true, revision: null }],
    ['a text', { is_own_version: true, revision: '1' }],
    ['a word for yes', { is_own_version: 'true', revision: 1 }],
    ['no', { is_own_version: false, revision: 1 }],
    ['a revision of zero', { is_own_version: true, revision: 0 }],
    ['a negative revision', { is_own_version: true, revision: -1 }],
    ['a broken revision', { is_own_version: true, revision: 1.5 }],
    ['too large a revision', { is_own_version: true, revision: 2 ** 53 }],
  ])('a server that proves %s deletes nothing', async (_, proof) => {
    const app = await undone('mood', 4);
    server.proof = () => proof;
    server.rule = null;
    await app.habits.refresh();
    app.close();
    const next = await start();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(server.writes.some(({ method }) => method === 'DELETE')).toBe(false);
    expect(next.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test.each([
    '',
    'yesterday',
    '2026-06-10',
    '2026-06-10T05:00:00',
    null,
    undefined,
  ])('a version with the time %p deletes nothing', async (updated_at) => {
    const app = await undone('mood', 4);
    server.proof = (_, revision) => ({
      entry: { ...server.entries[0], updated_at },
      is_own_version: true,
      revision,
    });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(server.writes.some(({ method }) => method === 'DELETE')).toBe(false);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test.each([undefined, null, 'later'])(
    'a server that says %p of a key it has no entry for is asked again',
    async (outcome) => {
      const app = await start();
      loseRequests();
      await app.mood(4);
      offline();
      await app.undo('mood');
      const { proof } = server;
      server.proof = (isOwn, revision) => ({
        ...proof(isOwn, revision),
        outcome,
      });
      server.rule = null;
      await app.habits.refresh();
      expect(app.state().undoing).toMatchObject([{ stopped: null }]);
      expect(phone.value).not.toBeNull();
      server.proof = proof;
      await app.habits.refresh();
      expect(app.state().undoing).toEqual([]);
      expect(phone.value).toBeNull();
    }
  );

  test('the deletion names the version, which is compared once more', async () => {
    const app = await undone('mood', 4);
    const { updated_at } = server.entries[0] ?? {};
    server.rule = ({ method, path }, next) => {
      if (method === 'DELETE') {
        expect(path).toContain('expected_revision=1');
        expect(path).toContain('expected_updated_at=');
        // At the same time, as far as the clock can tell.
        server.elsewhere({ updated_at });
      }
      return next();
    };
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test('a server that cannot compare the version deletes nothing', async () => {
    const app = await undone('mood', 4);
    server.rule = ({ method }, next) =>
      method === 'DELETE' ? json({ error: 'Not ready' }, 501) : next();
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test('a mood that another device set back to the first one stays', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    loseConnection();
    await app.mood(2);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    offline();
    await app.undo('mood');
    server.elsewhere({ values: { rating: 4 }, primary_value: 4 });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(server.writes.some(({ method }) => method === 'DELETE')).toBe(false);
    expect(app.state().undoing).toMatchObject([
      { stopped: 'changed', sent: [{}, {}] },
    ]);
  });

  test('what is logged after an undo that was not done is compared', async () => {
    const app = await undone('mood', 4);
    server.elsewhere();
    server.rule = null;
    await app.habits.refresh();
    offline();
    await app.add('mood', 1);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
  });

  test('the same mood logged over it by another device stays', async () => {
    const app = await undone('mood', 4);
    server.elsewhere({ occurred_at: '2026-06-10T05:30:00Z' });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state().undoing).toMatchObject([{ stopped: 'changed' }]);
  });

  test('one that was deleted elsewhere needs nothing more', async () => {
    const app = await undone('water', 2);
    server.entries = [];
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([]);
    expect(app.state()).toMatchObject({ problem: null, undoing: [] });
  });

  test('a request that never arrived leaves nothing behind', async () => {
    const app = await start();
    server.entry('water', TODAY, 1);
    loseRequests();
    await app.add('water', 2);
    await app.undo('water');
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 1]]);
    expect(app.total('water')).toBe(1);
    expect(app.state().undoing).toEqual([]);
  });

  test('a deletion with a lost answer is finished', async () => {
    const app = await undone('water', 2);
    server.rule = ({ method }, next) => {
      const answer = next();
      if (method === 'DELETE') throw new Error('connection lost');
      return answer;
    };
    await app.habits.refresh();
    server.rule = null;
    await app.habits.refresh();
    expect(stored('water')).toEqual([]);
    expect(app.state()).toMatchObject({ problem: null, undoing: [] });
    expect(phone.value).toBeNull();
  });

  test.each([
    ['water', 2],
    ['read', true],
  ] as const)(
    'logging %s again after that is not undone',
    async (id, value) => {
      const first = await undone(id, value);
      if (id === 'read') await first.habits.checkOff(id);
      else await first.add(id, value);
      expect(first.state().waiting).toHaveLength(1);
      expect(first.total(id)).toBe(Number(value));
      first.close();
      server.rule = null;
      const second = await start();
      expect(stored(id)).toEqual([[TODAY, value]]);
      expect(second.total(id)).toBe(Number(value));
      expect(phone.value).toBeNull();
    }
  );

  test('a later entry waits while the undo is not answered', async () => {
    const app = await undone('read', true);
    await app.habits.checkOff('read');
    server.rule = ({ method }, next) =>
      method === 'DELETE' ? json({}, 503) : next();
    await app.habits.refresh();
    expect(app.state()).toMatchObject({
      waiting: [{ habitId: 'read' }],
      undoing: [{ habitId: 'read' }],
    });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('read')).toEqual([[TODAY, true]]);
    expect(phone.value).toBeNull();
  });

  test('an entry of an app that kept no notes counts as sent', async () => {
    const app = await start();
    loseAnswers();
    await app.add('water', 2);
    app.close();
    const all = JSON.parse(phone.value ?? '');
    const kept = all.accounts[ME];
    for (const entry of kept.entries) {
      delete entry.sent;
      delete entry.undone;
    }
    phone.value = JSON.stringify(all);
    offline();
    const list = new KeptEntries(phone).for(ME, WS);
    const [entry] = await list.read();
    expect(entry?.sent).toHaveLength(1);
    await list.takeBack(entry?.key ?? '');
    server.rule = null;
    await start();
    expect(stored('water')).toEqual([]);
  });

  test('signing out still says that something is not sent', async () => {
    await undone('water', 2);
    expect(await new KeptEntries(phone).unsaved(ME)).toEqual([
      'habitsEntriesKept',
    ]);
  });

  test('a phone that cannot note it does not send the entry', async () => {
    const app = await start();
    const { set } = phone;
    let writes = 0;
    phone.set = async (value) => {
      if (++writes > 1) throw new Error('storage');
      await set.call(phone, value);
    };
    await app.add('water', 2);
    expect(stored('water')).toEqual([]);
    expect(app.state().waiting).toMatchObject([{ sent: [] }]);
    phone.set = set;
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 2]]);
  });

  test('an undo that the phone cannot keep is said, and nothing is lost', async () => {
    const app = await start();
    loseAnswers();
    await app.add('water', 2);
    offline();
    phone.broken = true;
    await app.undo('water');
    expect(app.state()).toMatchObject({
      problem: 'notKept',
      waiting: [{ habitId: 'water' }],
    });
  });
});

describe('the form of an earlier day', () => {
  const says = (entryDate: string, rating: number) => ({
    entryDate,
    values: { rating },
    note: null,
    tags: [],
  });
  async function open(day: string | null) {
    const app = await start();
    app.habits.openForm('mood', null, day);
    const { form } = app.state();
    if (!form) throw new Error('no form');
    await form.load();
    return form;
  }

  test('an empty day does not change the entry of today', async () => {
    server.entry('mood', TODAY, 4);
    const form = await open(EARLIER);
    expect(form.getSnapshot()).toMatchObject({ load: 'ready', entry: null });
    expect(await form.save(says(EARLIER, 2))).toBe('saved');
    expect(stored('mood')).toEqual([
      [TODAY, 4],
      [EARLIER, 2],
    ]);
  });
});

test('a version is never named without its time', async () => {
  server.entry('mood', TODAY, 4);
  const api = server.api();
  const { signal } = new AbortController();
  const { entries } = await api.detail(WS, 'mood', TODAY, signal);
  const [read] = entries;
  if (!read) throw new Error('no entry');
  const entry = { ...read, updatedAt: '' };
  const content = { entryDate: TODAY, values: {}, note: null, tags: [] };
  for (const revision of [null, 1]) {
    await expect(
      api.deleteEntry(WS, entry, signal, revision)
    ).rejects.toMatchObject({ failure: 'malformed' });
    await expect(
      api.updateEntry(WS, entry, content, 'rating', signal, revision)
    ).rejects.toMatchObject({ failure: 'malformed' });
  }
  expect(server.writes).toEqual([]);
});
