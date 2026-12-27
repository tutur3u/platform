import { stableInput } from './stable-input.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  isForUpdates,
  isOurs,
  othersOfOurs,
  strangers,
  websiteFiles,
} from './names.mjs';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
/** As the check of the signed 1.0.0 recorded it, before there was a list. */
const RECORDED = ['tuturuuu.com.', 'a.nel.cloudflare.com.'];

test('before a sign-in only the look for an update is allowed', () => {
  assert.deepEqual(strangers(RECORDED, false), []);
  assert.deepEqual(strangers(['tuturuuu.com.'], true), []);
  for (const name of [
    'app.tuturuuu.com.',
    'meet.tuturuuu.com.',
    'www.tuturuuu.com.',
    'github.com.',
    'cloudflare.com.',
    'tuturuuu.com.example.',
    'nottuturuuu.com.',
  ])
    for (const isListThere of [false, true])
      assert.deepEqual(strangers(['tuturuuu.com.', name], isListThere), [name]);
});

test('nothing is reported once there is a list', () => {
  assert.deepEqual(strangers(RECORDED, true), ['a.nel.cloudflare.com.']);
});

test('of all names on a Mac, only ours count', () => {
  const names = ['time.apple.com', 'tuturuuu.com', 'nottuturuuu.com'];
  assert.deepEqual(othersOfOurs(names), []);
  assert.deepEqual(othersOfOurs([...names, 'meet.tuturuuu.com']), [
    'meet.tuturuuu.com',
  ]);
  assert.deepEqual(othersOfOurs(RECORDED), ['a.nel.cloudflare.com.']);
  assert.ok(isOurs('meet.tuturuuu.com.') && !isOurs('nottuturuuu.com'));
  assert.ok(isForUpdates('tuturuuu.com.') && !isForUpdates('github.com.'));
});

test('a website that was opened leaves files', async (t) => {
  const support = await mkdtemp(join(tmpdir(), 'names-'));
  t.after(() => rm(support, { recursive: true }));
  assert.equal(websiteFiles(support), 0);
  // The look for an update writes beside the folder of the website.
  await writeFile(join(support, 'Cookies'), 'tuturuuu.com');
  const website = join(support, 'Partitions/tuturuuu-desktop/Cache');
  await mkdir(website, { recursive: true });
  await writeFile(join(website, 'index'), 'nothing');
  assert.equal(websiteFiles(support), 0);
  await writeFile(join(website, 'one'), '\0https://tuturuuu.com/login\0');
  assert.equal(websiteFiles(support), 1);
});

test('a name alone never shows that the website was asked', async () => {
  const [names, planner, offline, config] = await Promise.all([
    read('names.mjs'),
    read('planner-check.mjs'),
    read('offline-check.mjs'),
    readFile(stableInput('src/main/config.ts'), 'utf8'),
  ]);
  // What the website sends stays in the folder of its own session.
  const [, session] = config.match(/SESSION_PARTITION = 'persist:([\w-]+)'/u);
  assert.ok(names.includes(`'Partitions/${session}'`));
  assert.match(planner, /check\('website 1', websiteFiles\(support\) === 0\)/u);
  assert.match(planner, /check\('website 2', websiteFiles\(support\) > 0\)/u);
  // Without answers nothing stays, so the name has to come after the press.
  assert.match(
    offline,
    /const pressed = refused\.length;\n {2}check\(`\$\{state\} sign-in continue`/u
  );
  assert.match(offline, /names\(pressed\)\.some\(isForUpdates\)/u);
  assert.match(offline, /sleep\(opened \+ UPDATE_MS - Date\.now\(\)\)/u);
});
