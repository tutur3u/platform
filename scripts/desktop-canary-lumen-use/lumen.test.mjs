import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertInUse, assertThere } from './projects.mjs';
import { assertClosed, withoutQuestion } from './question.mjs';
import { MADE_UP, only, row, SCREEN, typed, within } from './screen.mjs';

/** Canary 56. */
const COMMIT = '63e1ec4642c5';
const here = import.meta.dirname;
const git = (...args) =>
  execFileSync('git', ['-C', here, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });

test('Canary 56 has every screen word', (t) => {
  // A shallow clone can't say. REQUIRE_SOURCE=1 makes that a failure.
  const has =
    spawnSync('git', ['-C', here, 'cat-file', '-e', `${COMMIT}^{commit}`])
      .status === 0;
  if (!has && !process.env.REQUIRE_SOURCE)
    return t.skip(`commit ${COMMIT} is not in this clone`);
  const missing = Object.entries(SCREEN).filter(([, { text, file, part }]) => {
    const source = git('show', `${COMMIT}:${file}`);
    const forms = part ? [text] : [`'${text}'`, `"${text}"`];
    return !forms.some((one) => source.includes(one));
  });
  assert.deepEqual(
    missing.map(([key, { text }]) => `${key}: ${text}`),
    []
  );
});

