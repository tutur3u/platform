import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import './fake-electron.ts';

const { SETTINGS } = await import('../src/main/pages/apart.ts');

/**
 * Where each choice of Settings is kept, so that it is there after a restart, an
 * update and another sign-in. A new name has to be added here with its place.
 * None may live in memory alone.
 */
const FILES: Readonly<Record<string, readonly string[]>> = {
  'settings-kept.json': ['settings.expandActivity', 'settings.keep'],
  'sidebar.json': ['settings.fold'],
  'offline.json': ['settings.offline'],
  'look.json': [
    ...['look.mode', 'look.theme', 'look.textSize', 'look.icon', 'look.badge'],
    ...['look.cursor', 'look.calm', 'look.language', 'look.appRows'],
    ...['look.save', 'look.remove', 'look.import'],
  ],
  'app-preferences.json': ['choices.setHere'],
  'app-lock.json': ['changeAppLock'],
  'chat-model.json': ['models.choose'],
  'model-downloads.json': ['localModels.download', 'localModels.forget'],
  'labs.json': ['labs.set'],
  'team.json': ['labs.setTeam'],
  'updates.json': ['settings.updateAuto', 'settings.updateWhen'],
  'val.json': ['val.accept', 'val.withdraw'],
};
/** Lumen's own data on this Mac. Keys are in the macOS Keychain. */
const LUMEN = [
  ...['memoryPreferences.learning', 'memoryPreferences.use', 'skills.set'],
  ...['models.turnOn', 'keys.add', 'keys.use', 'keys.rename', 'keys.remove'],
  'keys.replace',
  ...['projects.create', 'projects.rename', 'projects.open'],
  ...['projects.delete', 'projects.restore', 'lumenData.addFiles'],
  ...['localModels.assign', 'localModels.background'],
  // The model that writes down speech, in Lumen's folder.
  ...['dictation.download', 'dictation.remove'],
];
/** What the service on this Mac keeps itself, such as Ollama. */
const SERVICE = ['localModels.pause', 'localModels.delete'];
/** With the names of the Val keys in a list beside them. */
const KEYCHAIN = ['val.enroll', 'val.remove', 'val.use', 'val.rename'];
const ACCOUNT = ['choices.set', 'notices.set'];
/** These read, open or do something once. Nothing of them has to stay. */
const NOTHING_TO_KEEP = [
  ...['look.state', 'look.icons', 'look.edit', 'look.export'],
  ...['lumenSettings.projects', 'lumenSettings.datasets', 'lumenSettings.data'],
  ...['lumenSettings.history', 'lumenSettings.profile', 'skills.list'],
  ...['lumenData.export', 'lumenData.exportAll', 'lumenData.backup'],
  ...['settings.chatDisplay', 'settings.profile', 'settings.publicProfile'],
  ...['settings.factors', 'settings.sessions', 'settings.plan'],
  ...['settings.credits', 'settings.startEngine', 'settings.facts'],
  ...['settings.close', 'settings.go', 'settings.check'],
  ...['settings.install', 'settings.channel', 'settings.export'],
  ...['settings.retry', 'settings.accept', 'miraStage.check'],
  ...['choices.state', 'choices.load', 'appLock', 'lockNow'],
  ...['notices.state', 'notices.load', 'labs.state', 'labs.team'],
  ...['val.keyState', 'val.verify', 'val.list', 'val.switch', 'val.retry'],
  ...['models.local', 'models.state', 'keys.check'],
  ...['localModels.state', 'localModels.jobs', 'localModels.openService'],
  ...['localModels.start', 'localModels.load', 'localModels.unload'],
  ...['dictation.state', 'dictation.cancel'],
];

test('every choice of Settings names the place that keeps it', () => {
  const named = [
    ...Object.values(FILES).flat(),
    ...[...LUMEN, ...SERVICE, ...KEYCHAIN, ...ACCOUNT, ...NOTHING_TO_KEEP],
  ];
  assert.equal(new Set(named).size, named.length);
  assert.deepEqual([...named].sort(), [...SETTINGS].sort());
});

test('the app itself writes each of these files', () => {
  const folder = join(import.meta.dirname, '../src/main');
  const source = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  for (const name of Object.keys(FILES))
    assert.ok(source.includes(`'${name}'`), name);
});
