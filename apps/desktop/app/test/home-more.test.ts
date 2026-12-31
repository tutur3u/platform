import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from '../src/main/pages/bridge.ts';
import type { HomeState } from '../src/shared/home.ts';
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
const { TooLarge } = await import('../src/main/account-web.ts');
const FOR_SOMEBODY = [true, true, true];

test('the search finds every task that came, by the rules of this Mac', async (t) => {
  const { home, asked, later, setTasks, setRest, setTotal } = await aHome(t);
  const team = { id: TEAM.id, name: 'Team' };
  setTasks([taskOf(10, 'Water the garden')]);
  setRest([
    { ...taskOf(12, 'Mua đất trồng'), workspace: team },
    { ...taskOf(13, 'Garden plan'), due: '2026-12-30T02:00:00.000Z' },
  ]);
  setTotal(3);
  await later();
  const { length } = asked;
  const names = (typed: string) => home.find(typed)?.map(({ name }) => name);
  // The last word may be unfinished, and accents don't matter.
  assert.deepEqual(names('gard'), ['Garden plan', 'Water the garden']);
  assert.deepEqual(names('dat tr'), ['Mua đất trồng']);
  assert.deepEqual(names('anna in'), ['anna in Mine']);
  assert.deepEqual(names('arden'), []);
  assert.deepEqual(names(' '), []);
  assert.equal(home.find('dat')?.[0]?.line, 'Team · Board');
  const plan = home.find('plan')?.[0];
  assert.equal(plan?.at, Date.parse('2026-12-30T02:00:00.000Z'));
  assert.equal(plan?.line, 'Board');
  // It leads there like a row of Home, and the page never gets the id.
  const target = home.target('task', plan?.id);
  assert.equal(target?.what === 'task' && target.task.id, id(13));
  assert.doesNotMatch(JSON.stringify(home.find('gard')), /00000000-0000/);
  // Nothing is asked for it, and Home doesn't get the longer list.
  assert.equal(asked.length, length);
  assert.doesNotMatch(JSON.stringify(home.state), /Garden plan/);
});

test('Home says it when some of the open tasks did not come', async (t) => {
  const { home, later, setRest, setTotal } = await aHome(t);
  // The website's short list: a few rows, and how many there are.
  setTotal(12);
  await later();
  assert.deepEqual(home.find('nowhere'), []);
  assert.equal(home.state?.isPart, true);
  // One that could not be read is missing, too.
  setRest([taskOf(12)]);
  setTotal(4);
  await later();
  assert.equal(home.state?.isPart, true);
  setTotal(3);
  await later();
  assert.equal(home.state?.isPart, undefined);
  home.opens(null);
  assert.equal(home.state, null);
});

test('the search never says "nothing" of what did not come', async (t) => {
  const { home, now, later, setFault, holdAll } = await aHome(t, false);
  assert.equal(home.find('task'), null);
  const go = holdAll();
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  assert.equal(home.find('task'), null);
  go();
  await settle();
  assert.equal(home.find('task')?.length, 2);
  const key = home.find('task')?.[0]?.id;
  // Another workspace has its own, and nothing of this one can be opened there.
  setFault(new Error('No network'));
  home.opens(TEAM);
  await settle();
  assert.equal(home.find('task'), null);
  assert.equal(home.target('task', key), null);
  // Yesterday's events are not those of today.
  home.opens(MINE);
  await settle();
  assert.equal(home.find('task')?.length, 2);
  assert.equal(home.find('anna')?.length, 1);
  now.time += 24 * 60 * MINUTE;
  assert.equal(home.find('task'), null);
  // Those of today don't come. Home says so, and still finds the tasks.
  await later();
  assert.equal(home.state?.agenda.status, 'failed');
  assert.equal(home.find('task')?.length, 2);
  assert.deepEqual(home.find('anna'), []);
  home.belongsTo(null);
  assert.equal(home.find('task'), null);
});

test('the page asks only for the visit that it belongs to', async (t) => {
  const { home, asked, later, setTotal } = await aHome(t);
  setTotal(2);
  await later();
  const { length } = asked;
  const table = homeTable(
    () => home,
    () => false
  );
  const find = (value: unknown) =>
    table.run('home.find', value, () => true, {} as Page) as { ok: boolean };
  const session = home.layoutScope?.session;
  assert.equal(find({ session, typed: 'task' }).ok, true);
  assert.equal(find({ session, typed: 'x'.repeat(200) }).ok, true);
  for (const value of [
    ...[null, {}, { typed: 'task' }, { session: 'other', typed: 'task' }],
    ...[
      { session, typed: 1 },
      { session, typed: 'x'.repeat(201) },
    ],
    { session, typed: 'task', kinds: 'note' },
  ])
    assert.equal(find(value).ok, false);
  const want = (value: unknown) =>
    table.run('home.want', value, () => true, {} as Page) as { ok: boolean };
  for (const value of [
    ...[null, {}, { what: 'week' }, { session: 'other', what: 'week' }],
    ...[
      { session, what: 'chats' },
      { session, what: 'week', days: '90' },
      { session, what: 'week,week' },
      { session, what: 'week,finished' },
    ],
  ])
    assert.equal(want(value).ok, false);
  assert.equal(asked.length, length);
  assert.equal(want({ session, what: 'finished,week' }).ok, true);
  await settle();
  assert.equal(asked.length, length + 2);
  assert.equal(want({ session, what: '' }).ok, true);
});

