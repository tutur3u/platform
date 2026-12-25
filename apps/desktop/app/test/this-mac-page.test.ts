import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import type { EventRow, ListRow, TaskRow } from '../src/page/api.ts';
import { dueAt } from '../src/page/dates.ts';
import { eventPanel, newDraft, taskPanel } from '../src/page/panel.ts';
import { AddTask } from '../src/page/tasks.ts';
import { app, page, put } from './fake-page.ts';

const kept = { created_at: 1, changed_at: 1, deleted_at: null };
const rice = {
  ...kept,
  id: 'rice',
  name: 'Rice',
  description: '',
  list: null,
  priority: null,
  start: null,
  end: null,
  completed: null,
  position: 1,
} as unknown as TaskRow;
const host = {
  page,
  saved() {},
  close() {},
  deleted() {},
  drafted() {},
  cancelled() {},
  added() {},
};
/** The fields of each change that the page asked for since the last look. */
const changes = () =>
  app.asked
    .splice(0)
    .filter(({ name }) => name === 'change')
    .map(({ value }) => value.fields);

test('an entry that closes tries again to save what failed before', async () => {
  const at = new Date(2026, 11, 30, 9);
  const dentist = { ...kept, ...newDraft(at), id: 'dentist' };
  for (const panel of [
    taskPanel(host, { ...rice }, []),
    eventPanel(host, dentist as unknown as EventRow, dentist),
  ]) {
    const root = put(panel.root);
    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Two kilos');
    // Nobody has seen yet that it failed, so the entry stays open.
    assert.equal(await panel.leave(), false);
    changes();
    app.answer = { ok: true, value: null };
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Two kilos' }]);

    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Three kilos');
    await tick();
    changes();
    // The message was there before, so the person may go.
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Three kilos' }]);
  }
});

test('a new task keeps the list and the date chosen for it', async () => {
  const lists = (open: number, name = 'Home') =>
    [
      { id: 'home', name, status: 'active', colour: 'BLUE', open },
      { id: 'work', name: 'Work', status: 'active', colour: 'RED', open: 0 },
      { id: 'trip', name: 'Trip', status: 'active', colour: 'RED', open: 0 },
    ] as ListRow[];
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  app.answer = { ok: true, value: null };
  const { addTask, due, list } = page.t;
  const name = root.find('aria-label', addTask);
  const field = (label: string) => root.find('aria-label', label);
  const added = async () => {
    app.asked.length = 0;
    assert.equal(await add.add(), true);
    const fields = app.asked[0]?.value.fields as TaskRow | undefined;
    return { list: fields?.list, end: fields?.end };
  };

  add.update(lists(1), null);
  name.write('Rice');
  field(list).write('work');
  field(due).write('2026-12-30');
  const open = field(due);
  // Each minute, after another task, after a new name, and in another list.
  add.update(lists(1), null);
  add.update(lists(2), null);
  add.update(lists(2, 'House'), null);
  add.update(lists(2, 'House'), 'trip');
  assert.equal(field(due), open);
  assert.equal(field(list).value, 'work');
  assert.deepEqual(await added(), {
    list: 'work',
    end: dueAt('2026-12-30', ''),
  });

  // The next one begins anew, in the list that is showing.
  name.write('Salt');
  assert.equal(field(list).value, 'trip');
  assert.equal(field(due).value, '');
  add.update(lists(2), 'home');
  assert.equal(field(list).value, 'home');
  // A list that is gone can't be the choice any more.
  field(list).write('trip');
  add.update(lists(2).slice(0, 2), 'home');
  assert.deepEqual(await added(), { list: 'home', end: null });
});

test('a due date changes only when somebody changes it', async (t) => {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  const end = dueAt('2026-12-30', '');
  process.env.TZ = 'Europe/Paris';
  app.answer = { ok: true, value: null };
  const panel = taskPanel(host, { ...rice, end }, []);
  const root = put(panel.root);
  const date = root.find('id', 'due-date');
  const time = root.find('id', 'due-time');
  // Six hours behind, the end of that day has a time.
  assert.deepEqual([date.value, time.value], ['2026-12-30', '17:59']);
  changes();
  date.dispatchEvent(new Event('blur'));
  time.dispatchEvent(new Event('blur'));
  assert.equal(await panel.save(), true);
  assert.equal(await panel.leave(), true);
  assert.deepEqual(changes(), []);

  // Another date counts, and so does the way back.
  for (const day of ['2026-12-31', '2026-12-30']) {
    date.write(day);
    assert.equal(await panel.save(), true);
    assert.deepEqual(changes(), [{ end: dueAt(day, '17:59') }]);
  }
});