test('the steps look only for words of the list', () => {
  const script = readFileSync(join(here, 'steps.mjs'), 'utf8');
  const used = [
    ...script.matchAll(
      /(?:only\(|within\(|SCREEN\.|\btap\(|\bword\(|\bfill\(|\bpart\(|\bsettings\(|\bgone\()'?([A-Za-z]+)/gu
    ),
  ]
    .map(([, key]) => key)
    .filter((key) => SCREEN[key] === undefined)
    .filter(
      (key) =>
        ![
          'key',
          'name',
          'field',
          'place',
          'line',
          'marker',
          'titleKey',
          'bodyKey',
          'const',
          'workspace',
        ].includes(key)
    );
  assert.deepEqual(used, []);
});

test('every answer to a question is followed by a look that it is closed', () => {
  const script = readFileSync(join(here, 'steps.mjs'), 'utf8');
  const steps = script.slice(script.indexOf('/** Steps 1 to 3. */'));
  const found = [
    ...steps.matchAll(
      /await (escape\(\)|tap\('(?:yesDelete|keepEditing|chooseWhere)'\)|closed\((?:only\('\w+'\)|newProject\(\)), '(\w+)')/gu
    ),
  ];
  const answers = found.filter((_, at) => at % 2 === 0);
  const looks = found.filter((_, at) => at % 2 === 1);
  assert.equal(answers.length, 8);
  assert.equal(looks.length, 8);
  for (const [, said] of answers) assert.doesNotMatch(said, /^closed/u);
  for (const [, , title] of looks) assert.ok(SCREEN[title], title);
  // Return is only for the save window of macOS.
  assert.equal(steps.match(/key\('enter'\)/gu)?.length, 1);
});

test('templates are filled, and a pattern means only its word', () => {
  const name = 'Garden 2';
  assert.match(
    `Delete the project “${name}”?`,
    new RegExp(only('deleteProjectTitle', { name }), 'u')
  );
  assert.match(
    'Delete “Tomatoes 2”?',
    new RegExp(only('deleteRecordTitle', { name: 'Tomatoes 2' }), 'u')
  );
  assert.match(
    'Actions for Garden',
    new RegExp(only('actionsFor', { name: 'Garden' }), 'u')
  );
  assert.doesNotMatch(
    'Actions for Garden 2',
    new RegExp(only('actionsFor', { name: 'Garden' }), 'u')
  );
  assert.doesNotMatch('Delete…', new RegExp(only('yesDelete'), 'u'));
  assert.doesNotMatch('Export All', new RegExp(only('export'), 'u'));
  assert.match(
    'x You are using this project now. Another one opens instead. y',
    new RegExp(within('inUseNow'), 'u')
  );
  assert.match(
    'Open Garden',
    new RegExp(only('openOne', { name: 'Garden' }), 'u')
  );
  assert.doesNotMatch(
    'Open Garden 2',
    new RegExp(only('openOne', { name: 'Garden' }), 'u')
  );
  assert.match(
    'New project in Personal',
    new RegExp(only('newProject', { workspace: 'Personal' }), 'u')
  );
  assert.match('Tomatoes Notes', new RegExp(row('Tomatoes'), 'u'));
});

test('what is typed into the search is not taken for its result', () => {
  for (const place of ['placeProjects', 'placeData']) {
    const entry = new RegExp(only(place), 'u');
    assert.match(SCREEN[place].text, entry);
    assert.doesNotMatch(typed(place), entry);
  }
});

test('the button of a memory is not its question, and not “Delete…”', () => {
  const name = MADE_UP.memory;
  const button = new RegExp(only('removeMemory', { name }), 'u');
  const title = new RegExp(only('deleteRecordTitle', { name }), 'u');
  assert.match('Delete “Watering”', button);
  assert.doesNotMatch('Delete “Watering”?', button);
  assert.doesNotMatch('Delete…', button);
  assert.match('Delete “Watering”?', title);
  assert.doesNotMatch('Delete “Watering”', title);
});

/** A made-up app: the names on its one page. */
const page = (...names) => {
  const has = (pattern) =>
    names.some((name) => new RegExp(pattern, 'u').test(name));
  return {
    shows: has,
    hasOnly: (there, gone) => has(there) && !has(gone),
  };
};
const LIST = 'New project in Personal';

const pause = async () => {};
test('a question that is still open is not a pass', async () => {
  const name = 'Garden 2';
  const title = only('deleteProjectTitle', { name });
  const said = `Delete the project “${name}”?`;
  const marker = only('newProject', { workspace: 'Personal' });
  const look = (app) => assertClosed(app, marker, title, said, pause);
  const rows = [LIST, 'Actions for General', 'Actions for Garden 2'];
  // The page behind it can be read, as in step 10 of the first run.
  await assert.rejects(look(page(...rows, 'Open General', said)), {
    word: 'RED',
    message: `the question “${said}” is still open`,
  });
  await look(page(...rows, 'Open General'));
  // It may take a moment to go.
  let looks = 0;
  const slow = page(...rows);
  await look({ ...slow, shows: () => ++looks < 4 });
  assert.equal(looks, 5);
  // A page that could not be read says nothing.
  const unread = () => {
    throw new Error('The page could not be read as a whole');
  };
  await assert.rejects(
    look({ shows: () => false, hasOnly: unread }),
    /could not be read/u
  );
});

test('the unsent text behind its open question is not a pass', async () => {
  const text = MADE_UP.question;
  const start = SCREEN.start.text;
  const title = SCREEN.unsentTitle.text;
  const look = (app) =>
    assertClosed(app, only('start'), only('unsentTitle'), title, pause);
  await assert.rejects(look(page(start, text, title)), /is still open/u);
  await look(page(start, text));
});

test('a missing question says what became of the app', () => {
  const text = `^${MADE_UP.question}$`;
  const on = (isRunning, ...names) =>
    withoutQuestion({ ...page(...names), isRunning }, text);
  const yes = () => true;
  assert.match(
    on(() => false, MADE_UP.question),
    /has ended without asking/u
  );
  assert.match(on(yes, MADE_UP.question), /still runs, and the text is there/u);
  assert.match(on(yes, 'Home'), /still runs, and the text was not seen/u);
  const unread = () => {
    throw new Error('The processes could not be read');
  };
  assert.match(on(unread), /unclear if the app still runs/u);
});

test('General in use after the restore is not Garden 2 in use', () => {
  const wrong = page(
    LIST,
    'Actions for General',
    'Actions for Garden 2',
    'Open Garden 2'
  );
  assert.throws(
    () => assertInUse(wrong, 'Garden 2', 'General'),
    /“Garden 2” is not in use/u
  );
  const both = page(LIST, 'Actions for General', 'Actions for Garden 2');
  assert.throws(
    () => assertInUse(both, 'Garden 2', 'General'),
    /“General” has no “Open” button/u
  );
  const right = page(
    LIST,
    'Actions for General',
    'Open General',
    'Actions for Garden 2'
  );
  assertInUse(right, 'Garden 2', 'General');
});

test('Garden 2 only under “Deleted projects” is not there', () => {
  const deleted = page(
    LIST,
    'Actions for General',
    'Deleted projects',
    'Garden 2',
    'Restore Garden 2'
  );
  assert.throws(
    () => assertThere(deleted, 'Garden 2'),
    /“Garden 2” has no row of its own/u
  );
  assertInUse(deleted, 'General');
});

const verdict = (env) =>
  spawnSync(process.execPath, [join(here, 'verdict.mjs'), 'run'], {
    env: { PATH: process.env.PATH, ...env },
  }).status;
test('green needs both parts, the control and one attempt', () => {
  const good = {
    UNSENT: 'GREEN',
    LIBRARY: 'GREEN',
    CONTROL: 'LOSS SEEN',
    JOBS: 'success',
    ATTEMPT: '1',
  };
  assert.equal(verdict(good), 0);
  for (const bad of [
    { UNSENT: 'RED' },
    { LIBRARY: '' },
    { CONTROL: 'NOT TESTED' },
    { JOBS: 'skipped' },
    { ATTEMPT: '2' },
  ])
    assert.equal(verdict({ ...good, ...bad }), 1);
});
