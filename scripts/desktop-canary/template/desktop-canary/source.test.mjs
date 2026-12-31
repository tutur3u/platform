import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { writeSource } from './source.mjs';

const root = join(import.meta.dirname, '../..');
const SHARED = 'apps/desktop/app/src/shared';
const commit = 'a'.repeat(40);

function aCopy(t) {
  const folder = mkdtempSync(join(tmpdir(), 'source-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, SHARED, 'build.ts'), join(folder, SHARED, 'build.ts'), {
    recursive: true,
  });
  return folder;
}
const read = async (folder) =>
  (await import(pathToFileURL(join(folder, SHARED, 'build.ts')).href)).SOURCE;

test('the copy knows its commit and its engine', async (t) => {
  const folder = aCopy(t);
  assert.deepEqual(await read(aCopy(t)), {
    commit: null,
    engine: null,
    format: null,
  });
  writeSource(folder, { commit, engine: 'b'.repeat(40), format: 23 });
  assert.deepEqual(await read(folder), {
    commit,
    engine: 'b'.repeat(40),
    format: 23,
  });
  // It is written once, into a source as it stands.
  assert.throws(() =>
    writeSource(folder, { commit, engine: 'b'.repeat(40), format: 23 })
  );
});

test('without a commit the page says nothing of one', async (t) => {
  const folder = aCopy(t);
  writeSource(folder, {
    commit: undefined,
    engine: 'b'.repeat(40),
    format: 23,
  });
  assert.deepEqual(await read(folder), {
    commit: null,
    engine: 'b'.repeat(40),
    format: 23,
  });
});

test('an app on a released engine names its version', async (t) => {
  const folder = aCopy(t);
  writeSource(folder, { commit, engine: '0.7.0', format: 23 });
  assert.equal((await read(folder)).engine, '0.7.0');
});

test('nothing else gets into the source', (t) => {
  const folder = aCopy(t);
  for (const given of [
    { commit: commit.slice(1), engine: 'b'.repeat(40), format: 23 },
    { commit: `${commit}'`, engine: 'b'.repeat(40), format: 23 },
    { commit, engine: 'b'.repeat(39), format: 23 },
    { commit, engine: '0.7', format: 23 },
    { commit, engine: "0.7.0'", format: 23 },
    { commit, engine: undefined, format: 23 },
    ...[undefined, null, 0, 2.5, '23', NaN].map((format) => ({
      ...{ commit, engine: 'b'.repeat(40), format },
    })),
  ])
    assert.throws(() => writeSource(folder, given), JSON.stringify(given));
});
