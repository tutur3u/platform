import type { HabitsService } from '../src/data/habits-api';
import { RequestError } from '../src/data/workspace-requests';
import { HabitsController } from '../src/state/habits-controller';
import { HabitsServer, OTHER, WS } from './habits-server';
import { json } from './fakes';

const VN = 'Asia/Ho_Chi_Minh';
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function open(
  server: HabitsServer,
  options: { api?: HabitsService; ws?: string; zone?: () => string } = {}
) {
  const ended = jest.fn();
  let ids = 0;
  const controller = new HabitsController(
    options.ws ?? WS,
    options.api ?? server.api(),
    () => ({ now: server.now, timeZone: options.zone?.() ?? VN }),
    () => `operation-${++ids}`,
    ended
  );
  controller.start();
  void controller.refresh();
  const totals = () =>
    controller
      .getSnapshot()
      .habits?.map(({ card, total }) => [card.tracker.id, total]);
  return { controller, ended, totals, state: controller.getSnapshot };
}

test("reads the person's own totals for their day", async () => {
  const server = new HabitsServer();
  server.habit('water');
  server.entry('water', '2026-06-10', 2);
  server.entry('water', '2026-06-10', 50, { user_id: OTHER });
  const { totals, state } = open(server);
  expect(state().load).toBe('loading');
  expect(state().habits).toBeNull();
  await settled();
  expect(totals()).toEqual([['water', 2]]);
  expect(server.requests).toHaveLength(1);
});

test('counts from zero after midnight, also when the phone is offline', async () => {
  const server = new HabitsServer();
  server.habit('water');
  server.habit('runs', { target_period: 'weekly' });
  server.entry('water', '2026-06-10', 2);
  server.entry('runs', '2026-06-10', 1);
  server.now = new Date('2026-06-10T16:58:00Z');
  const { controller, totals, state } = open(server);
  await settled();
  expect(totals()).toEqual([
    ['water', 2],
    ['runs', 1],
  ]);

  server.now = new Date('2026-06-10T17:00:05Z');
  server.rule = () => {
    throw new Error('no network');
  };
  await controller.refresh();
  expect(state()).toMatchObject({ failure: 'offline', today: '2026-06-11' });
  expect(totals()).toEqual([
    ['water', 0],
    ['runs', 1],
  ]);

  server.rule = null;
  server.entry('water', '2026-06-11', 1, {
    occurred_at: '2026-06-10T17:00:06Z',
  });
  await controller.refresh();
  expect(totals()).toEqual([
    ['water', 1],
    ['runs', 1],
  ]);
});

test('shows no totals for an earlier day it knows nothing about', async () => {
  const server = new HabitsServer();
  server.habit('water');
  server.entry('water', '2026-06-10', 3);
  let timeZone = VN;
  const { controller, state } = open(server, { zone: () => timeZone });
  await settled();
  // 12:00 in Vietnam is still 9 June in Honolulu.
  timeZone = 'Pacific/Honolulu';
  server.rule = () => {
    throw new Error('no network');
  };
  await controller.refresh();
  expect(state()).toMatchObject({
    load: 'failed',
    failure: 'offline',
    habits: null,
    today: '2026-06-09',
  });
});

test('a total that cannot be worked out fails the list', async () => {
  const server = new HabitsServer();
  server.habit('water');
  server.entry('water', '2026-06-10', 2);
  server.now = new Date('2026-06-10T17:30:00Z');
  server.rule = ({ path }, next) =>
    path.includes('/water') ? { status: 500, body: '' } : next();
  const { state } = open(server);
  await settled();
  expect(state()).toMatchObject({
    load: 'failed',
    failure: 'unavailable',
    habits: null,
  });
});

test.each([
  ['a list without habits in it', json({ viewerUserId: 'x' }), 'malformed'],
  ['text', { status: 200, body: '<html>' }, 'malformed'],
  ['no access', json({ error: 'Workspace access denied' }, 403), 'forbidden'],
  ['habits turned off', json({ error: 'Not found' }, 404), 'notEnabled'],
  ['too many requests', json({}, 429), 'rateLimited'],
])('%s is not an empty list', async (_, answer, failure) => {
  const server = new HabitsServer();
  server.rule = () => answer;
  const { state } = open(server);
  await settled();
  expect(state()).toMatchObject({ load: 'failed', failure, habits: null });
});

