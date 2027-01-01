import {
  habitTemplates,
  habitToFormValues,
  templateToFormValues,
  toHabitContent,
} from '../src/connected/habits/habitFormValues';
import type { HabitContent } from '../src/data/habits-api';
import { sameHabit } from '../src/data/habits-api';
import {
  buildHabitFormSourceDraft,
  validateAndBuildHabitFormPayload,
} from '../src/features/habits/habitFormModel';
import type { HabitFormInitialValues } from '../src/features/habits/types';
import { getMessages, type Locale } from '../src/l10n';
import { habitTemplateTexts } from '../src/l10n/habit-templates';
import { parseHabitTracker } from '../src/logic/habits';
import { HabitFormController } from '../src/state/habit-form-controller';
import { HabitsController } from '../src/state/habits-controller';
import { json } from './fakes';
import { field, HabitsServer, WS } from './habits-server';

const TODAY = '2026-06-11';

/** What the form would send when nothing in it is changed. */
function unchanged(values: HabitFormInitialValues, locale: Locale) {
  const draft = buildHabitFormSourceDraft(values, TODAY, locale);
  const built = validateAndBuildHabitFormPayload(
    draft,
    values.id,
    locale,
    getMessages(locale)
  );
  if (!built.ok) throw new Error(JSON.stringify(built.errors));
  return toHabitContent(built.payload, TODAY);
}

const template = (id: string, change: Partial<HabitContent> = {}) => {
  const chosen = habitTemplates('en').find((item) => item.id === id);
  if (!chosen) throw new Error(id);
  return {
    ...unchanged(templateToFormValues(chosen, TODAY, 'en'), 'en'),
    ...change,
  };
};

async function form(server: HabitsServer, habitId: string | null = null) {
  let ids = 0;
  const controller = new HabitFormController({
    workspaceId: WS,
    habitId,
    api: server.api(),
    clock: () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' }),
    newId: () => `operation-${++ids}`,
  });
  await controller.load();
  return controller;
}

const loseAnswers = (server: HabitsServer) => {
  server.rule = ({ method }, next) => {
    const answer = next();
    if (method === 'GET') return answer;
    throw new Error('connection lost');
  };
};

const names = (server: HabitsServer) =>
  server.trackers.filter((row) => !row.archived_at).map(({ name }) => name);

test("creates a habit that starts on the person's day", async () => {
  const server = new HabitsServer();
  const habit = await form(server);
  expect(await habit.save(template('water'))).toBe('saved');
  expect(server.writes).toHaveLength(1);
  expect(server.writes[0]?.body).toMatchObject({
    name: 'Water',
    description: null,
    start_date: TODAY,
    is_active: true,
    target_value: 8,
    primary_metric_key: 'glasses',
    quick_add_values: [1, 2, 3],
    creation_key: 'operation-1',
  });
});

test('a lost answer is not saved, and trying again creates one habit', async () => {
  const server = new HabitsServer();
  const habit = await form(server);
  loseAnswers(server);
  expect(await habit.save(template('water'))).toBe('unconfirmed');
  expect(habit.unconfirmed).toBe(true);
  expect(server.writes).toHaveLength(1);
  server.rule = null;
  // Changed before trying again: the habit ends as the person last wrote it.
  expect(await habit.save(template('water', { name: 'Tea' }))).toBe('saved');
  expect(names(server)).toEqual(['Tea']);
  expect(habit.unconfirmed).toBe(false);
});

test('a habit that was archived meanwhile does not come back', async () => {
  const server = new HabitsServer();
  const habit = await form(server);
  loseAnswers(server);
  await habit.save(template('water'));
  server.rule = null;
  Object.assign(server.trackers[0] ?? {}, { archived_at: '2026-06-10T05:00Z' });
  expect(await habit.save(template('water'))).toBe('gone');
  expect(names(server)).toEqual([]);
  expect(server.trackers).toHaveLength(1);
});