test('what only some widgets need is asked for once one of them is there', async (t) => {
  const { home, asked, renews, later, setTasks, setFault } = await aHome(t);
  const due = '2026-12-26T03:00:00.000Z';
  setTasks([{ ...taskOf(10), due }, taskOf(11)]);
  await later();
  const { length } = asked;
  const more = () =>
    asked.slice(length).filter((one) => /week|finished/.test(one));
  assert.equal(home.state?.week, undefined);
  assert.equal(home.state?.finished, undefined);
  assert.equal(home.state?.dues, undefined);
  // Two at once, and each of them is asked for.
  home.want(['finished', 'week']);
  home.want(['finished', 'week']);
  await settle();
  assert.deepEqual(more().sort(), ['finished anna Mine', 'week anna Mine']);
  assert.deepEqual(renews.slice(length), [false, false]);
  const { week, finished, dues } = home.state ?? {};
  assert.deepEqual(finished, {
    ...{ status: 'known', total: 1, isOld: false },
    rows: [{ at: new Date(NOON).toISOString() }],
  });
  // How many there are is known, also when not all of them came.
  assert.equal(week?.status === 'known' && week.total, 3);
  assert.equal(week?.status === 'known' && week.rows[0]?.key, null);
  assert.deepEqual(dues, [due]);
  // Not each minute, as the answers are long.
  await later();
  assert.equal(more().length, 2);
  setFault(new Error('No network'));
  await later(10 * MINUTE);
  assert.equal(more().length, 4);
  const old = (home.state as HomeState | null)?.finished;
  assert.equal(old?.status === 'known' && old.isOld, true);
  // Another workspace begins without them, and forgets what was there.
  setFault(null);
  home.opens(TEAM);
  await settle();
  assert.equal(home.state?.week, undefined);
  assert.equal(more().length, 4);
});

test('an answer that is too long is not asked for again on this visit', async (t) => {
  const { home, asked, later, setFault, tasks } = await aHome(t);
  const more = () => asked.filter((one) => /finished/.test(one)).length;
  setFault(new TooLarge());
  home.want(['finished']);
  await settle();
  setFault(null);
  assert.equal(home.state?.finished?.status, 'elsewhere');
  for (let round = 0; round < 3; round += 1) await later(11 * MINUTE);
  await home.again();
  await settle();
  // Nor after a tick, which asks for the open tasks at once.
  const { length } = asked;
  assert.equal(await home.tick(tasks()[0]?.key), 'done');
  await settle();
  assert.ok(asked.slice(length).includes('tasks anna Mine'));
  assert.equal(more(), 1);
  assert.equal(home.state?.finished?.status, 'elsewhere');
});

test('a tick asks for the finished tasks at once', async (t) => {
  const { home, asked, tasks } = await aHome(t);
  const more = () => asked.filter((one) => /finished/.test(one)).length;
  home.want(['finished']);
  await settle();
  assert.equal(more(), 1);
  assert.equal(await home.tick(tasks()[0]?.key), 'done');
  await settle();
  assert.equal(more(), 2);
});

test('what a widget needs is never asked for out of sight or after a lock', async (t) => {
  const { home, now, asked, later } = await aHome(t);
  now.isSeen = false;
  home.want(['week']);
  await later(5 * MINUTE);
  assert.equal(asked.length, 3);
  now.isSeen = true;
  now.mayAsk = false;
  await later(5 * MINUTE);
  assert.equal(asked.length, 3);
  setLocked(true);
  home.want(['finished']);
  setLocked(false);
  now.mayAsk = true;
  await later();
  assert.equal(
    asked.some((one) => /week|finished/.test(one)),
    false
  );
});

test('"Try again" asks at once, also within the minute', async (t) => {
  const { home, now, asked, renews, setFault, agenda } = await aHome(t, false);
  setFault(new Error('No network'));
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  assert.equal(agenda(), 'failed');
  assert.equal(asked.length, 3);
  setFault(null);
  now.mayAsk = false;
  await home.again();
  assert.equal(agenda(), 'failed');
  now.mayAsk = true;
  const done = home.again();
  // Something happens at once, and a second click asks nothing more.
  assert.equal(agenda(), 'loading');
  void home.again();
  await done;
  await settle();
  assert.equal(agenda(), 'anna in Mine');
  assert.equal(home.state?.recent.status, 'known');
  assert.equal(home.state?.tasks.status, 'known');
  assert.equal(asked.length, 6);
  // Somebody clicked, so the sign-in may be renewed for it.
  assert.deepEqual(renews.slice(3), FOR_SOMEBODY);
});

