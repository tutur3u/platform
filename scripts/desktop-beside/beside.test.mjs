import assert from 'node:assert/strict';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EMPTY_DAY, rowWords } from '../desktop-canary/signed-use/steps.mjs';
import {
  GREEN,
  NOT_TESTED,
  RED,
  Stop,
} from '../desktop-canary/signed-use/words.mjs';
import {
  DATA_NAME,
  IDENTIFIER,
  PRODUCT,
} from '../desktop-canary/verify/app-info.mjs';
import { PUBLIC } from '../desktop-stable/contract.mjs';
import {
  assertOwn,
  atRest,
  closeOffer,
  inTime,
  quit,
  quitInFront,
  watchNames,
} from './checks.mjs';
import {
  changeOneByte,
  fileToChange,
  giveWholeTime,
  onlySumDiffers,
} from './control.mjs';
import { CHANGE_SEEN, judge, PARTS, wordOf } from './judge.mjs';
import {
  CANARY,
  changesIn,
  entriesIn,
  linesOf,
  linesOfAll,
  ownerOf,
  PARENTS,
  placesIn,
  STABLE,
  UNKNOWN,
} from './places.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../../.github/workflows/desktop-canary-beside.yaml');
const beside = read('./beside.mjs');
const all = [
  'apart',
  'beside',
  'checks',
  'control',
  'judge',
  'places',
  'together',
]
  .map((name) => read(`./${name}.mjs`))
  .join('\n');

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'beside-'));
  t.after(() => rmSync(path, { recursive: true }));
  return path;
}
/** A time as macOS writes it, which no date can hold. */
const uneven = (path) =>
  utimesSync(path, 1798764800.1234567, 1798764800.1234567);

test('each name has the one owner that the builds give it', () => {
  const of = {
    [STABLE]: [
      PUBLIC.product,
      PUBLIC.data,
      PUBLIC.id,
      `${PUBLIC.id}.plist`,
      `${PUBLIC.id}.0A1B2C3D-0A1B-0A1B-0A1B-0A1B2C3D4E5F.plist`,
      `${PUBLIC.id}.savedState`,
      `${PUBLIC.data} Safe Storage`,
      `${PUBLIC.data} Key`,
    ],
    [CANARY]: [
      PRODUCT,
      DATA_NAME,
      IDENTIFIER,
      `${IDENTIFIER}.plist`,
      `${IDENTIFIER}.engine`,
      `${DATA_NAME} Safe Storage`,
    ],
    [UNKNOWN]: [
      'com.tuturuuu.desktop.nightly',
      'com.tuturuuu.desktop.canary.trial',
      `${PUBLIC.data} Test`,
      `${PUBLIC.data} Nightly`,
      'Tuturuuu-2027-01-01-120000.ips',
      'com.tutur3u.lumen',
    ],
  };
  for (const [owner, names] of Object.entries(of))
    for (const name of names) assert.equal(ownerOf(name), owner, name);
  for (const name of ['com.apple.finder.plist', 'Google', 'Electron'])
    assert.equal(ownerOf(name), null);
});

test('every kind of change is found, and nothing else', (t) => {
  const library = folder(t);
  const data = `Application Support/${PUBLIC.data}`;
  const at = (...names) => join(library, data, ...names);
  mkdirSync(at('This Mac'), { recursive: true });
  mkdirSync(join(library, 'Application Support', DATA_NAME));
  mkdirSync(join(library, 'Application Support', 'Other'));
  for (const name of ['same', 'bytes', 'rights', 'gone'])
    writeFileSync(at('This Mac', name), 'made up');
  symlinkSync('same', at('link'));
  assert.deepEqual(placesIn(library), [
    { owner: CANARY, path: `Application Support/${DATA_NAME}` },
    { owner: STABLE, path: data },
  ]);
  const changed = join(data, 'This Mac', 'bytes');
  uneven(join(library, changed));
  giveWholeTime(join(library, changed));
  const before = linesOf(library, data);
  assert.deepEqual(changesIn(before, linesOf(library, data)), []);

  changeOneByte(library, changed);
  const now = linesOf(library, data);
  assert.ok(onlySumDiffers(before.get(changed), now.get(changed)));
  chmodSync(at('This Mac', 'rights'), 0o600);
  rmSync(at('This Mac', 'gone'));
  rmSync(at('link'));
  symlinkSync('bytes', at('link'));
  writeFileSync(at('more'), '');
  assert.deepEqual(changesIn(before, linesOf(library, data)), [
    `changed ${data}/This Mac/bytes`,
    `changed ${data}/This Mac/rights`,
    `changed ${data}/link`,
    `missing ${data}/This Mac/gone`,
    `new ${data}/more`,
  ]);
});

