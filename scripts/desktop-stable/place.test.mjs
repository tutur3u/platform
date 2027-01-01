// What `place.mjs` relies on: the words of the signed app, the website on this
// Mac and how macOS names its read-only copy.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LISTS } from './contract.mjs';
import { answerFrom, fileFor } from './feed.mjs';
import { copyRunning } from './proof.mjs';

const HOST = 'tuturuuu.com';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('it looks for the words that the signed app has', () => {
  const place = read('./place.mjs');
  const patch = read('./app-fixes.patch');
  for (const [mine, own] of [
    ["'^Put There and Restart$'", "+    yes: 'Put There and Restart',"],
    [
      '`^${PRODUCT} couldn’t be put in Applications$`',
      '+    failedTitle: (name: string) => `${name} couldn’t be put in Applications`,',
    ],
  ]) {
    assert.ok(place.includes(mine), mine);
    assert.ok(patch.includes(own), own);
  }
});

test('the workflow has one secret, no input and nothing that it could write', () => {
  const workflow = read('../../.github/workflows/desktop-stable-place.yaml');
  assert.deepEqual(
    [...workflow.matchAll(/secrets\.(\w+)/gu)].map(([, name]) => name),
    ['STABLE_CHECK_AGE_KEY', 'STABLE_CHECK_AGE_KEY']
  );
  assert.doesNotMatch(workflow, /: write|inputs\.|actions\/cache/u);
  // Nothing that could reach the storage of the downloads.
  assert.doesNotMatch(workflow, /r2 object|cloudflare/iu);
});

test('Nightly is there only if its files lie beside the release', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-nightly-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const next = { version: '1.1.1', list: LISTS.release };
  const base = '/desktop/nightly/';
  const name = 'Tuturuuu-Nightly-macos-arm64.zip';
  assert.equal(
    fileFor(next, 'GET', HOST, `${base}latest.json`),
    'nightly/latest.json'
  );
  for (const refused of [
    `${base}latest/releases.json`,
    `${base}1.1.26123102/${name}`,
    `${base}constructor`,
  ])
    assert.equal(fileFor(next, 'GET', HOST, refused), null);
  const server = createServer(answerFrom(next, folder, () => {}));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const status = () =>
    new Promise((resolve, reject) => {
      const path = `${base}latest.json`;
      request({ port, host: '127.0.0.1', path, headers: { host: HOST } }, (a) =>
        a.resume().on('end', () => resolve(a.statusCode))
      )
        .on('error', reject)
        .end();
    });
  assert.equal(await status(), 404);
  mkdirSync(join(folder, 'nightly'));
  writeFileSync(join(folder, 'nightly/latest.json'), '{}');
  assert.equal(await status(), 200);
});

test('only the app itself in a read-only copy of macOS counts', () => {
  const copy =
    '/private/var/folders/x/T/AppTranslocation/1A-2B/d/Tuturuuu.app/Contents/';
  const program = `${copy}MacOS/Tuturuuu`;
  const helper = `${copy}Frameworks/Tuturuuu Helper.app/Contents/MacOS/Tuturuuu Helper --type=gpu`;
  const placed = '/Applications/Tuturuuu.app/Contents/MacOS/Tuturuuu';
  assert.equal(copyRunning(`  7 ${placed}\n  8 ${helper}\n`, 'Tuturuuu'), null);
  assert.deepEqual(
    copyRunning(`  7 ${placed}\n  8 ${helper}\n 19 ${program}\n`, 'Tuturuuu'),
    { pid: 19, program }
  );
});
