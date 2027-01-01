// A phone with the habits of one person, whose app can be closed and opened, and
// connections that fail in different ways.
// Synthetic fixtures only. No real people or habits.
import { shownTotal } from '../src/connected/habits/habitItems';
import { KeptEntries } from '../src/data/kept-entries';
import { HabitDay } from '../src/state/habit-day';
import { HabitHistory } from '../src/state/habit-history';
import { HabitsController } from '../src/state/habits-controller';
import { field, HabitsServer, ME, WS } from './habits-server';
import { FakeEntry } from './kept-entry';

export const TODAY = '2026-06-10';
export const EARLIER = '2026-06-09';

export let server: HabitsServer;
export let phone: FakeEntry;
let ids: number;

/** A new server and a phone with nothing on it. */
export function reset() {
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
}

/** Opens the app on the same phone, with nothing in memory. */
export async function start() {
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

export const offline = () => {
  server.rule = () => {
    throw new Error('no network');
  };
};
/** The server does it, but the phone never hears back. */
export const loseAnswers = () => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};
/** The server does it, but the connection is gone before its answer. */
export const loseConnection = () => {
  server.rule = ({ method, path }, next) => {
    const answer = next();
    if (method === 'GET' || path.endsWith('/settle')) return answer;
    offline();
    throw new Error('connection lost');
  };
};
/** The request never gets there, and the phone cannot tell. */
export const loseRequests = () => {
  server.rule = ({ method }, next) => {
    if (method === 'GET') return next();
    throw new Error('connection lost');
  };
};
/** The phone gives up on the first write, which arrives when this is called. */
export function delayWrite() {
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
export const stored = (id: string) =>
  server.entries
    .filter(({ tracker_id }) => tracker_id === id)
    .map(({ entry_date, values }) => [entry_date, Object.values(values)[0]]);
