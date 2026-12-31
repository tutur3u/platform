import assert from 'node:assert/strict';
import test from 'node:test';
import type { Home } from '../src/main/home/home.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { Ticked } from '../src/shared/home.ts';
import {
  aHome,
  id,
  MINE,
  MINUTE,
  NOON,
  setLocked,
  settle,
  taskOf,
  TEAM,
} from './home-help.ts';

const { homeTable } = await import('../src/main/home/table.ts');
const { homeAddress } = await import('../src/main/home/address.ts');
const { Refused, TooLarge } = await import('../src/main/account-web.ts');

test('starts all three reads quietly and shows them from memory', async (t) => {
  const { home, asked, tasks, agenda } = await aHome(t);
  assert.deepEqual(asked, [
    'events anna Mine',
    'tasks anna Mine',
    'chats anna Mine',
  ]);
  assert.equal(agenda(), 'anna in Mine');
  assert.deepEqual(
    tasks().map(({ name }) => name),
    ['Task 10', 'Task 11']
  );
  assert.equal(home.state?.person, 'Anna');
  assert.equal(asked.length, 3);
});

test('gives the page these fields and no id of the account', async (t) => {
  const { home } = await aHome(t);
  const { state } = home;
  const names = (part: unknown) =>
    Object.keys((part as { rows: object[] }).rows[0] ?? {}).sort();
  assert.deepEqual(names(state?.agenda), [
    ...['colour', 'end', 'key', 'start', 'title'],
  ]);
  assert.deepEqual(names(state?.tasks), [
    ...['board', 'canTick', 'due', 'key', 'name', 'workspace'],
  ]);
  assert.deepEqual(names(state?.recent), ['at', 'key', 'title']);
  assert.deepEqual(Object.keys(state?.unread?.[0] ?? {}).sort(), [
    ...['app', 'count', 'key'],
  ]);
  assert.doesNotMatch(JSON.stringify(state), /00000000-0000-4000-8000/);
});

test('asks at most once a minute, whoever asks', async (t) => {
  const { asked, later } = await aHome(t);
  await later(MINUTE - 1);
  assert.equal(asked.length, 3);
  await later(1);
  assert.equal(asked.length, 6);
});

test('asks only while it is seen, and once on coming back', async (t) => {
  const { home, now, asked, later } = await aHome(t);
  now.isSeen = false;
  await later(5 * MINUTE);
  await later(5 * MINUTE);
  assert.equal(asked.length, 3);
  now.isSeen = true;
  void home.look();
  void home.look();
  await settle();
  assert.equal(asked.length, 6);
});

const BY_ITSELF = [false, false, false];
const FOR_SOMEBODY = [true, true, true];

test('only what somebody has come for may renew the sign-in', async (t) => {
  const { home, renews, later } = await aHome(t);
  await later();
  home.wanted();
  await later();
  await later();
  setLocked(true);
  setLocked(false);
  await settle();
  assert.deepEqual(renews, [
    ...[...BY_ITSELF, ...BY_ITSELF, ...FOR_SOMEBODY, ...BY_ITSELF],
    ...FOR_SOMEBODY,
  ]);
});

test('whoever comes after Home got no answer by itself does not wait', async (t) => {
  const { home, renews, later, setFault, taskPart } = await aHome(t);
  setFault(new Error('This request must not renew it'));
  await later();
  assert.equal(taskPart().isOld, true);
  // Not by itself, however often the page asks.
  await later(0);
  assert.equal(renews.length, 6);
  setFault(null);
  home.wanted();
  await later(0);
  assert.equal(taskPart().isOld, false);
  assert.deepEqual(renews.slice(6), FOR_SOMEBODY);
  // An answer for somebody counts for a minute, also if it was none.
  setFault(new Error('No network'));
  home.wanted();
  await later();
  home.wanted();
  await later(0);
  assert.equal(renews.length, 12);
});

test('whoever comes while Home asks by itself gets a round of their own', async (t) => {
  const { home, renews, later, holdAll, setFault } = await aHome(t);
  const go = holdAll();
  setFault(new Error('This request must not renew it'));
  await later();
  home.wanted();
  await later(0);
  assert.equal(renews.length, 6);
  go();
  await settle();
  assert.deepEqual(renews.slice(3), [...BY_ITSELF, ...FOR_SOMEBODY]);
});

test('a sign-in that changes on the way leaves the wish to see Home', async (t) => {
  const { home, renews, later, holdAll, agenda } = await aHome(t);
  const go = holdAll();
  home.wanted();
  await later();
  home.unsure();
  go();
  await settle();
  assert.equal(home.state, null);
  assert.equal(renews.length, 6, 'no read after the account changed');
  home.belongsTo('anna');
  await settle();
  assert.equal(agenda(), 'anna in Mine');
  assert.deepEqual(renews.slice(6), FOR_SOMEBODY);
});

