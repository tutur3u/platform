import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fitsNote, noteIn, stateOf, titleWords } from './chat-state.mjs';

const said = { version: '0.7.0', format: 23 };
const app = (engine) =>
  `\u0000export const SOURCE = ${JSON.stringify({ commit: 'c', engine, format: 23 })};\u0000`;

test('an engine fits only the version that the app was built for', () => {
  assert.ok(fitsNote(noteIn(app('0.7.0')), said));
  // The commit of the engine is no version, and the app refuses it.
  assert.ok(!fitsNote(noteIn(app('a'.repeat(40))), said));
  assert.ok(!fitsNote(noteIn(app(null)), said));
  assert.ok(!fitsNote(noteIn(app('0.7.0')), { ...said, format: 24 }));
  assert.ok(!fitsNote(noteIn(app('0.7.0')), {}));
  assert.throws(() => noteIn('nothing'));
  assert.throws(() => noteIn(app('0.7.0') + app('0.7.0')));
});

test('a chat that could not start is never ready', () => {
  assert.equal(stateOf(true, false), 'ready');
  assert.equal(stateOf(false, true), 'failed');
  assert.equal(stateOf(true, true), 'failed');
  assert.equal(stateOf(false, false), null);
});

test('a title is taken letter by letter', () => {
  const words = new RegExp(titleWords('How much (rice)?'), 'u');
  assert.match('How much (rice)? 1 min ago', words);
  assert.doesNotMatch('How much rice', words);
});

test('the chat of a signed Nightly is checked by hand, on main alone', async () => {
  const check = await readFile(
    new URL(
      '../../.github/workflows/desktop-nightly-chat.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(check, /github\.ref_protected/u);
  assert.match(check, /persist-credentials: false/u);
  // Only the step that opens the app has the key.
  assert.deepEqual(check.match(/secrets\.\w+/gu), [
    'secrets.STABLE_CHECK_AGE_KEY',
  ]);
  for (const [command] of check.matchAll(/^ +run: .+\n(?: {10}.*\n)*/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // An app that is not public yet, and its pictures, leave no Mac unlocked.
  assert.deepEqual(check.match(/^ +path: .+$/gmu), [
    '          path: ${{ runner.temp }}/incoming',
    '          path: ${{ runner.temp }}/pictures.age',
  ]);
});
