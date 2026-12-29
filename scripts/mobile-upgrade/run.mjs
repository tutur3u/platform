#!/usr/bin/env node
/**
 * Proves on an emulator that replacing the Flutter app with the React Native
 * app keeps everything the Flutter app stored, and that a later Flutter build
 * can take over again.
 *
 *   run.mjs --flutter DIR [--react-native DIR] [--next-flutter DIR]
 *           --evidence DIR [--sign-out] [--change-one-byte]
 *
 * The React Native app signs in against stand-in services on this machine.
 * --sign-out also signs out of it before a later Flutter build comes back.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  assertDamageIsNoticed,
  compareRecordings,
  describeUnchanged,
  missingEvidence,
} from './compare.mjs';
import { Device } from './device.mjs';
import {
  CACHE_KEY,
  madeUpSession,
  readDataStoreString,
  readSecureValue,
  readStringPrefs,
  SESSION_KEY,
  sealValue,
  secureEntryName,
  setDataStoreString,
  CIPHER_ENTRY,
  wrapStorageKey,
  writeStringPrefs,
} from './flutter-state.mjs';
import { offlineNote, openChanges, sealChanges } from './offline-changes.mjs';
import { signOutScopes, startStandIn } from './stand-in.mjs';
import { byId, byText, byTitle, isShown, isTextField, Screen } from './ui.mjs';

const APP = 'com.tuturuuu.app.mobile';
const STORAGE_ALIAS = `${APP}.FlutterSecureStoragePluginKeyOAEP`;
const PREFS = {
  values: 'shared_prefs/FlutterSecureStorage.xml',
  key: 'shared_prefs/FlutterSecureKeyStorage.xml',
  launch: 'files/datastore/FlutterSharedPreferences.preferences_pb',
};
const GUEST_FOLDER = 'files/guest';
const GUEST_FILE = `${GUEST_FOLDER}/guest_documents_v1.hive`;
/** Changes that a signed-in person made offline. */
const CHANGES_FILE = 'app_flutter/offline_mutations_v1.hive';
const LAUNCH_MODE = 'device-launch-mode-v1';
const ENTRIES = { Tasks: 'Unsent-task-1230', Notes: 'Unsent-note-1230' };
const SIGNED_IN_TITLE = 'Unsent-signed-in-note-1230';
/** The notice must say all of this, not only be there. */
const NOTICE = [
  'Do not uninstall the app',
  'Some may not be sent yet',
  'Uninstalling deletes them',
];
const REQUIRED = {
  files: [GUEST_FILE, CHANGES_FILE, ...Object.values(PREFS)].map(
    (file) => `data/${file}`
  ),
  keys: [STORAGE_ALIAS],
};

const { values: options } = parseArgs({
  options: {
    flutter: { type: 'string' },
    'react-native': { type: 'string' },
    'next-flutter': { type: 'string' },
    evidence: { type: 'string' },
    'sign-out': { type: 'boolean', default: false },
    'change-one-byte': { type: 'boolean', default: false },
  },
});
if (!options.flutter || !options.evidence) {
  throw new Error('--flutter and --evidence are required.');
}
if (options['sign-out'] && !options['react-native']) {
  throw new Error('--sign-out needs --react-native.');
}

const device = new Device(APP);
const evidence = path.resolve(options.evidence);
mkdirSync(evidence, { recursive: true });
const screen = new Screen({ device, app: APP, evidence });
const storageKey = randomBytes(16);
const session = madeUpSession();
const signedInChange = offlineNote(
  JSON.parse(session).user.id,
  SIGNED_IN_TITLE
);
const started = Date.now();
const passed = [];

const at = (file) => `${device.home}/${file}`;
const log = (text) =>
  console.log(`[${Math.round((Date.now() - started) / 1000)} s] ${text}`);
const pass = (text) => {
  passed.push(text);
  log(`PASS ${text}`);
};
const check = (condition, text) => {
  if (!condition) throw new Error(`FAIL ${text}`);
  pass(text);
};

const launchMode = () =>
  device.exists(at(PREFS.launch))
    ? readDataStoreString(device.read(at(PREFS.launch)), LAUNCH_MODE)
    : null;