test('this Mac chosen during a round ends it, and coming back starts anew', async (t) => {
  const { home, now, asked, holdAll, agenda } = await aHome(t, false);
  const go = holdAll();
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  assert.deepEqual(asked, [
    'events anna Mine',
    'tasks anna Mine',
    'chats anna Mine',
  ]);
  now.mayAsk = false;
  go();
  await settle();
  assert.equal(asked.length, 3, 'no further read after switching to this Mac');
  assert.equal(home.state?.tasks.status, 'loading');
  assert.equal(home.state?.recent.status, 'loading');
  assert.equal(agenda(), 'loading');
  now.mayAsk = true;
  await home.look();
  assert.equal(asked.length, 6);
  assert.equal(agenda(), 'anna in Mine');
});

test('after closing, nothing brings it back', async (t) => {
  const { home, asked } = await aHome(t);
  home.close();
  home.belongsTo('ben');
  home.opens(TEAM);
  await home.look();
  await settle();
  assert.equal(home.state, null);
  assert.equal(asked.length, 3);
});

test('asks nothing while it may not', async (t) => {
  const { home, now, asked, agenda } = await aHome(t, false);
  home.belongsTo(null);
  home.opens(MINE);
  await settle();
  assert.equal(home.state, null);
  now.mayAsk = false;
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  assert.equal(agenda(), 'loading');
  now.mayAsk = true;
  setLocked(true);
  await home.look();
  assert.deepEqual(asked, []);
  setLocked(false);
  await settle();
  assert.equal(asked.length, 3);
});

const ENDS = {
  'a lock': () => setLocked(true),
  'an unsure sign-in': (home: Home) => home.unsure(),
  'a sign-out': (home: Home) => home.belongsTo(null),
  'another account': (home: Home) => {
    home.belongsTo('ben');
    home.opens(MINE);
  },
};
for (const [name, end] of Object.entries(ENDS))
  test(`nothing is left after ${name}, nor from a late answer`, async (t) => {
    const { home, now, holdAll } = await aHome(t);
    const key = home.state?.tasks;
    assert.ok(key?.status === 'known');
    const old = key.rows[0]?.key;
    const go = holdAll();
    now.time += MINUTE;
    void home.look();
    end(home);
    assert.doesNotMatch(JSON.stringify(home.state), /Task 1|anna in|Trip/);
    go();
    await settle();
    assert.doesNotMatch(JSON.stringify(home.state), /anna in/);
    // The same workspace again, for whoever is there now.
    setLocked(false);
    home.belongsTo('ben');
    home.opens(MINE);
    await settle();
    assert.match(JSON.stringify(home.state), /ben in Mine/);
    assert.doesNotMatch(JSON.stringify(home.state), /anna in/);
    assert.equal(home.target('task', old), null);
  });

test('shows nothing of another workspace, also not from a late answer', async (t) => {
  const { home, holdAll, now, agenda, tasks } = await aHome(t);
  const old = tasks()[0]?.key;
  const go = holdAll();
  now.time += MINUTE;
  void home.look();
  home.opens(TEAM);
  assert.equal(home.state?.workspace, 'Team');
  assert.equal(home.state?.agenda.status, 'loading');
  assert.equal(home.target('task', old), null);
  go();
  await settle();
  assert.equal(agenda(), 'anna in Team');
  home.opens(MINE);
  // At once, from what was known of it.
  assert.equal(agenda(), 'anna in Mine');
  assert.equal(home.target('task', old), null);
});

test('a row keeps its key when a new answer comes', async (t) => {
  const { later, tasks, setTasks } = await aHome(t);
  const [, second] = tasks();
  setTasks([taskOf(11, 'New name')]);
  await later();
  assert.equal(tasks()[0]?.name, 'New name');
  assert.equal(tasks()[0]?.key, second?.key);
});

test('keeps what it knows when the account fails, and says so', async (t) => {
  const { home, later, setFault, taskPart, agenda } = await aHome(t);
  setFault(new Error('No network'));
  await later();
  assert.equal(taskPart().isOld, true);
  assert.equal(taskPart().rows.length, 2);
  setFault(new Refused(403));
  await later();
  assert.equal(home.state?.tasks.status, 'denied');
  assert.equal(agenda(), 'denied');
  setFault(null);
  await later();
  assert.equal(taskPart().isOld, false);
  setFault(new Error('No network'));
  home.opens(TEAM);
  await settle();
  assert.equal(home.state?.tasks.status, 'failed');
});

