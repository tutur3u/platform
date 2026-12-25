import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { diskLine, spaceFor, watchCopy } from './watch-copy.mjs';

/** A copy on a clock of its own: `end` is when the long look answers. */
async function aCopy({ end = 12, isSaid = true, half = 0.4, ...more }) {
  let time = 0;
  const [lines, waiting] = [[], []];
  // Time goes on only while everybody waits.
  const until = (at) => new Promise((go) => waiting.push({ at, go }));
  const result = watchCopy({
    isDone: () => until(end).then(() => isSaid),
    windows: async () => [false, 0],
    hasHalf: () => time >= half && time < half + 3,
    hasPlace: () => time >= half + 3,
    isCopying: () => time >= half && time < half + 3,
    state: () => (time >= 10 ? 'opened' : time >= 5 ? 'placed' : 'none'),
    isEngine: () => time >= 5,
    isAsking: () => false,
    isUnchanged: () => true,
    freeBytes: () => 3_040_000_000,
    say: (line) => lines.push(line),
    sleep: (ms) => until(time + ms / 1000),
    now: () => time * 1000,
    ...more,
  });
  let isOver = false;
  const over = result.finally(() => {
    isOver = true;
  });
  while (!isOver) {
    await new Promise(setImmediate);
    waiting.sort((a, b) => a.at - b.at);
    const [first] = waiting.splice(0, 1);
    if (first) time = Math.max(time, first.at);
    first?.go();
  }
  return { isSaid: await over, lines, time };
}

test('it says every five seconds and at the end what is there', async () => {
  const { isSaid, lines, time } = await aCopy({});
  assert.equal(isSaid, true);
  assert.ok(time < 12.2, `${time}`);
  const words = (state) =>
    `question no, window none, half no, place yes, note ${state}, copying no, engine yes, asking no, free 3.0 GB`;
  assert.match(lines[0], /^WATCH the copy began after 0\.[45] s$/u);
  assert.deepEqual(lines.slice(1), [
    `WATCH 5 s: ${words('placed')}`,
    `WATCH 10 s: ${words('opened')}`,
    `WATCH 12 s: ${words('opened')}`,
    'WATCH the data of Lumen is unchanged: yes',
  ]);
});

test('only the long look says whether the copy is done', async () => {
  const never = await aCopy({ end: 300, isSaid: false, half: Infinity });
  assert.equal(never.isSaid, false);
  assert.ok(never.time < 300.2, `${never.time}`);
  assert.ok(never.lines.length >= 60 && never.lines.length <= 63);
  assert.equal(never.lines.at(-2), 'WATCH no copy was seen to begin');
  const seen = await aCopy({ isSaid: false, windows: async () => [true, 20] });
  assert.equal(seen.isSaid, false);
  assert.match(seen.lines[1], /question yes, window 20/u);
});

test('a look that fails is unknown, and ends nothing', async () => {
  const fails = () => {
    throw new Error('/a/path');
  };
  const { isSaid, lines } = await aCopy({
    windows: async () => fails(),
    hasHalf: fails,
    hasPlace: fails,
    state: fails,
    isEngine: fails,
    isCopying: fails,
    isAsking: fails,
    freeBytes: fails,
    isUnchanged: fails,
  });
  assert.equal(isSaid, true);
  assert.equal(
    lines[0],
    `WATCH 5 s: ${['question', 'window', 'half', 'place', 'note', 'copying', 'engine', 'asking', 'free'].map((one) => `${one} look failed`).join(', ')}`
  );
});

test('an unknown note and a half look are no "none"', async () => {
  const { lines } = await aCopy({
    windows: async () => [null, 0],
    state: () => '/a/path',
  });
  assert.match(lines[1], /question look failed, window none, /u);
  assert.match(lines[1], /, note look failed, /u);
});

test('the disk is told in numbers and fixed words', () => {
  const fails = () => {
    throw new Error('/a/path');
  };
  const [type, isSame, freeBytes] = [() => 26, () => true, () => 3_040_000_000];
  assert.equal(
    diskLine({ type, isSame, freeBytes }),
    'DISK type 26, same disk yes, free 3.0 GB'
  );
  assert.equal(
    diskLine({ type: fails, isSame: fails, freeBytes: fails }),
    'DISK type look failed, same disk look failed, free look failed'
  );
});

test('there is room by the stricter rule of the app', async () => {
  const sizes = { 'lumen.db': 5, 'lumen.db-wal': 2, 'made-up.zip': 100 };
  const files = Object.entries(sizes).map(([name, size]) => ({ name, size }));
  assert.equal(spaceFor(files), 500_000_121);
  assert.equal(spaceFor([]), 500_000_000);
  const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
  const check = await read('./takeover-check.mjs');
  const use = await read('./takeover-use.mjs');
  assert.match(
    check,
    /check\('room 0', Boolean\(await until\(30, hasRoom\)\)\)/u
  );
  assert.match(use, /hasRoom = \(\) =>\s+freeBytes\(\) >=\s+spaceFor\(/u);
  // Too little stays below the 0.5 GB that the app wants in any case.
  assert.match(use, /n < 200 && freeBytes\(\) > 400_000_000;/u);
  assert.match(use, /return freeBytes\(\) < 500_000_000;/u);
  // The other parts keep the file of 4.3 GB. The disk has room for this one, a
  // copy of it and 0.5 GB, and 200 pieces can fill it.
  assert.match(check, /async function makesData\(pieces = 64\) \{/u);
  assert.deepEqual(check.match(/await makesData\(.*\)/gu), [
    'await makesData()',
    'await makesData(16)',
  ]);
  assert.match(check, /async function full\(\)[^]+ makesData\(16\)/u);
  assert.match(check, /\n {2}aLargeFile\(pieces\);\n/u);
  assert.match(use, /number < pieces; number \+= 1/u);
  const size = Number(/'-size', '(\d+)g'/u.exec(use)?.[1]) * 2 ** 30;
  const large = 16 * (64 << 20);
  assert.ok(size > 2 * large + 1_500_000_000);
  assert.ok(size - large < 200 * (64 << 20));
  // At the 25 MB a second seen there, writing once and reading twice fits well.
  assert.ok((3 * large) / 25_000_000 < 150);
});

test('every copy is watched to its end, with the same limit', async () => {
  const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
  const check = await read('./takeover-check.mjs');
  const use = await read('./takeover-use.mjs');
  assert.deepEqual(check.match(/await finishes\([^\n]+/gu), [
    "await finishes('copy', started, before);",
    "await finishes('room', started, before);",
    "await finishes('copy', started);",
  ]);
  assert.match(use, /const isSaid = await started\.copyEnds\(earlier\);/u);
  // The disk is told once, and nothing comes between that and "Try again".
  assert.match(
    check,
    /\n {2}sayDisk\(\);\n {2}check\('stop 0', started\.press\(/u
  );
  assert.equal(check.match(/sayDisk\(\)/gu).length, 1);
  assert.match(use, /Boolean\(await this\.#looks\(SAYS\.done, 300\)\)/u);
  const from = use.indexOf('  copyEnds(earlier) {');
  const watch = use.slice(from, use.indexOf('\n  }\n', from));
  assert.doesNotMatch(watch, /press\(|menu\(/u);
});
