// Undoing and replacing what the phone sent without hearing back, and the day a
// form belongs to.
// Synthetic fixtures only. No real people or habits.
import { shownTotal } from '../src/connected/habits/habitItems';
import { KeptEntries } from '../src/data/kept-entries';
import { HabitDay } from '../src/state/habit-day';
import { HabitHistory } from '../src/state/habit-history';
import { HabitsController } from '../src/state/habits-controller';
import { json } from './fakes';
import { field, HabitsServer, ME, WS } from './habits-server';
import { FakeEntry } from './kept-entry';

const TODAY = '2026-06-10';
const EARLIER = '2026-06-09';

let server: HabitsServer;
let phone: FakeEntry;
let ids: number;

beforeEach(() => {
  server = new HabitsServer();
  server.habit('water');
  server.check('read');
  server.check('mood', {
    primary_metric_key: 'rating',
    aggregation_strategy: 'max',
    input_schema: [field('rating')],
    composer_mode: 'measurement',
  });
  phone = new FakeEntry();
  ids = 0;
});

/** Opens the app on the same phone, with nothing in memory. */
async function start() {
  const clock = () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' });
  const newId = () => `operation-${++ids}`;
  const api = server.api();
  const kept = new KeptEntries(phone).for(ME, WS);
  const history = new HabitHistory(WS, api, () => server.now.getTime());
  const habits = new HabitsController(
    WS,
    api,
    clock,
    newId,
    jest.fn(),
    kept,
    history
  );
  const day = new HabitDay({
    workspaceId: WS,
    api,
    clock,
    newId,
    kept,
    habits,
    history,
  });
  habits.start();
  day.start();
  await habits.refresh();
  const state = habits.getSnapshot;
  const rowOf = (id: string) => {
    const row = state().habits?.find(({ card }) => card.tracker.id === id);
    if (!row) throw new Error(`no ${id}`);
    return row;
  };
  return {
    habits,
    day,
    kept,
    state,
    tracker: (id: string) => rowOf(id).card.tracker,
    total: (id: string) => {
      const { card, total } = rowOf(id);
      return shownTotal(card.tracker, total, state().waiting, clock());
    },
    /** Logs without anything on its way afterwards. */
    add: async (id: string, value: number | boolean, on = TODAY) => {
      await habits.quickAdd(id, value, on);
      await habits.refresh();
      // The days are read after the list.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    undo: async (id: string, on = TODAY) => {
      await day.undo(rowOf(id).card.tracker, on);
      await habits.refresh();
    },
    mood: async (value: number) => {
      await day.setDay(rowOf('mood').card.tracker, TODAY, value);
      await habits.refresh();
    },
    close: () => {
      day.dispose();
      habits.dispose();
    },
  };
}

const offline = () => {
  server.rule = () => {
    throw new Error('no network');
  };
};
/** The server does it, but the phone never hears back. */
const loseAnswers = () => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};
/** The server does it, but the connection is gone before its answer. */
const loseConnection = () => {
  server.rule = ({ method, path }, next) => {
    const answer = next();
    if (method === 'GET' || path.endsWith('/settle')) return answer;
    offline();
    throw new Error('connection lost');
  };
};
/** The request never gets there, and the phone cannot tell. */
const loseRequests = () => {
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    throw new Error('connection lost');
  };
};
/** The phone gives up on the first write, which arrives when this is called. */
function delayWrite() {
  let arrive = (): { status: number } => {
    throw new Error('nothing was sent');
  };
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    arrive = next;
    offline();
    throw new Error('timeout');
  };
  return () => arrive();
}
const stored = (id: string) =>
  server.entries
    .filter(({ tracker_id }) => tracker_id === id)
    .map(({ entry_date, values }) => [entry_date, Object.values(values)[0]]);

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
      const [entry] = server.entries;
      const [key] = Object.keys(entry?.values ?? {});
      Object.assign(entry ?? {}, {
        values: { [String(key)]: later },
        primary_value: later,
        updated_at: '2026-06-10T05:30:00Z',
      });
      server.rule = null;
      const second = await start();
      expect(stored(id)).toEqual([[TODAY, later]]);
      expect(second.state()).toMatchObject({
        problem: 'entryChanged',
        undoing: [],
        waiting: [],
      });
      expect(phone.value).toBeNull();
    }
  );

  test('a change that arrives just before the deletion stays', async () => {
    const app = await undone('water', 2);
    server.rule = ({ method }, next) => {
      const [entry] = server.entries;
      if (method === 'DELETE' && entry) {
        Object.assign(entry, {
          values: { value: 7 },
          updated_at: '2026-06-10T05:30:00Z',
        });
      }
      return next();
    };
    await app.habits.refresh();
    expect(stored('water')).toEqual([[TODAY, 7]]);
    expect(app.state()).toMatchObject({
      problem: 'entryChanged',
      undoing: [],
    });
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

  test('the same mood logged over it by another device stays', async () => {
    const app = await undone('mood', 4);
    Object.assign(server.entries[0] ?? {}, {
      occurred_at: '2026-06-10T05:30:00Z',
      updated_at: '2026-06-10T05:30:00Z',
    });
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 4]]);
    expect(app.state()).toMatchObject({
      problem: 'entryChanged',
      undoing: [],
    });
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
    const kept = JSON.parse(phone.value ?? '');
    for (const entry of kept.entries) {
      delete entry.sent;
      delete entry.undone;
    }
    phone.value = JSON.stringify(kept);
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

  test('a change with a lost answer can be replaced again', async () => {
    const app = await start();
    loseConnection();
    await app.mood(4);
    loseConnection();
    await app.mood(2);
    expect(stored('mood')).toEqual([[TODAY, 2]]);
    await app.mood(5);
    server.rule = null;
    await app.habits.refresh();
    expect(stored('mood')).toEqual([[TODAY, 5]]);
    expect(app.state().waiting).toEqual([]);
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