test('a new event is kept if anything in it was changed', async () => {
  const at = new Date(2026, 11, 30, 9);
  const open = () => {
    app.asked.length = 0;
    const panel = eventPanel(host, null, newDraft(at));
    return { panel, root: put(panel.root) };
  };
  const added = () =>
    app.asked
      .filter(({ name }) => name === 'add')
      .map(({ value }) => value.fields as EventRow);
  app.answer = { ok: true, value: { id: 'new' } };
  const { green } = page.t;

  const { panel, root } = open();
  assert.equal(await panel.leave(), true);
  root.find('id', 'title').write('Tea');
  root.find('id', 'title').write('');
  assert.equal(await panel.leave(), true);
  assert.deepEqual(added(), []);

  for (const change of [
    (page) => page.find('id', 'start-time').write('14:30'),
    (page) => page.find('aria-label', green).write(''),
    (page) => page.find('id', 'whole').tick(true),
  ] as ((page: ReturnType<typeof put>) => void)[]) {
    const { panel, root } = open();
    change(root);
    assert.equal(await panel.leave(), true);
    assert.equal(added().length, 1);
    assert.equal(added()[0]?.title, '');
  }
});

test('"all day" on and off again leaves the times as they were', async () => {
  const time = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute).getTime();
  const reopened = (event: Partial<EventRow>) => {
    const draft = { ...newDraft(new Date(2026, 11, 30, 9)), ...event };
    const row = { ...kept, ...draft, id: 'dentist' } as EventRow;
    const root = put(eventPanel(host, row, draft).root);
    changes();
    return root;
  };
  app.answer = { ok: true, value: null };
  for (const [start, end] of [
    [time(30, 14, 30), time(30, 15, 30)],
    // Over midnight, until midnight, and over some days until midnight.
    [time(30, 23), time(31, 1)],
    [time(30, 22), time(31, 0)],
    [time(28, 10), time(31, 0)],
  ] as const) {
    const root = reopened({ start, end });
    const whole = root.find('id', 'whole');
    whole.tick(true);
    whole.tick(false);
    await tick();
    const last = changes().at(-1) as EventRow;
    assert.deepEqual([last.start, last.end], [start, end]);
  }

  // On another day, it is at the same time.
  const root = reopened({ start: time(30, 14, 30), end: time(30, 15, 30) });
  root.find('id', 'whole').tick(true);
  root.find('id', 'start-date').write('2026-12-24');
  root.find('id', 'whole').tick(false);
  await tick();
  const moved = changes().at(-1) as EventRow;
  assert.deepEqual(
    [moved.start, moved.end],
    [time(24, 14, 30), time(24, 15, 30)]
  );

  // One that never had a time gets one in the morning.
  const days = { first: '2026-12-30', last: '2026-12-30' };
  const day = reopened({ ...days, start: null, end: null });
  day.find('id', 'whole').tick(false);
  await tick();
  const timed = changes().at(-1) as EventRow;
  assert.deepEqual([timed.start, timed.end], [time(30, 9), time(30, 10)]);
});

test('times with seconds stay as they are until somebody changes them', async () => {
  const at = (hour: number, minute: number, ...rest: number[]) =>
    new Date(2026, 11, 30, hour, minute, ...rest).getTime();
  const [start, end] = [at(9, 0, 30, 5), at(10, 0, 45)];
  const draft = { ...newDraft(new Date(start)), start, end };
  const row = { ...kept, ...draft, id: 'import' } as EventRow;
  const panel = eventPanel(host, row, draft);
  const root = put(panel.root);
  app.answer = { ok: true, value: null };
  changes();
  for (const id of ['start-date', 'start-time', 'end-date', 'end-time'])
    root.find('id', id).dispatchEvent(new Event('blur'));
  assert.equal(await panel.save(), true);
  assert.equal(await panel.leave(), true);
  assert.deepEqual(changes(), []);

  // Another end leaves the start alone.
  root.find('id', 'end-time').write('11:00');
  assert.equal(await panel.leave(), true);
  const [later] = changes() as unknown as EventRow[];
  assert.deepEqual([later?.start, later?.end], [start, at(11, 0)]);
  // Another start keeps the length.
  root.find('id', 'start-time').write('08:00');
  assert.equal(await panel.leave(), true);
  const [moved] = changes() as unknown as EventRow[];
  const length = at(11, 0) - start;
  assert.deepEqual([moved?.start, moved?.end], [at(8, 0), at(8, 0) + length]);
});