test('a widget that is gone is not asked for any more', async (t) => {
  const { home, asked, later } = await aHome(t);
  const more = () => asked.filter((one) => /week|finished/.test(one));
  const finished = () => home.state?.finished;
  home.want(['finished', 'week']);
  await settle();
  assert.equal(more().length, 2);
  home.want(['week']);
  assert.equal(finished(), undefined);
  await later(11 * MINUTE);
  assert.deepEqual(more().slice(2), ['week anna Mine']);
  // Back again, it shows what is known and asks for what is old.
  home.want(['finished', 'week']);
  assert.equal(finished()?.status, 'known');
  await settle();
  assert.equal(more().length, 4);
});

test('the search asks for the tasks that the short list left out', async (t) => {
  const { home, asked, renews, later, setAll, setTotal } = await aHome(t);
  const all = () => asked.filter((one) => /^all/.test(one)).length;
  setTotal(3);
  setAll([taskOf(10), taskOf(11), taskOf(12, 'Far away')]);
  await later();
  // Neither Home nor an empty field needs them.
  assert.deepEqual(home.find(' '), []);
  await settle();
  assert.equal(all(), 0);
  assert.equal(home.state?.isPart, true);
  assert.deepEqual(home.find('far'), []);
  await settle();
  assert.equal(all(), 1);
  assert.equal(renews.at(-1), false);
  assert.equal(home.state?.isPart, undefined);
  const far = home.find('far')?.[0];
  assert.equal(far?.name, 'Far away');
  const target = home.target('task', far?.id);
  assert.equal(target?.what === 'task' && target.task.id, id(12));
  // Home itself gets no more than before, and each letter asks for nothing.
  assert.doesNotMatch(JSON.stringify(home.state), /Far away/);
  for (const typed of ['f', 'fa', 'far']) home.find(typed);
  await settle();
  assert.equal(all(), 1);
  // Nobody searches any more, so nothing is asked for by itself.
  await later(11 * MINUTE);
  assert.equal(all(), 1);
  home.find('far');
  await settle();
  assert.equal(all(), 2);
  // Another workspace knows none of it.
  home.opens(TEAM);
  assert.equal(home.target('task', far?.id), null);
});

test('without the long list the search goes on and says that tasks are missing', async (t) => {
  const { home, asked, later, setFault } = await aHome(t);
  const all = () => asked.filter((one) => /^all/.test(one)).length;
  setFault(new Error('No network'));
  assert.equal(home.find('task')?.length, 2);
  await settle();
  assert.equal(home.find('task')?.length, 2);
  assert.equal(home.state?.isPart, true);
  await settle();
  assert.equal(all(), 1);
  setFault(null);
  await later();
  setFault(new TooLarge());
  home.find('task');
  await settle();
  assert.equal(all(), 2);
  setFault(null);
  await later(11 * MINUTE);
  home.find('task');
  await settle();
  assert.equal(all(), 2);
  assert.equal(home.state?.isPart, true);
});

test("today's tasks are drawn from all of them, or say why not", async (t) => {
  const { home, asked, later, tasks, setAll, setTotal, setFault } =
    await aHome(t);
  const due = '2026-12-26T03:00:00.000Z';
  setTotal(3);
  setAll([taskOf(10), taskOf(11), { ...taskOf(12), due }]);
  await later();
  setFault(new Error('No network'));
  home.want(['finished', 'open']);
  assert.equal(home.state?.others, 'loading');
  await settle();
  assert.equal(home.state?.others, 'failed');
  assert.deepEqual(home.state?.dues, []);
  setFault(null);
  await home.again();
  await settle();
  assert.equal(home.state?.others, undefined);
  assert.equal(home.state?.isPart, undefined);
  assert.deepEqual(home.state?.dues, [due]);
  // A list that has them all needs no second question.
  const { length } = asked;
  setTotal(2);
  assert.equal(await home.tick(tasks()[0]?.key), 'done');
  await settle();
  assert.equal(asked.slice(length).includes('all anna Mine'), false);
});

test('"Try again" during a round also asks for what a widget needs', async (t) => {
  const { home, now, setFault, holdAll } = await aHome(t);
  now.time += MINUTE / 2;
  setFault(new Error('No network'));
  home.want(['finished']);
  await settle();
  assert.equal(home.state?.finished?.status, 'failed');
  setFault(null);
  const go = holdAll();
  now.time += MINUTE / 2;
  void home.look();
  // The round is under way, and the widget failed less than a minute ago.
  await home.again();
  assert.equal(home.state?.finished?.status, 'loading');
  go();
  await settle();
  assert.equal(home.state?.finished?.status, 'known');
});

test('without the calendar the search still finds tasks', async (t) => {
  const { home, setFault, holdAll } = await aHome(t, false);
  const go = holdAll(/events/);
  home.belongsTo('anna');
  home.opens(MINE);
  await settle();
  // The events are still on their way.
  assert.equal(home.find('task'), null);
  setFault(new Error('No network'));
  go();
  await settle();
  assert.equal(home.state?.agenda.status, 'failed');
  assert.equal(home.find('task')?.length, 2);
});
