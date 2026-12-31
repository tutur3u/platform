import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { record } from './record.mjs';

const kept = (history, name) =>
  JSON.parse(readFileSync(join(history, name, 'build.json'), 'utf8'));

test('a build is recorded with what its own commit was the first to tell', async (t) => {
  const history = mkdtempSync(join(tmpdir(), 'canary-history-'));
  t.after(() => rmSync(history, { recursive: true, force: true }));
  const source = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).trim();
  const first = { version: '1', number: 1, at: '2026-12-25T01:00:00Z' };
  mkdirSync(join(history, '1'));
  writeFileSync(
    join(history, '1/build.json'),
    JSON.stringify({ ...first, changes: [] })
  );
  const next = { number: 2, source, at: '2026-12-26T01:00:00Z', history };
  await record(next);
  const second = kept(history, '2');
  assert.equal(second.number, 2);
  assert.ok(second.changes.length > 1);
  // The same source once more has nothing left to tell.
  await record({ ...next, number: 3, at: '2026-12-27T01:00:00Z' });
  assert.deepEqual(
    kept(history, '3').changes.map(({ id }) => id),
    ['small-20261227010000']
  );
  await assert.rejects(record({ ...next, number: 4, source: 'main' }));
  assert.ok(!existsSync(join(history, '4')));
});

test('a build is recorded with the version that people read', async (t) => {
  const history = mkdtempSync(join(tmpdir(), 'canary-history-'));
  t.after(() => rmSync(history, { recursive: true, force: true }));
  mkdirSync(join(history, '1'));
  writeFileSync(
    join(history, '1/build.json'),
    JSON.stringify({
      ...{ version: '1', number: 1, at: '2026-12-25T01:00:00Z', changes: [] },
    })
  );
  const source = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).trim();
  const next = { number: 2, source, at: '2026-12-26T01:00:00Z', history };
  const shown = '1.1.1.261226.0000';
  await assert.rejects(
    record({ ...next, shown: '1.1.1' }),
    /Not the version of a build/
  );
  assert.ok(!existsSync(join(history, '2')));
  await record({ ...next, shown });
  assert.equal(kept(history, '2').shown, shown);
  const later = { ...next, number: 3, at: '2026-12-27T01:00:00Z' };
  await assert.rejects(record({ ...later, shown }), /has this version/);
  assert.ok(!existsSync(join(history, '3')));
});

test('the history tells every change once, dated and in both languages', () => {
  const history = join(import.meta.dirname, 'history');
  const builds = readdirSync(history)
    .map((name) => kept(history, name))
    .sort((one, other) => (one.at < other.at ? -1 : 1));
  const numbers = builds.map(({ number }) => number ?? 0);
  assert.deepEqual(
    numbers,
    numbers.toSorted((one, other) => one - other)
  );
  const changes = builds.flatMap((build) => build.changes);
  const ids = changes.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id, text } of changes) assert.ok(text.en && text.vi, id);
});