const setLaunchMode = (mode) =>
  device.overwrite(
    at(PREFS.launch),
    setDataStoreString(device.read(at(PREFS.launch)), LAUNCH_MODE, mode)
  );
const storedValue = (name) =>
  readSecureValue(
    device.read(at(PREFS.values)).toString('utf8'),
    storageKey,
    name
  );
const storedSession = () => storedValue(SESSION_KEY);

async function until(what, condition, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  while (!condition()) {
    if (Date.now() > end) {
      screen.read();
      screen.save(`timeout-${what}`);
      throw new Error(`${what} did not happen within ${seconds} s.`);
    }
    await sleep(1000);
  }
}

async function recordAs(name) {
  const recording = await device.record();
  writeFileSync(
    path.join(evidence, `${name}.json`),
    `${JSON.stringify(recording, null, 2)}\n`
  );
  log(
    `Recorded ${name}: ${Object.keys(recording.files).length} files, ${Object.keys(recording.keys).length} keys`
  );
  return recording;
}

function requireUnchanged(before, after, name) {
  const result = compareRecordings(before, after);
  writeFileSync(
    path.join(evidence, `${name}-comparison.json`),
    `${JSON.stringify(result, null, 2)}\n`
  );
  for (const file of result.newFiles) log(`New file: ${file}`);
  for (const alias of result.newKeys) log(`New key: ${alias}`);
  if (result.problems.length > 0) {
    throw new Error(
      `FAIL ${name}: Flutter data changed\n${result.problems.join('\n')}`
    );
  }
  pass(`${name}: ${describeUnchanged(before, result)}`);
}

/** Lets the app create its own storage, then puts a made-up session in it. */
async function giveSession(uid) {
  await device.start();
  await screen.find('Offline mode', byText('Offline mode'), { seconds: 180 });
  await until('secure storage', () => device.exists(at(PREFS.key)));
  screen.save('flutter-first-start');
  device.assertHealthy();
  await device.stop();

  const keyFile = path.join(evidence, 'storage-public-key.pem');
  writeFileSync(keyFile, await device.publicKey(uid, STORAGE_ALIAS));
  const keys = readStringPrefs(device.read(at(PREFS.key)).toString('utf8'));
  if (!(CIPHER_ENTRY in keys)) throw new Error('No wrapped storage key.');
  keys[CIPHER_ENTRY] = wrapStorageKey(storageKey, keyFile);
  rmSync(keyFile);
  device.overwrite(at(PREFS.key), writeStringPrefs(keys));
  device.overwrite(
    at(PREFS.values),
    writeStringPrefs({
      [secureEntryName(SESSION_KEY)]: sealValue(storageKey, session),
    })
  );
  // Still empty, and encrypted with the storage key that was just replaced.
  device.shell(`rm -r ${at(GUEST_FOLDER)}`);
}

/** The app saves this mode itself once it has read a stored session. */
async function requireSessionOpens(name) {
  await device.start();
  await until(`${name} account launch`, () => launchMode() === 'account', 120);
  await sleep(15_000);
  screen.read();
  screen.save(`${name}-signed-in`);
  log(
    `Signed-in screen: ${JSON.stringify(screen.nodes.map((n) => n.label).filter(Boolean)).slice(0, 800)}`
  );
  device.assertHealthy();
  await device.stop();
  const kept = storedSession();
  check(
    kept !== null &&
      JSON.parse(kept).refresh_token === JSON.parse(session).refresh_token,
    `${name}: Flutter opened its account app from the stored session and kept it`
  );
}

const changesKey = () => {
  const key = Buffer.from(storedValue(CACHE_KEY) ?? '', 'base64url');
  if (key.length !== 32) throw new Error('Flutter stored no cache key.');
  return key;
};

/**
 * No screen of the app can queue a change for an account without data from a
 * server, so the change is written in the format that the app's source uses.
 */