test('keeps nothing once the website has ended the sign-in', async (t) => {
  const { home, later, setFault, taskPart, agenda } = await aHome(t);
  home.opens(TEAM);
  home.want(['week']);
  await settle();
  assert.equal(home.state?.week?.status, 'known');
  setFault(new Refused(401), /events/);
  await later();
  assert.equal(agenda(), 'failed');
  assert.equal(home.state?.week?.status, 'failed');
  setFault(new Error('No network'));
  await later();
  // Nor does the workspace that was open before have anything.
  home.opens(MINE);
  assert.equal(agenda(), 'loading');
  assert.equal(home.state?.tasks.status, 'loading');
  await settle();
  setFault(null);
  await later();
  assert.equal(taskPart().isOld, false);
});

test('a no of Tasks alone takes only the tasks away', async (t) => {
  const { home, later, setFault, agenda } = await aHome(t);
  setFault(new Refused(401), /^(tasks|all|finished)$/);
  await later();
  assert.equal(home.state?.tasks.status, 'failed');
  assert.equal(agenda(), 'anna in Mine');
});

test('what was asked before the sign-in ended brings no old row back', async (t) => {
  const { home, later, setFault, holdAll } = await aHome(t);
  home.want(['week']);
  await settle();
  const go = holdAll(/week/);
  await later(11 * MINUTE);
  setFault(new Refused(401), /events/);
  await later();
  assert.equal(home.state?.week?.status, 'failed');
  setFault(new Error('No network'));
  go();
  await settle();
  assert.equal(home.state?.week?.status, 'failed');
});

for (const late of ['chats', 'tasks', 'week'] as const)
  test(`a late good answer about ${late} brings nothing back after the sign-in ended`, async (t) => {
    const { home, later, setFault, holdAll } = await aHome(t);
    home.want(['week']);
    await settle();
    const part = () => home.state?.[late === 'chats' ? 'recent' : late]?.status;
    assert.equal(part(), 'known');
    const go = holdAll(new RegExp(`^${late}$`));
    // The week is asked for again only after a while, and after the rest.
    if (late === 'week') await later(11 * MINUTE);
    setFault(new Refused(401), /events/);
    await later();
    assert.equal(part(), 'failed');
    go();
    await settle();
    assert.equal(part(), 'failed');
    // The next round after a new sign-in has it again.
    setFault(null);
    await later(11 * MINUTE);
    assert.equal(part(), 'known');
  });

test("yesterday's agenda is not today's", async (t) => {
  const { home, now, agenda } = await aHome(t);
  now.mayAsk = false;
  now.time += 24 * 60 * MINUTE;
  assert.equal(agenda(), 'loading');
  assert.equal(home.state?.tasks.status, 'known');
});

test('a long list of tasks is asked for every five minutes', async (t) => {
  const { now, asked, later, setTick, home, tasks } = await aHome(t, false);
  const count = () => asked.filter((one) => one.startsWith('tasks')).length;
  now.isLarge = true;
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  await later();
  assert.equal(asked.filter((one) => one.startsWith('events')).length, 2);
  assert.equal(count(), 1);
  setTick(async () => 'done');
  await home.tick(tasks()[0]?.key);
  await settle();
  assert.equal(count(), 2, 'not right after a tick');
  await later(5 * MINUTE);
  assert.equal(count(), 3);
});

test('a list that is too long is not asked for again by itself', async (t) => {
  const { home, asked, later, setFault } = await aHome(t, false);
  setFault(new TooLarge());
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  // The page shows the way to the website's tasks, and no error.
  assert.equal(home.state?.tasks.status, 'elsewhere');
  await later(60 * MINUTE);
  assert.equal(asked.filter((one) => one.startsWith('tasks')).length, 1);
});

test('a tick counts only once the account has said so', async (t) => {
  const { home, asked, tasks, taskPart, setTick, setTasks } = await aHome(t);
  const key = tasks()[0]?.key;
  let answer = (_ticked: Ticked) => {};
  setTick(() => new Promise((resolve) => (answer = resolve)));
  const first = home.tick(key);
  await settle();
  assert.equal(tasks()[0]?.canTick, false);
  assert.equal(await home.tick(key), 'failed', 'twice at the same time');
  assert.equal(asked.filter((one) => one.startsWith('tick')).length, 1);
  setTasks([taskOf(11)]);
  answer('done');
  assert.equal(await first, 'done');
  assert.deepEqual(
    tasks().map(({ name }) => name),
    ['Task 11']
  );
  assert.equal(taskPart().total, 8);
  assert.equal(await home.tick(key), 'failed', 'the row is gone');
});