test('a repeat does not wipe out what someone changed meanwhile', async () => {
  const server = new HabitsServer();
  const habit = await form(server);
  loseAnswers(server);
  await habit.save(template('water'));
  server.rule = null;
  Object.assign(server.trackers[0] ?? {}, { target_value: 10 });
  expect(await habit.save(template('water', { targetValue: 6 }))).toBe(
    'conflict'
  );
  expect(habit.getSnapshot().conflict?.targetValue).toBe(10);
  // Saving again after going back to the form asks again.
  habit.keepEditing();
  expect(await habit.save(template('water', { targetValue: 6 }))).toBe(
    'conflict'
  );
  expect(await habit.replaceTheirs()).toBe('saved');
  expect(server.trackers).toMatchObject([{ target_value: 6 }]);
});

test('a second tap while saving sends nothing', async () => {
  const server = new HabitsServer();
  const habit = await form(server);
  const outcomes = await Promise.all([
    habit.save(template('water')),
    habit.save(template('water')),
  ]);
  expect(outcomes).toEqual(['saved', 'stopped']);
  expect(names(server)).toEqual(['Water']);
});

test('changes a habit and clears what was emptied', async () => {
  const server = new HabitsServer();
  server.habit('run', { description: 'Old', quick_add_values: [1, 2] });
  server.entry('run', '2026-06-10', 3);
  const habit = await form(server, 'run');
  const { habit: opened, loggedFields } = habit.getSnapshot();
  expect(loggedFields).toEqual(['value']);
  if (!opened) throw new Error('not loaded');
  const change = { ...opened, name: 'Run', description: null };
  expect(await habit.save({ ...change, quickAddValues: [] })).toBe('saved');
  expect(server.trackers).toMatchObject([
    { name: 'Run', description: null, quick_add_values: [] },
  ]);
  expect(server.writes[0]?.body).not.toHaveProperty('creation_key');
});

test('sends what the person changed and leaves the rest alone', async () => {
  const server = new HabitsServer();
  const row = server.habit('run', { use_case: 'counter', target_value: 3 });
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  const theirs = [...(row.input_schema as object[]), field('mood', 'text')];
  row.input_schema = theirs;
  expect(await habit.save({ ...opened, name: 'Run' })).toBe('conflict');
  expect(habit.getSnapshot().theirParts).toEqual(['inputSchema']);
  expect(await habit.replaceTheirs()).toBe('saved');
  expect(Object.keys(server.writes[0]?.body ?? {}).sort()).toEqual([
    'composer_config',
    'composer_mode',
    'expected_updated_at',
    'name',
    'template_category',
    'use_case',
  ]);
  expect(row).toMatchObject({
    name: 'Run',
    use_case: 'counter',
    composer_mode: 'measurement',
    composer_config: { progress_variant: 'ring' },
    input_schema: theirs,
  });
});

test("keeps someone's new amounts next to the person's new unit", async () => {
  const server = new HabitsServer();
  const row = server.habit('run', {
    quick_add_values: [1, 2],
    composer_config: { unit: 'km', suggested_increments: [1, 2] },
  });
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  Object.assign(row, {
    quick_add_values: [5, 10],
    composer_config: { unit: 'km', suggested_increments: [5, 10] },
  });
  const composerConfig = { ...opened.composerConfig, unit: 'mi' };
  expect(await habit.save({ ...opened, composerConfig })).toBe('conflict');
  expect(await habit.replaceTheirs()).toBe('saved');
  expect(row).toMatchObject({
    quick_add_values: [5, 10],
    composer_config: { unit: 'mi', suggested_increments: [5, 10] },
  });
});