test.each([json({}, 401), json({ code: 'MFA_REQUIRED' }, 403)])(
  'a session the server refuses leads to signing in',
  async (answer) => {
    const server = new HabitsServer();
    server.rule = () => answer;
    const { ended } = open(server);
    await settled();
    expect(ended).toHaveBeenCalledTimes(1);
  }
);

test('takes habits away once the person may not see them any more', async () => {
  const server = new HabitsServer();
  server.habit('water');
  const { controller, state } = open(server);
  await settled();
  controller.openHabit('water');
  await settled();
  expect(state().open?.detail?.tracker.id).toBe('water');
  server.rule = () => json({ error: 'Workspace access denied' }, 403);
  await controller.refresh();
  expect(state()).toMatchObject({
    failure: 'forbidden',
    habits: null,
    open: null,
  });
});

test('drops an answer that arrives after the screen closed', async () => {
  const server = new HabitsServer();
  server.habit('water');
  let answer = () => {};
  server.rule = async (_, next) => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return next();
  };
  const { controller, state, ended } = open(server);
  await settled();
  controller.dispose();
  answer();
  await settled();
  expect(state().habits).toBeNull();
  expect(ended).not.toHaveBeenCalled();
  await controller.refresh();
  expect(server.requests).toHaveLength(1);
});

test('shows only the habit that was opened last', async () => {
  const server = new HabitsServer();
  server.habit('water');
  server.habit('runs');
  const { controller, state } = open(server);
  await settled();
  let answer = () => {};
  server.rule = async ({ path }, next) => {
    if (path.includes('/water')) {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
    }
    return next();
  };
  controller.openHabit('water');
  await settled();
  controller.closeHabit();
  controller.openHabit('runs');
  await settled();
  answer();
  await settled();
  expect(state().open).toMatchObject({ id: 'runs', load: 'ready' });
  expect(state().open?.detail?.tracker.id).toBe('runs');
});

test('an archived habit is gone, not empty', async () => {
  const server = new HabitsServer();
  const { controller, state } = open(server);
  await settled();
  controller.openHabit('water');
  await settled();
  expect(state().open).toMatchObject({ load: 'failed', failure: 'gone' });
});

describe('deleting an entry', () => {
  async function opened(server: HabitsServer) {
    const view = open(server);
    await settled();
    view.controller.openHabit('water');
    await settled();
    return view;
  }

  test('keeps an entry that the server still has', async () => {
    const server = new HabitsServer();
    server.habit('water');
    const row = server.entry('water', '2026-06-10', 2);
    const { controller, state, totals } = await opened(server);
    server.rule = ({ method }, next) =>
      method === 'DELETE' ? json({ error: 'Not found' }, 404) : next();
    expect(await controller.deleteEntry('water', row.id)).toBe('gone');
    expect(state().open?.detail?.entries).toHaveLength(1);
    expect(totals()).toEqual([['water', 2]]);
  });

  test.each(['here', 'elsewhere'])(
    'takes one deleted %s off the total, even if reading again fails',
    async (where) => {
      const server = new HabitsServer();
      server.habit('water');
      server.entry('water', '2026-06-10', 1);
      const row = server.entry('water', '2026-06-10', 2);
      const { controller, state, totals } = await opened(server);
      expect(state().open?.total).toBe(3);
      let gone = where === 'elsewhere';
      if (gone) server.entries = server.entries.filter((it) => it !== row);
      let reads = 0;
      server.rule = ({ method }, next) => {
        if (method === 'DELETE') gone = true;
        // The one read before deleting still works.
        else if (gone && reads++ > (where === 'elsewhere' ? 0 : -1)) {
          return { status: 503, body: '' };
        }
        return next();
      };
      expect(await controller.deleteEntry('water', row.id)).toBeNull();
      await settled();
      expect(state().failure).toBe('unavailable');
      expect(state().open?.detail?.entries).toHaveLength(1);
      expect(state().open?.total).toBe(1);
      expect(totals()).toEqual([['water', 1]]);
    }
  );
});

test('errors carry no address, token or text', () => {
  const error = new RequestError('refused', 'the words of the server');
  expect(String(error)).toBe('RequestError: RequestError(refused)');
});
