// Synthetic fixtures only. No real people or habits.
import { HabitHistory } from '../src/state/habit-history';
import { json } from './fakes';
import { HabitsServer, OTHER, WS } from './habits-server';

const DAY = '2026-06-10';

function open() {
  const server = new HabitsServer();
  server.habit('water');
  server.habit('runs');
  server.entry('water', DAY, 1);
  let now = 0;
  const api = server.api();
  const history = new HabitHistory(WS, api, () => now);
  const sync = async () => {
    const { trackers } = await api.list(WS, DAY, new AbortController().signal);
    server.requests.length = 0;
    await history.sync(trackers);
    return server.requests.map(({ path }) => path.split('/')[6]);
  };
  const values = (id: string) =>
    history.of(id)?.map(({ primaryValue }) => primaryValue);
  return { server, history, sync, values, wait: (ms: number) => (now += ms) };
}

test('reads a habit again only when the list shows a change', async () => {
  const { server, sync, values, wait } = open();
  server.entry('water', DAY, 9, { user_id: OTHER });
  expect((await sync()).sort()).toEqual(['runs', 'water']);
  expect(values('water')).toEqual([1]);
  expect(values('runs')).toEqual([]);
  expect(await sync()).toEqual([]);
  server.entry('water', '2026-06-01', 2);
  expect(await sync()).toEqual(['water']);
  expect(values('water')).toEqual([1, 2]);
  // An entry that moved to another day changes nothing in the list.
  wait(6 * 60_000);
  expect(await sync()).toHaveLength(2);
});

test('reads every page, and shows none of them when one is missing', async () => {
  const { server, sync, values, history } = open();
  server.pageSize = 2;
  for (const value of [2, 3, 4, 5]) server.entry('water', DAY, value);
  await sync();
  expect(values('water')).toEqual([1, 2, 3, 4, 5]);

  server.entry('water', DAY, 6);
  server.rule = ({ path }, next) =>
    path.includes('after=4') ? { status: 503, body: '' } : next();
  await sync();
  expect(values('water')).toEqual([1, 2, 3, 4, 5]);
  expect(history.getSnapshot().failed).toBe(true);
  server.rule = null;
  await sync();
  expect(values('water')).toEqual([1, 2, 3, 4, 5, 6]);
  expect(history.getSnapshot().failed).toBe(false);
});

test('an answer from before a change does not undo that change', async () => {
  const { server, sync, history, values } = open();
  await sync();
  const entry = history.of('water')?.[0];
  if (!entry) throw new Error('No entry');
  server.entry('water', DAY, 2);
  server.rule = ({ path }, next) => {
    const answer = next();
    if (/entries/.test(path)) history.put({ ...entry, id: 'new' });
    return answer;
  };
  await sync();
  expect(values('water')).toEqual([1, 1]);
  server.rule = null;
  await sync();
  expect(values('water')).toEqual([1, 2]);
});

test('forgets what the person may not see any more', async () => {
  const { server, sync, history, values } = open();
  await sync();
  server.entry('water', DAY, 2);
  server.rule = ({ path }, next) =>
    /entries/.test(path) ? json({ error: 'No' }, 403) : next();
  await sync();
  expect(values('water')).toBeUndefined();
  expect(values('runs')).toEqual([]);
  history.clear();
  expect(values('runs')).toBeUndefined();
});
