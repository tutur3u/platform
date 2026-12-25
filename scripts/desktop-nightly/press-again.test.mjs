import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ANSWERS, lineOf, pressUntilAnswered } from './press-again.mjs';

/** An app that has started at 0 and takes a press only from `ready` on. */
function anApp({
  start = 2,
  ready = 0,
  answers = [],
  text = 'Copy?',
  slow = 1,
  state = () => 'free',
}) {
  let [time, takenAt] = [start * 1000, null];
  const result = pressUntilAnswered({
    since: 0,
    now: () => time,
    wanted: /^Copy\?$/u,
    press() {
      const answer = answers.shift() ?? 'pressed';
      if (answer === 'pressed' && time >= ready * 1000) takenAt ??= time;
      return answer;
    },
    look(seconds) {
      const shownAt = takenAt === null ? Infinity : takenAt + slow * 1000;
      const isShown = shownAt <= time + seconds * 1000;
      time = isShown ? Math.max(time, shownAt) : time + seconds * 1000;
      return isShown ? text : null;
    },
    state: () => state(time / 1000),
    pause(ms) {
      time += ms;
    },
  });
  const times = result.presses.map(({ at }) => at);
  return { ...result, times, line: lineOf('stop 0', result) };
}

test('a window after the first press means exactly one press', () => {
  const { isShown, times, line } = anApp({});
  assert.deepEqual([isShown, times], [true, [2]]);
  assert.equal(
    line,
    'PRESSES stop 0: 1 (2 s), the window at 3 s after the start'
  );
});

test('a dropped press is made again after ten seconds, and the log says so', () => {
  const { isShown, times, line } = anApp({ ready: 15 });
  assert.deepEqual([isShown, times], [true, [2, 12, 22]]);
  assert.equal(
    line,
    'PRESSES stop 0: 3 (2 s, 12 s, 22 s), the window at 23 s after the start. KNOWN: click during the start check may have been dropped'
  );
});

test('without a window it ends after five presses and 60 seconds more', () => {
  const { isShown, times, at, line } = anApp({ ready: Infinity });
  assert.deepEqual([isShown, times], [false, [2, 12, 22, 32, 42]]);
  assert.equal(at, 102);
  assert.match(line, /no window, though the entry could be pressed at 102 s/u);
});

test('a slow window after the last press still counts', () => {
  const { isShown, times, at } = anApp({ ready: 42, slow: 59 });
  assert.deepEqual([isShown, times.length, at], [true, 5, 101]);
});

test('the first press may come late, and is then the only one', () => {
  const late = anApp({ start: 90 });
  assert.deepEqual([late.isShown, late.times], [true, [90]]);
  const never = anApp({ start: 90, ready: Infinity });
  assert.deepEqual([never.isShown, never.times], [false, [90]]);
  assert.equal(never.at, 150);
});

test('nothing is pressed again later than 60 seconds after the start', () => {
  const { isShown, times } = anApp({ start: 45, ready: Infinity });
  assert.deepEqual([isShown, times], [false, [45, 55]]);
});

test('an entry that is missing or off, or a refused press, ends it', () => {
  const off = anApp({ answers: ['missing'] });
  assert.deepEqual([off.isShown, off.times.length], [false, 1]);
  assert.match(off.line, /^PRESSES stop 0: 0 \(\), the entry is missing or/u);
  const refused = anApp({ answers: ['refused'] });
  assert.deepEqual([refused.isShown, refused.times], [false, [2]]);
  assert.match(refused.line, /: 1 \(2 s refused\), macOS refused the press/u);
  const second = anApp({ ready: Infinity, answers: ['pressed', 'refused'] });
  assert.deepEqual([second.isShown, second.times], [false, [2, 12]]);
});

test('another window ends it without a further press', () => {
  const { isShown, why, times } = anApp({ text: 'Nothing was copied' });
  assert.deepEqual([isShown, why, times], [false, 'other', [2]]);
});