test.each([
  ['never sent', null],
  ['refused', json({ error: 'Invalid' }, 400)],
])('a change that was %s and taken back undoes nothing', async (_, answer) => {
  const server = new HabitsServer();
  const row = server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  if (answer) {
    server.rule = ({ method }, next) => (method === 'GET' ? next() : answer);
  } else row.target_value = 5;
  expect(await habit.save({ ...opened, name: 'Mine' })).toBe(
    answer ? 'refused' : 'conflict'
  );
  server.rule = null;
  row.name = 'Theirs';
  const writes = server.writes.length;
  habit.keepEditing();
  expect(await habit.save(opened)).toBe('saved');
  expect(server.writes).toHaveLength(writes);
  expect(row.name).toBe('Theirs');
});

test('going back to the first value is a choice once the question named it', async () => {
  const server = new HabitsServer();
  const row = server.habit('run', { target_value: 8 });
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  Object.assign(row, { target_value: 10, description: 'Theirs' });
  expect(await habit.save({ ...opened, targetValue: 6 })).toBe('conflict');
  habit.keepEditing();
  expect(await habit.save({ ...opened, targetValue: 8 })).toBe('conflict');
  expect(habit.getSnapshot().theirParts).toContain('targetValue');
  expect(server.writes).toHaveLength(0);
  expect(await habit.replaceTheirs()).toBe('saved');
  // The person never touched the description.
  expect(row).toMatchObject({ target_value: 8, description: 'Theirs' });
});

test('going back stays a choice when the server refused the change in between', async () => {
  const server = new HabitsServer();
  const row = server.habit('run', { target_value: 8 });
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  row.target_value = 10;
  const mine = { ...opened, name: 'Mine' };
  expect(await habit.save(mine)).toBe('conflict');
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({ error: 'Invalid' }, 400);
  expect(await habit.replaceTheirs()).toBe('refused');
  expect(await habit.save({ ...mine, targetValue: 6 })).toBe('refused');
  server.rule = null;
  expect(await habit.save({ ...mine, targetValue: 8 })).toBe('saved');
  expect(row).toMatchObject({ name: 'Mine', target_value: 8 });
});

describe('a change that arrives between reading and saving', () => {
  /** Someone else's change, just before the person's first one gets there. */
  const meanwhile = (server: HabitsServer, change: () => void) => {
    let left = 1;
    server.rule = ({ method }, next) => {
      if (method === 'PATCH' && left-- > 0) change();
      return next();
    };
  };
  async function open() {
    const server = new HabitsServer();
    const row = server.habit('run');
    const habit = await form(server, 'run');
    const { habit: opened } = habit.getSnapshot();
    if (!opened) throw new Error('not loaded');
    return { server, row, habit, mine: { ...opened, name: 'Mine' } };
  }
  const later = { updated_at: '2026-06-10T06:00:00Z' };

  test('is shown, not replaced', async () => {
    const { server, row, habit, mine } = await open();
    meanwhile(server, () => Object.assign(row, { target_value: 9, ...later }));
    expect(await habit.save(mine)).toBe('conflict');
    expect(habit.getSnapshot().conflict?.targetValue).toBe(9);
    expect(row).toMatchObject({ name: 'Habit run', target_value: 9 });
    expect(await habit.replaceTheirs()).toBe('saved');
    expect(row).toMatchObject({ name: 'Mine', target_value: 9 });
  });

  test('needs no question when it changed nothing the person sees', async () => {
    const { server, row, habit, mine } = await open();
    meanwhile(server, () => Object.assign(row, later));
    expect(await habit.save(mine)).toBe('saved');
    expect(row.name).toBe('Mine');
  });

  test('is not chased forever', async () => {
    const { server, habit, mine } = await open();
    server.rule = ({ method }, next) =>
      method === 'PATCH' ? json({ error: 'Changed' }, 409) : next();
    expect(await habit.save(mine)).toBe('unconfirmed');
    expect(server.writes).toHaveLength(2);
  });
});

test('saving an unchanged habit sends nothing', async () => {
  const server = new HabitsServer();
  const row = server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  row.target_value = 5;
  expect(await habit.save(opened)).toBe('saved');
  expect(server.writes).toHaveLength(0);
});