async function addSignedInChange() {
  if (!options['react-native']) {
    // Flutter empties a store that it cannot read, so a kept change was read.
    const stranger = sealChanges(randomBytes(32), [signedInChange]);
    device.overwrite(at(CHANGES_FILE), stranger);
    await requireSessionOpens('unreadable-change');
    check(
      device.read(at(CHANGES_FILE)).length === 0,
      'Flutter empties a store of signed-in changes that it cannot read'
    );
  }
  device.overwrite(
    at(CHANGES_FILE),
    sealChanges(changesKey(), [signedInChange])
  );
  await requireSessionOpens('signed-in-change');
  requireSignedInChange('before');
}

/** Call it after Flutter has opened its account app. */
function requireSignedInChange(name) {
  const changes = openChanges(changesKey(), device.read(at(CHANGES_FILE)));
  check(
    isDeepStrictEqual(changes, [signedInChange]),
    `${name}: Flutter opened its account app with the unsent signed-in change and kept every field of it`
  );
}

async function createEntries() {
  await device.start();
  for (const [product, title] of Object.entries(ENTRIES)) {
    await screen.tap(product, byTitle(product), { seconds: 120 });
    await screen.tap('Create', byTitle('Create'));
    await screen.tap('Title field', isTextField);
    device.shell(`input text ${title}`);
    await screen.find(
      'the typed title',
      (node) => isTextField(node) && node.label.includes(title)
    );
    await screen.tap('Save', byTitle('Save'), { scroll: true });
    await screen.find(title, isShown(title));
    screen.save(`flutter-created-${product}`);
    device.shell('input keyevent KEYCODE_BACK');
  }
  await device.stop();
}

async function requireEntries(name) {
  await device.start();
  for (const [product, title] of Object.entries(ENTRIES)) {
    await screen.tap(product, byTitle(product), { seconds: 120 });
    await screen.find(title, isShown(title));
    screen.save(`${name}-${product}`);
    device.shell('input keyevent KEYCODE_BACK');
    await sleep(1000);
  }
  device.assertHealthy();
  await device.stop();
  pass(`${name}: Flutter shows both unsent entries`);
}

function install(name, folder, previous) {
  const info = device.install(folder);
  log(`Installed ${name}: ${JSON.stringify(info)}`);
  if (previous) {
    check(
      info.versionCode > previous.versionCode &&
        info.uid === previous.uid &&
        info.firstInstallTime === previous.firstInstallTime,
      `${name} ${info.versionCode} replaced ${previous.versionCode} without an uninstall`
    );
  }
  device.shell(
    `pm grant ${APP} android.permission.POST_NOTIFICATIONS 2>/dev/null || true`
  );
  return info;
}

/** Changes a stored byte on the device and requires the check to fail. */
async function proveCheckFails(before) {
  const original = device.read(at(GUEST_FILE));
  const damaged = Buffer.from(original);
  damaged[damaged.length - 1] ^= 1;
  device.overwrite(at(GUEST_FILE), damaged);
  const { problems } = compareRecordings(before, await device.record());
  if (options['change-one-byte']) {
    throw new Error(`FAIL one byte was changed on purpose: ${problems}`);
  }
  check(
    problems.length === 1 && problems[0].startsWith(`data/${GUEST_FILE}:`),
    'One changed byte on the device fails the comparison'
  );
  device.overwrite(at(GUEST_FILE), original);
  requireUnchanged(before, await device.record(), 'after-restoring-the-byte');
}

async function requireNotice(name) {
  await screen.find(`${name} notice`, byId('keptDataNotice'), { seconds: 180 });
  for (const text of NOTICE) await screen.find(text, byText(text));
  screen.save(name);
  pass(`${name}: the notice says ${NOTICE.map((t) => `"${t}"`).join(', ')}`);
}

async function startReactNative(name) {
  await device.start();
  await requireNotice(name);
  await sleep(10_000);
  device.assertHealthy();
  await device.stop();
}