test('the control changes the sum of one file and nothing else', (t) => {
  const base = folder(t);
  mkdirSync(join(base, 'data'));
  writeFileSync(join(base, 'data', 'empty'), '');
  writeFileSync(join(base, 'data', 'form'), 'made up', { mode: 0o640 });
  const path = fileToChange(linesOf(base, 'data'), 'data');
  assert.equal(path, 'data/form');
  const full = join(base, path);
  uneven(full);
  const state = () => {
    const { mode, mtimeNs, size } = lstatSync(full, { bigint: true });
    return { mode, mtimeNs, size };
  };
  giveWholeTime(full);
  const before = state();
  assert.equal(before.mtimeNs % 1_000_000n, 0n);
  const lines = linesOf(base, 'data');
  changeOneByte(base, path);
  assert.deepEqual(state(), before);
  assert.notEqual(readFileSync(full, 'utf8'), 'made up');
  const later = linesOf(base, 'data');
  assert.deepEqual(changesIn(lines, later), [`changed ${path}`]);
  assert.ok(onlySumDiffers(lines.get(path), later.get(path)));
  assert.throws(() => fileToChange(lines, 'dat'), { word: NOT_TESTED });
});

test('only another sum counts as the change of the control', () => {
  const line = 'file 100600 7 1000 aa';
  assert.ok(onlySumDiffers(line, 'file 100600 7 1000 bb'));
  for (const now of [
    line,
    'file 100644 7 1000 bb',
    'file 100600 8 1000 bb',
    'file 100600 7 1001 bb',
    'folder 100600',
    undefined,
  ])
    assert.equal(onlySumDiffers(line, now), false, now);
});