test('takes back a change that may have been saved', async () => {
  const server = new HabitsServer();
  server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  loseAnswers(server);
  expect(await habit.save({ ...opened, name: 'A' })).toBe('unconfirmed');
  server.rule = null;
  expect(await habit.save(opened)).toBe('saved');
  expect(names(server)).toEqual(['Habit run']);
});

test('an unexpected error while replacing leaves the form usable', async () => {
  const server = new HabitsServer();
  const row = server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  row.target_value = 5;
  expect(await habit.save({ ...opened, name: 'Run' })).toBe('conflict');
  server.rule = ({ method }, next) =>
    method === 'GET'
      ? next()
      : { status: 403, body: '{}', headers: { 'x-abuse-challenge': '1' } };
  jest.spyOn(server.challenge, 'obtain').mockRejectedValue(new Error('broken'));
  expect(await habit.replaceTheirs()).toBe('unconfirmed');
  expect(habit.getSnapshot()).toMatchObject({
    conflict: null,
    failure: 'unconfirmed',
  });
});

test('an entry without values still counts the main metric', async () => {
  const server = new HabitsServer();
  server.habit('run');
  server.entry('run', '2026-06-10', 3, { values: {} });
  const habit = await form(server, 'run');
  expect(habit.getSnapshot().loggedFields).toEqual(['value']);
});

test('asks before replacing a change made elsewhere', async () => {
  const server = new HabitsServer();
  const row = server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  row.target_value = 5;
  expect(await habit.save({ ...opened, name: 'Run' })).toBe('conflict');
  expect(server.writes).toHaveLength(0);
  // It changes once more while the question is open.
  row.target_value = 6;
  expect(await habit.replaceTheirs()).toBe('conflict');
  expect(habit.getSnapshot().conflict?.targetValue).toBe(6);
  habit.keepEditing();
  expect(habit.getSnapshot().conflict).toBeNull();
  expect(row).toMatchObject({ name: 'Habit run', target_value: 6 });
});

test("the person's own unconfirmed change is no conflict", async () => {
  const server = new HabitsServer();
  server.habit('run');
  const habit = await form(server, 'run');
  const { habit: opened } = habit.getSnapshot();
  if (!opened) throw new Error('not loaded');
  loseAnswers(server);
  expect(await habit.save({ ...opened, name: 'A' })).toBe('unconfirmed');
  server.rule = null;
  expect(await habit.save({ ...opened, name: 'B' })).toBe('saved');
  expect(names(server)).toEqual(['B']);
});

test.each([
  ['refused', json({ error: 'Invalid' }, 400), 'refused'],
  ['not allowed', json({ error: 'Workspace access denied' }, 403), 'forbidden'],
  ['too many', json({}, 429), 'rateLimited'],
  ['a server fault', json({}, 500), 'unconfirmed'],
  ['an answer without the habit', json({ success: true }), 'unconfirmed'],
])('%s is not saved, and is sent once', async (_, answer, outcome) => {
  const server = new HabitsServer();
  const habit = await form(server);
  server.rule = () => answer;
  expect(await habit.save(template('water'))).toBe(outcome);
  expect(server.writes).toHaveLength(1);
});

