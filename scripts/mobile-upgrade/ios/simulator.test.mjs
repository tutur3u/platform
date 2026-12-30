import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { compareRecordings } from '../compare.mjs';
import {
  findChanged,
  findMissing,
  makeSignedIn,
  TITLES,
} from './signed-in.mjs';
import { hashFolder, readKeychain } from './simulator.mjs';

const WRITE_PLIST = `
import json, plistlib, sys
with open(sys.argv[1], 'wb') as file:
    plistlib.dump(json.loads(sys.argv[2]), file)
`;

function inFolder(t) {
  const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-ios-'));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

test('settings are compared one by one', (t) => {
  const folder = inFolder(t);
  const write = (values) =>
    execFileSync('python3', [
      '-I',
      '-c',
      WRITE_PLIST,
      path.join(folder, 'app.plist'),
      JSON.stringify(values),
    ]);
  const read = () => ({
    files: hashFolder(folder, 'data', (name) => name === 'data/app.plist'),
    keys: {},
  });
  mkdirSync(path.join(folder, 'inner'));
  writeFileSync(path.join(folder, 'inner', 'file'), 'kept');
  write({ 'flutter.theme': 'dark', 'flutter.count': 1 });
  const before = read();
  assert.deepEqual(Object.keys(before.files).sort(), [
    'data/app.plist#flutter.count',
    'data/app.plist#flutter.theme',
    'data/inner/file',
  ]);
  write({ 'flutter.theme': 'dark', 'flutter.count': 1, added: true });
  assert.deepEqual(compareRecordings(before, read()).problems, []);
  write({ 'flutter.theme': 'light' });
  assert.equal(compareRecordings(before, read()).problems.length, 2);
});

test('only the keychain items of the app are read, and a rewrite shows', async (t) => {
  const file = path.join(inFolder(t), 'keychain.db');
  const database = new DatabaseSync(file);
  for (const table of ['genp', 'inet', 'keys', 'cert']) {
    database.exec(
      `CREATE TABLE ${table} (rowid INTEGER PRIMARY KEY, agrp TEXT, data BLOB, number INTEGER)`
    );
  }
  const add = database.prepare(
    'INSERT INTO genp (agrp, data, number) VALUES (?, ?, ?)'
  );
  add.run('TEAM.com.example.app', Buffer.from('one'), 2n ** 60n);
  add.run('com.apple.other', Buffer.from('two'), 0);
  add.run('TEAM.com.example.app.dev', Buffer.from('three'), 0);
  const before = await readKeychain(file, 'com.example.app');
  assert.deepEqual(Object.keys(before), ['TEAM.com.example.app genp 1']);
  database.exec('UPDATE genp SET number = number + 1 WHERE rowid = 1');
  assert.notDeepEqual(await readKeychain(file, 'com.example.app'), before);
  database.close();
});

test('attempts to send may change, the unsent changes and session may not', () => {
  const person = makeSignedIn();
  const { user } = JSON.parse(person.session);
  const change = (id, payload) => ({
    id,
    payload,
    userId: user.id,
    workspaceId: person.workspace,
    attemptCount: 0,
    status: 'queued',
  });
  const first = {
    user: user.id,
    session: person.session,
    pending: [
      change('a', { title: TITLES.note }),
      change('b', { name: TITLES.task }),
    ],
    cachedNotes: [TITLES.note],
  };
  assert.deepEqual(findMissing(person, first), []);

  const later = structuredClone(first);
  later.pending.reverse();
  later.pending[0].attemptCount = 3;
  assert.deepEqual(findChanged(person, first, later), []);

  later.pending[0].payload.name = 'other';
  later.session = null;
  assert.deepEqual(findChanged(person, first, later), [
    'the session',
    'the unsent changes',
  ]);
  later.pending.pop();
  later.user = null;
  assert.equal(findMissing(person, later).length, 5);
});

test('the workflow starts only by hand and keeps no app', () => {
  const workflow = readFileSync(
    new URL(
      '../../../.github/workflows/mobile-upgrade-test-ios.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const triggers = /^on:\n((?: .*\n|\n)+)/mu.exec(workflow)[1];
  assert.deepEqual(triggers.match(/^ {2}\w+(?=:)/gmu), ['  workflow_dispatch']);
  assert.doesNotMatch(workflow, /secrets\./u);
  const uploads = workflow.split('actions/upload-artifact@').slice(1);
  assert.equal(uploads.length, 1);
  assert.match(uploads[0], /path: \$\{\{ runner\.temp \}\}\/evidence\n/u);
});