test('Lumen on its own fails the test, and other new names are only noted', (t) => {
  const home = folder(t);
  for (const parent of PARENTS)
    mkdirSync(join(home, 'Library', parent), { recursive: true });
  mkdirSync(join(home, 'Library/Caches/Old'));
  mkdirSync(join(home, '.local/share'), { recursive: true });
  mkdirSync(join(home, '.config'));
  const notes = [];
  const look = watchNames(home, (line) => notes.push(line));
  look();
  assert.deepEqual(notes, []);
  mkdirSync(join(home, 'Library/Caches/Other'));
  mkdirSync(join(home, '.other'));
  // Inside the data of an app it belongs to this app.
  const data = join(home, 'Library/Application Support', DATA_NAME);
  mkdirSync(join(data, 'Lumen'), { recursive: true });
  look();
  look();
  assert.deepEqual(notes.toSorted(), [
    'new name: .other',
    `new name: Library/Application Support/${DATA_NAME}`,
    'new name: Library/Caches/Other',
  ]);
  for (const path of [
    '.lumen',
    '.local/share/lumen-desktop',
    '.local/share/Lumen',
    '.config/lumen',
    ...PARENTS.map((parent) => `Library/${parent}/Lumen`),
    'Library/Application Support/Lumen Preview 1',
    'Library/Logs/lumen.log',
  ]) {
    mkdirSync(join(home, path));
    assert.throws(look, { word: RED }, path);
    // Also when it was there from the start.
    assert.throws(
      watchNames(home, () => {}),
      { word: RED },
      path
    );
    rmSync(join(home, path), { recursive: true });
  }
  look();
  // Our name where no look compares it, and no fault of an app that we know.
  for (const path of ['Tuturuuu Trial', '.tuturuuu', '.local/share/Tuturuuu']) {
    mkdirSync(join(home, path));
    assert.throws(look, { word: NOT_TESTED }, path);
    rmSync(join(home, path), { recursive: true });
  }
  look();
  // Every look at the apps comes with this one, and one is at the very end.
  assert.match(beside, /^function found\(\) \{\n {2}lookAround\(\);$/mu);
  assert.match(
    beside,
    /await step\('nothing of Lumen[^']*', \(\) => found\(\)\);/u
  );
});

test('files rest only after three equal looks in a row', async () => {
  const restOf = async (...sums) => {
    let looks = 0;
    const look = () =>
      new Map([['file', sums[Math.min(looks++, sums.length - 1)]]]);
    const lines = await atRest(look, () => {});
    return [lines.get('file'), looks];
  };
  assert.deepEqual(await restOf('a'), ['a', 3]);
  // Two equal looks and then a late change.
  assert.deepEqual(await restOf('a', 'a', 'b'), ['b', 5]);
  assert.deepEqual(await restOf('a', 'b', 'a', 'a', 'c'), ['c', 7]);
  let count = 0;
  await assert.rejects(
    atRest(
      () => new Map([['file', String((count += 1))]]),
      () => {}
    ),
    { word: NOT_TESTED }
  );
});

/** A page with these texts, which answers as the helper on a Mac does. */
function page(...texts) {
  const calls = [];
  const has = (pattern) =>
    texts.some((one) => new RegExp(pattern, 'u').test(one));
  return {
    calls,
    hasOnly(there, gone) {
      calls.push('hasOnly');
      if (has(gone)) return false;
      if (has(there)) return true;
      throw new Error('unclear');
    },
    shows(pattern) {
      calls.push(`shows ${pattern}`);
      return has(pattern);
    },
    hands: (...words) => calls.push(words.join(' ')) > 0,
    quit: () => calls.push('quit'),
  };
}

test('the page is checked for the other form before the own one', () => {
  const app = { owner: STABLE, title: 'Survey stable' };
  const other = { owner: CANARY, title: 'Survey canary' };
  const check = (...texts) => {
    const started = page('New form', ...texts);
    assertOwn(started, app, other);
    return started.calls;
  };
  assert.deepEqual(check('Survey stable 10:00'), [
    'hasOnly',
    `shows ${rowWords(app.title)}`,
    'hasOnly',
  ]);
  const foreign = { word: RED, message: 'The form of the other app is there' };
  assert.throws(() => check('Survey stable', 'Survey canary'), foreign);
  assert.throws(() => check('Survey canary'), foreign);
  // A lost form is a fault of the app, and not a page that we could not read.
  assert.throws(() => check(), {
    word: RED,
    message: 'The form of stable is not there',
  });
});

test('the offer of the lock is closed before Command-Q', async () => {
  const shown = page('Not Now');
  await quitInFront(shown, () => shown.calls.push('front'));
  assert.deepEqual(shown.calls, [
    'front',
    'shows ^Not Now$',
    'press ^Not Now$',
    'quit',
  ]);
  const alone = page('Not Now');
  await quit(alone);
  assert.deepEqual(alone.calls, shown.calls.slice(1));
  const without = page();
  closeOffer(without);
  assert.deepEqual(without.calls, ['shows ^Not Now$']);
  const behind = page();
  await assert.rejects(
    quitInFront(behind, () => null),
    { word: NOT_TESTED }
  );
  assert.deepEqual(behind.calls, []);
});

test('a folder that cannot be read never counts as empty', (t) => {
  const library = folder(t);
  assert.deepEqual(placesIn(library), []);
  writeFileSync(join(library, 'Caches'), 'this is a file');
  assert.throws(() => placesIn(library), { code: 'ENOTDIR' });
});

test('entries of the keychain have an owner and show a change', () => {
  const entry = (service, account, date) =>
    `keychain: "/made-up.keychain-db"\nversion: 512\nclass: "genp"\nattributes:\n    0x00000007 <blob>="${service}"\n    "acct"<blob>="${account}"\n    "mdat"<timedate>=0x00  "${date}"\n    "svce"<blob>="${service}"\n`;
  const ofStable = entry(`${PUBLIC.data} Safe Storage`, PUBLIC.data, '1');
  const ofCanary = entry(`${DATA_NAME} Safe Storage`, DATA_NAME, '1');
  const found = entriesIn(ofStable + ofCanary + entry('Other', 'x', '1'));
  assert.deepEqual(
    found.map(({ owner, name }) => [owner, name]),
    [
      [STABLE, `keychain entry ${PUBLIC.data} Safe Storage / ${PUBLIC.data}`],
      [CANARY, `keychain entry ${DATA_NAME} Safe Storage / ${DATA_NAME}`],
    ]
  );
  const [later] = entriesIn(ofStable.replace('"1"', '"2"'));
  assert.notEqual(later.sum, found[0].sum);
  const [mixed] = entriesIn(
    entry(`${PUBLIC.data} Safe Storage`, DATA_NAME, '1')
  );
  assert.equal(mixed.owner, UNKNOWN);
  assert.deepEqual(entriesIn(''), []);
});

test('two entries of one service never hide each other', () => {
  const service = `${PUBLIC.data} Safe Storage`;
  const entry = (account, date) =>
    `keychain: "/made-up.keychain-db"\nclass: "genp"\nattributes:\n    "acct"<blob>="${account}"\n    "mdat"<timedate>=0x00  "${date}"\n    "svce"<blob>="${service}"\n`;
  const look = (...entries) => linesOfAll('/', entriesIn(entries.join('')));
  const name = (account) => `keychain entry ${service} / ${account}`;
  const before = look(entry('a', '1'), entry('b', '1'));
  assert.deepEqual([...before.keys()], [name('a'), name('b')]);
  assert.deepEqual(changesIn(before, look(entry('a', '2'), entry('b', '1'))), [
    `changed ${name('a')}`,
  ]);
  // The same account too, in any order.
  const same = look(entry('a', '1'), entry('a', '2'));
  const turned = look(entry('a', '2'), entry('a', '1'));
  assert.deepEqual(changesIn(same, turned), []);
  for (const other of [
    look(entry('a', '3'), entry('a', '2')),
    look(entry('a', '1'), entry('a', '3')),
    look(entry('a', '1')),
    look(entry('a', '2')),
  ])
    assert.deepEqual(changesIn(same, other), [`changed ${name('a')}`]);
});

test('a fault after the time without a network is NOT TESTED', async () => {
  const fault = () => {
    throw new Stop(RED, 'The app did not quit');
  };
  let isOver = false;
  const isLate = () => isOver;
  await inTime(() => {}, isLate);
  await assert.rejects(inTime(fault, isLate), { word: RED });
  const late = () => {
    isOver = true;
    fault();
  };
  await assert.rejects(inTime(late, isLate), { word: NOT_TESTED });
  // And no step starts any more.
  let isStarted = false;
  const start = () => {
    isStarted = true;
  };
  await assert.rejects(inTime(start, isLate), { word: NOT_TESTED });
  assert.equal(isStarted, false);
  // The same limit as the one of the network, for every step.
  assert.match(beside, /offSince >= LAST_SECONDS \* 1000;/u);
  assert.match(
    beside,
    /=> stepOfMac\(name, \(\) => inTime\(action, isLate\)\);/u
  );
});

test('a job is good only with its own word and after every step', () => {
  const good = Array(5).fill('success');
  for (const [part, word] of Object.entries(PARTS)) {
    assert.equal(wordOf(part, word, good), word);
    assert.equal(wordOf(part, RED, []), RED);
    assert.equal(wordOf(part, '', good), NOT_TESTED);
    assert.equal(wordOf(part, word, []), NOT_TESTED);
    for (const at of good.keys())
      assert.equal(wordOf(part, word, good.with(at, 'failure')), NOT_TESTED);
  }
  assert.equal(wordOf('control', GREEN, good), NOT_TESTED);
  assert.equal(wordOf('apart', CHANGE_SEEN, good), NOT_TESTED);
  assert.equal(wordOf('toString', GREEN, good), NOT_TESTED);
});

test('the run is green only as a whole, and never without the control', () => {
  const run = { words: { ...PARTS }, result: 'success', attempt: '1' };
  assert.equal(judge(run).isGreen, true);
  assert.equal(judge({ ...run, attempt: '2' }).isGreen, false);
  for (const result of ['failure', 'cancelled', 'skipped', undefined])
    assert.equal(judge({ ...run, result }).isGreen, false);
  for (const part of Object.keys(PARTS))
    for (const word of [RED, NOT_TESTED, '', undefined])
      assert.equal(
        judge({ ...run, words: { ...PARTS, [part]: word } }).isGreen,
        false
      );
  const { lines } = judge({ ...run, words: { ...PARTS, control: NOT_TESTED } });
  assert.ok(lines.every(({ word }) => word === NOT_TESTED));
});

test('it starts by hand, from protected main and only once', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  const condition = /^ {4}if: (.+inputs\.main_sha)$/mu.exec(workflow)[1];
  for (const part of [
    "github.repository == 'tutur3u/platform'",
    "github.event_name == 'workflow_dispatch'",
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    'github.run_attempt == 1',
    'github.sha == inputs.main_sha',
  ])
    assert.ok(condition.split(' && ').includes(part), part);
  assert.doesNotMatch(workflow, /run:.*\$\{\{/u);
});

test('one step has the key, another one the address, and no app either', () => {
  const steps = workflow.split(/\n {6}- /u).slice(1);
  const withSecret = steps.filter((one) => one.includes('secrets.'));
  assert.deepEqual(
    withSecret.map((one) => /run: (.+)$/mu.exec(one)[1]),
    ['fetch', 'open'].map(
      (mode) => `node scripts/desktop-canary/signed-use/open.mjs ${mode}`
    )
  );
  for (const one of withSecret)
    assert.equal(one.match(/secrets\.\w+/gu).length, 1);
});

test('each part has a job and an output, and nothing leaves unlocked', () => {
  const [, parts] = /^ {8}part: \[(.+)\]$/mu.exec(workflow);
  assert.deepEqual(parts.split(', '), Object.keys(PARTS));
  for (const part of Object.keys(PARTS))
    assert.ok(workflow.includes(`${part}: \${{ steps.word.outputs.${part} }}`));
  const order = ['clear', 'remove', 'job "$PART"'].map((one) =>
    workflow.indexOf(`.mjs ${one}`)
  );
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
  assert.match(
    workflow,
    /if: always\(\) && steps\.seal\.outcome == 'success'\n {8}with:\n.+\n {10}path: \$\{\{ runner\.temp \}\}\/signed-use\.tar\.age\n/u
  );
});

test('the public log gets names of steps and fixed words only', () => {
  const logs = all.match(/console\.\w+\([^\n]*/gu);
  assert.deepEqual(logs, [
    "console.log('PASS clear');",
    "console.log('FAIL clear');",
    "console.log('PASS end');",
  ]);
});

test('the empty day on Home is the shared text', () => {
  assert.ok(beside.includes("hasOnly(EMPTY_DAY, '^Start on this Mac$')"));
  assert.ok(!all.includes(EMPTY_DAY));
});

test('the words that it looks for are in the app', () => {
  const app = '../../apps/desktop/app/';
  const forms = read(`${app}pages/src/ui/app/texts/forms.ts`);
  for (const text of [
    'New form',
    'Form title',
    'Description',
    'Saved on this Mac',
  ]) {
    assert.ok(all.includes(`'^${text}$'`), text);
    assert.ok(forms.includes(`'${text}'`), text);
  }
});