async function signIn(before) {
  const services = await startStandIn(
    path.join(evidence, 'stand-in-requests.txt')
  );
  try {
    await device.goOnline();
    pass('The emulator reaches the stand-in services and nothing else');
    await device.start();
    await screen.tap('emailField', byId('emailField'), {
      seconds: 120,
      scroll: true,
    });
    device.shell('input text upgrade-test@example.invalid');
    await screen.tap('passwordField', byId('passwordField'), { scroll: true });
    device.shell('input text not-a-real-password');
    await screen.tap('signInButton', byId('signInButton'), { scroll: true });
    await screen.find('signed-in home', byId('openAccount'), { seconds: 120 });
    pass('React Native signed in afresh against the stand-in services');
    await requireNotice('react-native-signed-in');
    device.assertHealthy();
    await device.stop();
    requireUnchanged(before, await recordAs('5-signed-in'), 'after-sign-in');

    await device.start();
    await screen.find('signed-in home', byId('openAccount'), { seconds: 120 });
    await requireNotice('react-native-signed-in-restart');
    if (!options['sign-out']) {
      await device.stop();
      requireUnchanged(
        before,
        await recordAs('6-signed-in-restart'),
        'after-a-signed-in-restart'
      );
      return;
    }
    await screen.tap('openAccount', byId('openAccount'));
    await screen.tap('signOutItem', byId('signOutItem'), { scroll: true });
    await screen.tap('confirmSignOut', byId('confirmSignOut'));
    await screen.find('emailField', byId('emailField'), { scroll: true });
    const scopes = () => signOutScopes(services.requests());
    await until('the sign-out request', () => scopes().length > 0);
    check(
      scopes().every((scope) => scope === 'local'),
      'React Native ended only its own session on the server'
    );
    await device.stop();
    requireUnchanged(before, await recordAs('6-signed-out'), 'after-sign-out');
    await startReactNative('react-native-signed-out');
  } finally {
    services.stop();
    device.shell('cmd connectivity airplane-mode enable; svc wifi disable');
  }
}

async function main() {
  let info = install('Flutter', path.resolve(options.flutter));
  device.assertFenced();
  await giveSession(info.uid);
  await requireSessionOpens('before');
  await addSignedInChange();
  setLaunchMode('guest');
  await createEntries();
  await requireEntries('before');
  check(storedSession() !== null, 'before: the session is still stored');

  const before = await recordAs('1-flutter');
  const missing = missingEvidence(before, REQUIRED);
  check(
    missing.length === 0,
    `The recording holds the data under test ${missing}`
  );
  assertDamageIsNoticed(before, `data/${GUEST_FILE}`, STORAGE_ALIAS);
  pass('Changed, missing and replaced data fail the comparison');

  if (options['react-native']) {
    info = install('React Native', path.resolve(options['react-native']), info);
    requireUnchanged(before, await recordAs('2-installed'), 'after-the-update');
    await startReactNative('react-native-first-start');
    requireUnchanged(before, await recordAs('3-started'), 'after-first-start');
    await startReactNative('react-native-second-start');
    requireUnchanged(before, await recordAs('4-restarted'), 'after-a-restart');
    await signIn(before);
  }
  await proveCheckFails(before);

  if (options['next-flutter']) {
    install('Later Flutter', path.resolve(options['next-flutter']), info);
    // Flutter may rewrite its own files once it opens, so compare before that.
    requireUnchanged(
      before,
      await recordAs('7-way-back'),
      'after-the-way-back'
    );
    await requireEntries('way-back');
    setLaunchMode(null);
    await requireSessionOpens('way-back');
    requireSignedInChange('way-back');
  }
}

let failure;
try {
  await main();
} catch (error) {
  failure = error;
  screen.read();
  screen.save('failure');
  try {
    writeFileSync(
      path.join(evidence, 'logcat.txt'),
      device.adb(['logcat', '-d', '-t', '3000'])
    );
  } catch {
    console.log('No device log.');
  }
}
const lines = [
  `# Mobile upgrade test: ${failure ? 'failed' : 'passed'}`,
  '',
  ...passed.map((text) => `- Passed: ${text}`),
  ...(failure ? ['', '```', failure.message, '```'] : []),
  '',
  `Minutes on the device: ${((Date.now() - started) / 60_000).toFixed(1)}`,
  '',
];
writeFileSync(path.join(evidence, 'summary.md'), lines.join('\n'));
if (failure) {
  console.error(failure.stack);
  process.exitCode = 1;
}