for (const result of ['failed', 'no-list', 'unknown'] as const)
  test(`a tick that ends with ${result} leaves the task there`, async (t) => {
    const { home, tasks, asked, setTick } = await aHome(t);
    setTick(async () => {
      if (result === 'unknown') throw new Error('No answer');
      return result;
    });
    assert.equal(await home.tick(tasks()[0]?.key), result);
    await settle();
    assert.equal(tasks().length, 2);
    assert.equal(tasks()[0]?.canTick, true);
    assert.equal(asked.filter((one) => one.startsWith('tick')).length, 1);
  });

test('the page names a row or a place, never an address', async (t) => {
  const { home, tasks, asked } = await aHome(t);
  const opened: (string | null)[] = [];
  let isOn = true;
  const table = homeTable(
    () => (isOn ? home : null),
    (target) => {
      opened.push(target === 'website' ? target : homeAddress(target));
      return true;
    }
  );
  const page = {} as Page;
  const call = (name: string, value: unknown) =>
    table.run(name, value, () => true, page);
  const { state } = home;
  const event = state?.agenda.status === 'known' && state.agenda.rows[0]?.key;
  const chat = state?.recent.status === 'known' && state.recent.rows[0]?.key;
  const key = tasks()[0]?.key;
  for (const value of [
    { what: 'event', key: event },
    { what: 'task', key },
    { what: 'chat', key: chat },
    { what: 'unread', key: state?.unread?.[0]?.key },
    { see: 'calendar' },
    { see: 'tasks' },
    { see: 'mira' },
    { see: 'website' },
  ])
    assert.deepEqual(await call('home.open', value), { ok: true, value: null });
  const site = 'https://tuturuuu.com';
  assert.deepEqual(opened, [
    `${site}/calendar/personal?eventId=${id(20)}&date=${today()}`,
    `${site}/tasks/${MINE.id}/boards/${id(500)}?task=${id(10)}`,
    // No address opens one chat, and the website's page for all is its Home.
    null,
    `${site}/mail/personal/inbox?source=sidebar-apps`,
    `${site}/calendar/personal?source=sidebar-apps`,
    `${site}/tasks/personal/tasks?source=sidebar-apps`,
    null,
    'website',
  ]);
  for (const value of [
    ...[null, 'mira', [], {}, { see: 'drive' }, { see: site }],
    ...[
      { what: 'task', key: null },
      { what: 'task', key: id(10) },
    ],
    ...[
      { what: 'event', key },
      { what: 'task', key, address: site },
    ],
    ...[
      { see: 'mira', key },
      { what: 'toString', key },
    ],
  ])
    assert.deepEqual(await call('home.open', value), {
      ...{ ok: false, why: 'failed' },
    });
  assert.equal(opened.length, 8);
  for (const name of ['home.state', 'home.refresh', 'home.done', 'home.other'])
    assert.equal((await call(name, { address: site })).ok, false);
  assert.equal(asked.length, 3);
  assert.deepEqual(table.names, [
    ...['home.state', 'home.refresh', 'home.open', 'home.again'],
    ...['home.find', 'home.want'],
  ]);
  assert.deepEqual(table.afterClick, ['home.open', 'home.again']);
  // The page asks before it draws, also when nobody is known.
  assert.deepEqual(await call('home.state', {}), { ok: true, value: state });
  home.unsure();
  assert.deepEqual(await call('home.state', {}), { ok: true, value: null });
  assert.equal((await call('home.open', { see: 'mira' })).ok, false);
  assert.equal((await call('home.open', { see: 'website' })).ok, true);
  // The switch in Labs is off.
  isOn = false;
  for (const name of table.names)
    for (const value of [{}, { see: 'website' }])
      assert.equal((await call(name, value)).ok, false, name);
  assert.equal(opened.length, 9);
});

function today(): string {
  const at = new Date();
  const two = (part: number) => String(part).padStart(2, '0');
  const first = Math.max(NOON, at.setHours(0, 0, 0, 0));
  const day = new Date(first);
  const month = two(day.getMonth() + 1);
  return `${day.getFullYear()}-${month}-${two(day.getDate())}`;
}

test('a delayed calendar cannot block Tasks or chats and session keys are never reused', async (t) => {
  const { home, holdAll } = await aHome(t, false);
  const resume = holdAll(/events/);
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  const first = home.state?.layoutSession;
  assert.ok(first);
  assert.equal(home.state?.agenda.status, 'loading');
  assert.equal(home.state?.tasks.status, 'known');
  assert.equal(home.state?.recent.status, 'known');
  home.opens(TEAM);
  assert.notEqual(home.state?.layoutSession, first);
  home.opens(MINE);
  assert.notEqual(home.state?.layoutSession, first);
  resume();
  await settle();
  setLocked(true);
  assert.equal(home.layoutScope, null);
});
