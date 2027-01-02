import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import { en as chatWords } from '../../apps/desktop/app/pages/src/ui/app/texts/chat.ts';
import { stringsFor } from '../../apps/desktop/app/src/main/strings.ts';
import {
  APPS,
  CHAT,
  chatIn,
  FAILED,
  fitsNote,
  hasContract,
  isInstallingIn,
  noteIn,
  OLDER_CHAT,
  stateOf,
  titleWords,
} from './chat-state.mjs';

/** What an engine without pages answers. It names no version. */
const said = {
  ...{ desktopService: 1, background: false, format: 23 },
  ...{ contract: nativeContract, features: ['keys', 'offline-switch'] },
};
const app = (engine) =>
  `\u0000export const SOURCE = ${JSON.stringify({ commit: 'c', engine, format: 23 })};\u0000`;

test('an engine fits the app that was built for it', () => {
  const note = noteIn(app('0.7.0'));
  assert.ok(fitsNote(note, said));
  assert.ok(fitsNote(note, { ...said, version: '0.7.0' }));
  // The commit of the engine is no version.
  for (const other of ['a'.repeat(40), null, '0.7'])
    assert.ok(!fitsNote(noteIn(app(other)), said));
  assert.throws(() => noteIn('nothing'));
  assert.throws(() => noteIn(app('0.7.0') + app('0.7.0')));
});

test('an engine that says something else is refused, also without a version', () => {
  const { contract: _none, ...silent } = said;
  for (const wrong of [
    {},
    silent,
    { ...said, version: '0.7.1' },
    { ...said, version: null },
    { ...said, format: 24 },
    { ...said, desktopService: undefined },
    { ...said, background: true },
    { ...said, features: [...said.features, 'more'] },
    { ...said, contract: { ...nativeContract, writeFormat: 24 } },
    { ...said, contract: { ...nativeContract, features: ['chat'] } },
    { ...said, contract: { ...nativeContract, protections: [] } },
  ])
    assert.ok(!fitsNote(noteIn(app('0.7.0')), wrong));
});

test('only a Stable from before the contract goes without it', () => {
  const note = noteIn(app('0.7.0'));
  const old = { version: '0.7.0', format: 23 };
  assert.ok(!fitsNote(note, old));
  assert.ok(fitsNote(note, old, false));
  for (const wrong of [
    { format: 23 },
    { ...old, version: '0.7.1' },
    { ...old, format: 24 },
  ])
    assert.ok(!fitsNote(note, wrong, false));
  assert.ok(!hasContract('stable', app('0.7.0')));
  assert.ok(hasContract('stable', 'nativeContract'));
  assert.ok(hasContract('nightly', app('0.7.0')));
});

test('a chat that could not start is never ready', () => {
  assert.equal(stateOf(true, false), 'ready');
  assert.equal(stateOf(false, true), 'failed');
  assert.equal(stateOf(true, true), 'failed');
  assert.equal(stateOf(false, false), null);
});

test('the check knows every way in which the chat says that it failed', () => {
  const words = new RegExp(FAILED, 'u');
  const notReady = 'AI isn’t ready yet. Please try again.';
  assert.match(notReady, words);
  const why = chatWords['chat.app.why.offline'];
  assert.match(chatWords['chat.app.loadFailed'].replace('{why}', why), words);
  // An app with other words for an engine that did not start has to come here.
  assert.ok([notReady, 'Chat couldn’t start. Please try again.'].includes(why));
  // The news of the app may lie over the page.
  assert.doesNotMatch('If AI isn’t ready yet, the app tries again', words);
  assert.doesNotMatch(chatWords['chat.app.none'], words);
});

test('the check presses the name that the menu of the installed app has', async () => {
  const menu = (...names) =>
    ['lumen: false,', ...names.map((name) => `lumen: '${name}',`)]
      .map((line) => `    ${line}\n`)
      .join('');
  assert.equal(chatIn(menu(CHAT, CHAT)), CHAT);
  assert.equal(chatIn(menu(OLDER_CHAT, OLDER_CHAT)), OLDER_CHAT);
  assert.equal(chatIn(menu('mac', CHAT, CHAT)), CHAT);
  for (const wrong of [
    [],
    [CHAT],
    [CHAT, OLDER_CHAT],
    [CHAT, CHAT, CHAT],
    ['Other', 'Other'],
  ])
    assert.equal(chatIn(menu(...wrong)), null, wrong.join());
  const source = new URL(
    '../../apps/desktop/app/src/main/strings.ts',
    import.meta.url
  );
  assert.equal(chatIn(await readFile(source, 'utf8')), stringsFor('en').lumen);
  // The older version and the new one may have different names, so none is fixed.
  const check = await readFile(
    new URL('./chat-check.mjs', import.meta.url),
    'utf8'
  );
  assert.match(check, /const item = chatIn\(archive\(\)\);/u);
  assert.match(check, /'menu', 'Go', item\)/u);
  assert.doesNotMatch(check, /OLDER_CHAT|const FAILED/u);
});

test('an update is being installed only while its own installer runs', () => {
  const { id } = APPS.nightly;
  const list = (...lines) => ['PID\tStatus\tLabel', ...lines, ''].join('\n');
  const runs = `12\t0\t${id}.ShipIt`;
  assert.ok(isInstallingIn(list(runs), id));
  assert.ok(isInstallingIn(list(`-\t0\t${APPS.stable.id}.ShipIt`, runs), id));
  for (const line of [
    `-\t0\t${id}.ShipIt`,
    `12\t0\t${id}`,
    `12\t0\t${APPS.stable.id}.ShipIt`,
    `12\t0\tother.${id}.ShipIt`,
  ])
    assert.ok(!isInstallingIn(list(line), id), line);
  assert.ok(!isInstallingIn('', id));
  // Stable doesn't take the installer of Nightly for its own.
  assert.ok(!isInstallingIn(list(runs), APPS.stable.id));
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
  assert.deepEqual(on.match(/^ {2}\w+/gmu), [
    '  workflow_dispatch',
    '  workflow_call',
  ]);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(check, /github\.ref_protected/u);
  assert.match(check, /persist-credentials: false/u);
  // Only the step that opens the app has the key. Of Stable's, the job learns only
  // whether it is missing.
  assert.deepEqual(check.match(/secrets\.\w+(?: == '')?/gu), [
    "secrets.DESKTOP_DOWNLOADS_WRITER == ''",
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