describe('in the list', () => {
  async function list(server: HabitsServer) {
    let ids = 0;
    const controller = new HabitsController(
      WS,
      server.api(),
      () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' }),
      () => `operation-${++ids}`,
      jest.fn()
    );
    controller.start();
    await controller.refresh();
    return controller;
  }
  const shown = (controller: HabitsController) =>
    controller.getSnapshot().habits?.map(({ card }) => card.tracker.name);

  test('a created habit shows even when reading it again fails', async () => {
    const server = new HabitsServer();
    const controller = await list(server);
    controller.openHabitForm(null);
    await controller.getSnapshot().habitForm?.save(template('water'));
    server.rule = () => ({ status: 503, body: '' });
    controller.closeHabitForm();
    await controller.refresh();
    expect(controller.getSnapshot().failure).toBe('unavailable');
    expect(shown(controller)).toEqual(['Water']);
  });

  test('archives only once the server confirmed it', async () => {
    const server = new HabitsServer();
    server.habit('run');
    const controller = await list(server);
    server.rule = ({ method }, next) => {
      if (method === 'GET') return next();
      throw new Error('connection lost');
    };
    expect(await controller.archiveHabit('run')).toBe('unconfirmed');
    expect(shown(controller)).toEqual(['Habit run']);
    server.rule = null;
    expect(await controller.archiveHabit('run')).toBeNull();
    expect(shown(controller)).toEqual([]);
    // A repeated request finds nothing to archive.
    expect(await controller.archiveHabit('run')).toBeNull();
  });

  test('does not archive a version the person has not seen', async () => {
    const server = new HabitsServer();
    const row = server.habit('run');
    const controller = await list(server);
    Object.assign(row, {
      name: 'Changed on the tablet',
      updated_at: '2026-06-10T04:00:00+00:00',
    });
    expect(await controller.archiveHabit('run')).toBe('conflict');
    await controller.refresh();
    expect(shown(controller)).toEqual(['Changed on the tablet']);
    expect(await controller.archiveHabit('run')).toBeNull();
    // The day it ends on is the person's. A plus in the time stays a plus.
    expect(server.writes.at(-1)?.path).toContain(
      'run?today=2026-06-10&expected_updated_at=2026-06-10T04%3A00%3A00%2B00%3A00'
    );
  });
});

test.each(['en', 'vi'] as const)(
  'opening and saving a habit changes nothing (%s)',
  (locale) => {
    const server = new HabitsServer();
    const row = server.habit('run', {
      description: 'Along the river',
      target_value: 2.125,
      quick_add_values: [0.5, 1.25, 1000],
      input_schema: [
        { key: 'value', label: 'Run', type: 'number', unit: 'km' },
        {
          key: 'mood',
          label: 'Mood',
          type: 'select',
          required: true,
          options: [{ label: 'Good', value: 'm1' }],
        },
      ],
    });
    const habit = parseHabitTracker(row);
    expect(
      sameHabit(unchanged(habitToFormValues(habit, locale), locale), habit)
    ).toBe(true);
  }
);

test('a metric of another kind can still be logged', () => {
  const chosen = habitTemplates('en').find(
    ({ composerMode }) => composerMode === 'quick_check'
  );
  if (!chosen) throw new Error('no such template');
  const values = templateToFormValues(chosen, TODAY, 'en');
  const source = buildHabitFormSourceDraft(values, TODAY, 'en');
  const mode = (type: 'boolean' | 'number') => {
    const built = validateAndBuildHabitFormPayload(
      {
        ...source,
        name: 'Read',
        inputSchema: source.inputSchema.map((item) => ({ ...item, type })),
      },
      undefined,
      'en',
      getMessages('en'),
      source
    );
    return built.ok && built.payload.composerMode;
  };
  expect(mode('boolean')).toBe('quick_check');
  expect(mode('number')).toBe('advanced_custom');
});

test('every template can be saved as it is, in both languages', () => {
  for (const locale of ['en', 'vi'] as const) {
    const { templates } = habitTemplateTexts[locale];
    const all = habitTemplates(locale);
    expect(all.map(({ id }) => id).sort()).toEqual(
      Object.keys(templates).sort()
    );
    for (const item of all) {
      const values = templateToFormValues(item, TODAY, locale);
      const content = unchanged({ ...values, name: item.name }, locale);
      expect(content.startDate).toBe(TODAY);
      expect(content.targetValue).toBe(item.targetValue);
    }
  }
  const water = habitTemplates('vi').find(({ id }) => id === 'water');
  expect(water?.inputSchema[0]).toMatchObject({
    key: 'glasses',
    label: 'Uống nước',
    unit: 'ly',
  });
});
