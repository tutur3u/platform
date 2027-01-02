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
import { copiedApp } from './app-copy.mjs';
import { appTest } from './app-fixture.mjs';
import { LISTS, OLDER, RELEASE } from './contract.mjs';
import { answerFrom, fileFor } from './feed.mjs';
import { copyRunning } from './proof.mjs';
import { EARLIER, NEWER, shownBy } from './shown.mjs';

const HOST = 'tuturuuu.com';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('it looks for the words that the signed app has', () => {
  const place = read('./place.mjs');
  const app = read('../../apps/desktop/app/src/main/updates/place.ts');
  for (const [mine, own] of [
    ["'^Put There and Restart$'", "yes: 'Put There and Restart',"],
    [
      '`^${PRODUCT} couldn’t be put in Applications$`',
      'failedTitle: (name: string) => `${name} couldn’t be put in Applications`,',
    ],
  ]) {
    assert.ok(place.includes(mine), mine);
    assert.ok(app.includes(own), own);
  }
  assert.match(
    place,
    /CHAT_FAILED =\s+'chats couldn’t be read\|AI isn’t ready yet\. Please try again\.'/u
  );
});

appTest('it knows both ways in which the app says that AI failed', () => {
  const own = (path) =>
    readFileSync(join(copiedApp(), 'apps/desktop/app', path), 'utf8');
  const chat = own('pages/src/ui/app/texts/chat.ts');
  const notReady = 'AI isn’t ready yet. Please try again.';
  assert.ok(
    chat.includes("'chat.app.loadFailed': 'Your chats couldn’t be read")
  );
  assert.ok(chat.includes(`'chat.app.why.offline': '${notReady}'`));
  assert.ok(
    own('pages/src/ui/app/settings/engine-page.tsx').includes(`'${notReady}'`)
  );
  // "What's new" may be on the screen beside a chat that works.
  const news = own('src/shared/news/changes.ts');
  assert.ok(!news.includes(notReady));
  assert.ok(!news.includes('chats couldn’t be read'));
});

test('it opens the chat where each of its two versions has it', () => {
  // `shownBy` needs to know that a version is native, not only its number.
  const [, given] = read('./place.mjs').match(/shownBy\((.+?)\)\)/u);
  assert.equal(given, '{ version, isNative: true }');
  const shown = (version) => shownBy({ version, isNative: true });
  assert.equal(shown(RELEASE.version), NEWER);
  assert.equal(shown(Object.keys(OLDER).at(-1)), EARLIER);
});

test('the workflow has one secret and nothing that it could write', () => {
  const workflow = read('../../.github/workflows/desktop-stable-place.yaml');
  assert.deepEqual(
    [...workflow.matchAll(/secrets\.(\w+)/gu)].map(([, name]) => name),
    ['STABLE_CHECK_AGE_KEY', 'STABLE_CHECK_AGE_KEY']
  );
  assert.doesNotMatch(workflow, /: write|actions\/cache/u);
  // What somebody typed in is only ever a value, never a part of a command.
  for (const line of workflow
    .split('\n')
    .filter((one) => /inputs\./u.test(one)))
    assert.match(
      line,
      /^(?:run-name: .+| +(?:artifact-ids|SIGNING_RUN|RELEASE_SOURCE_SHA|(?:RELEASE|SUCCESSOR)_(?:TAR|SEALED)_SHA256): \$\{\{ inputs\.\w+ \}\})$/u
    );
  // Values that the signed run did not say start no Mac.
  assert.match(
    workflow,
    /  values:[^]+fill\.mjs place "\$SIGNING_RUN"[^]+\| diff - [^]+\n  starts:\n    needs: values\n/u
  );
  // Nothing that could reach the storage of the downloads.
  assert.doesNotMatch(workflow, /r2 object|cloudflare/iu);
});

test('Nightly is there only if its files lie beside the release', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-nightly-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const next = { version: '1.1.2', list: LISTS.release };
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