test('nothing is pressed while a folder for a copy is there', () => {
  // The app makes one for a moment, also when it only looks.
  const looks = (time) => (time > 5 && time < 25 ? 'begun' : 'free');
  const { isShown, times } = anApp({ ready: 30, state: looks });
  assert.deepEqual([isShown, times], [true, [2, 32]]);
  const stays = (time) => (time > 5 ? 'begun' : 'free');
  const never = anApp({ ready: Infinity, state: stays });
  assert.deepEqual([never.isShown, never.times, never.at], [false, [2], 62]);
  const always = anApp({ state: () => 'begun' });
  assert.deepEqual([always.isShown, always.times], [false, []]);
  assert.match(always.line, /no window, and the entry was never pressed/u);
});

test('the folder has five seconds to go once the window is there', () => {
  const goesAt = (end) => (time) => (time > 2 && time < end ? 'begun' : 'free');
  const brief = anApp({ state: goesAt(7) });
  assert.deepEqual([brief.isShown, brief.times, brief.at], [true, [2], 3]);
  const stays = anApp({ state: goesAt(9) });
  assert.deepEqual([stays.isShown, stays.times], [false, [2]]);
  assert.match(stays.line, /a window, but a folder for a copy is there/u);
});

test('another note or process ends it, also when the window comes', () => {
  const state = (time) => (time > 2 ? 'changed' : 'free');
  for (const ready of [0, Infinity]) {
    const { isShown, why, times } = anApp({ ready, state });
    assert.deepEqual([isShown, why, times], [false, 'changed', [2]]);
  }
});

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

test('only this entry of the menu is pressed in this way', async () => {
  const check = await read('./takeover-check.mjs');
  const use = await read('./takeover-use.mjs');
  assert.doesNotMatch(check, /menu\('File'/u);
  assert.equal(use.match(/pressUntilAnswered\(/gu).length, 1);
  const places = [
    ...check.matchAll(
      /check\(\s*'([^']+)',\s+started\.asksToCopy\('([^']+)'/gu
    ),
  ];
  const names = ['both 6', 'waits 3', 'stop 0', 'key 4', 'unused 4', 'full 2'];
  assert.deepEqual(
    places.map(([, name]) => name),
    names
  );
  assert.deepEqual(
    places.map(([, , name]) => name),
    names
  );
  assert.equal(check.match(/asksToCopy/gu).length, names.length);
});

test('a window opens only the way that its place needs', async () => {
  const check = await read('./takeover-check.mjs');
  const uses = [...check.matchAll(/asksToCopy\('([^']+)', SAYS\.(\w+)\)/gu)];
  assert.deepEqual(Object.fromEntries(uses.map(([, ...one]) => one)), {
    'both 6': 'hasOwn',
    'waits 3': 'removing',
    'stop 0': 'question',
    'key 4': 'question',
    'unused 4': 'question',
    'full 2': 'question',
  });
});

test('"Try again" on a full disk is pressed once', async () => {
  const check = await read('./takeover-check.mjs');
  const full = check.slice(
    check.indexOf('async function full()'),
    check.indexOf('async function afterClick()')
  );
  const [place, ...more] = full
    .split('\n')
    .filter((line) => line.includes("'stop 0'"));
  assert.deepEqual(more, []);
  assert.match(place, /started\.press\('\^Try again\$'\)/u);
  assert.doesNotMatch(place, /asksToCopy/u);
});

test('every window the app can answer with is known', async () => {
  const known = ANSWERS.map((one) => new RegExp(one, 'u'));
  const source = '../../apps/desktop/app/src/main/';
  const texts = [`${source}takeover/text.ts`, `${source}lumen/text.ts`];
  let count = 0;
  for (const path of texts) {
    const all = await read(path);
    const start = all.search(/^const en\b/mu);
    const english = all.slice(start, all.search(/^const vi\b/mu));
    for (const [, title] of english.matchAll(/title: ['`]([^\n]*)['`],$/gmu)) {
      count += 1;
      assert.ok(
        known.some((one) => one.test(title)),
        title
      );
    }
  }
  assert.ok(count > 25, `${count}`);
});
