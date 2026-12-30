#!/usr/bin/env node
/**
 * Proves on an iPhone simulator that replacing the Flutter app with the React
 * Native app keeps what the Flutter app stored, and that a later Flutter build
 * can take over again.
 *
 *   run.mjs --apps DIR --tests DIR --evidence DIR
 *
 * DIR has the apps that build-flutter.sh and build-react-native.sh compile.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  assertDamageIsNoticed,
  compareRecordings,
  describeUnchanged,
} from '../compare.mjs';
import { ENTRIES, NOTICE } from '../expected.mjs';
import { findChanged, findMissing, makeSignedIn } from './signed-in.mjs';
import { Simulator } from './simulator.mjs';

const APP = 'com.tuturuuu.app.mobile';
const GUEST_FILE =
  'data/Library/Application Support/guest/guest_documents_v1.hive';
/** What a signed-in person changed offline, and what the app has cached. */
const CHANGES_FILE = 'data/Documents/offline_mutations_v1.hive';
const CACHE_FILE = 'data/Documents/offline_cache_v1.hive';
/** Written by the system for every app; they hold no user data. */
const SYSTEM_FILES = [
  /^(?:data|group:[^/]+)\/\.com\.apple\.mobile_container_manager\.metadata\.plist$/u,
  /^data\/Library\/SplashBoard\//u,
  /^data\/Library\/Saved Application State\//u,
];
const NAMES = {
  files: 'Flutter files and settings',
  key: 'keychain item',
  platform: 'system file',
};

const { values: options } = parseArgs({
  options: Object.fromEntries(
    ['apps', 'tests', 'evidence'].map((name) => [name, { type: 'string' }])
  ),
});
for (const name of ['apps', 'tests', 'evidence']) {
  if (!options[name]) throw new Error(`--${name} is required.`);
}
const evidence = path.resolve(options.evidence);
const tests = path.resolve(options.tests);
mkdirSync(evidence, { recursive: true });

const started = Date.now();
const passed = [];
/** Changed data does not stop the run, so that one run shows all of it. */
const failed = [];
const log = (text) =>
  console.log(`[${Math.round((Date.now() - started) / 1000)} s] ${text}`);
const check = (condition, text) => {
  (condition ? passed : failed).push(text);
  log(`${condition ? 'PASS' : 'FAIL'} ${text}`);
};

const simulator = new Simulator(APP);
let screens = 0;

/** Taps through one app; every step must succeed. */
async function follow(name, steps, { once = false, again = true } = {}) {
  screens += 1;
  const number = String(screens).padStart(2, '0');
  const plan = {
    app: APP,
    evidence,
    steps: steps.map(([action, text = '']) => ({
      action,
      text: action === 'save' ? `${number}-${text}` : text,
    })),
  };
  writeFileSync(path.join(tests, 'steps.json'), JSON.stringify(plan));
  const progress = path.join(tests, 'done.txt');
  writeFileSync(progress, 'not started');
  const retries = path.join(tests, 'retries.txt');
  rmSync(retries, { force: true });
  const { status, stdout, stderr } = spawnSync(
    'xcodebuild',
    [
      'test-without-building',
      '-project',
      path.join(tests, 'UpgradeTests.xcodeproj'),
      '-scheme',
      'UpgradeTests',
      '-destination',
      `platform=iOS Simulator,id=${simulator.phone.udid}`,
      '-derivedDataPath',
      path.join(tests, 'derived'),
      '-parallel-testing-enabled',
      'NO',
      '-collect-test-diagnostics',
      'never',
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 ** 2, timeout: 900_000 }
  );
  const output = `${stdout}\n${stderr}`;
  writeFileSync(path.join(evidence, `${number}-${name}.log`), output);
  const reached = readFileSync(progress, 'utf8');
  const done = Number(reached) || 0;
  if (existsSync(retries)) {
    const text = `${name}: Flutter's check for running downloads (Retry taps: ${readFileSync(retries, 'utf8')})`;
    simulator.repeats.push(text);
    log(text);
  }
  if (status !== 0 || done !== steps.length) {
    const reasons = output.split('\n').filter((line) => /error:/iu.test(line));
    // The system writes a crash report a little later than the crash.
    await sleep(10_000);
    // Xcode can fail to start the steps or the app. The first start of the
    // replaced app is under test, so it repeats only if it never happened.
    const mayRepeat = once ? reached === 'not started' : done === 0;
    if (again && mayRepeat && simulator.crashReports().length === 0) {
      simulator.repeats.push(
        `${name}: ${reached === 'not started' ? 'Xcode did not start the steps' : 'the app did not start'}`
      );
      log(`${name}: no step ran, try again\n${reasons.slice(0, 5).join('\n')}`);
      await simulator.stop();
      return follow(name, steps, { once, again: false });
    }
    throw new Error(
      `${name}: ${done} of ${steps.length} steps\n${reasons.slice(0, 10).join('\n')}`
    );
  }
  log(`${name}: ${steps.length} steps`);
  await simulator.stop();
}

async function recordAs(name) {
  const recording = await simulator.record();
  writeFileSync(
    path.join(evidence, `${name}.json`),
    `${JSON.stringify(recording, null, 2)}\n`
  );
  log(
    `Recorded ${name}: ${Object.keys(recording.files).length} files and settings, ${Object.keys(recording.keys).length} keychain items`
  );
  return recording;
}

const isSystemFile = (name) => SYSTEM_FILES.some((one) => one.test(name));

function compare(before, after, name) {
  const result = compareRecordings(before, after, isSystemFile);
  writeFileSync(
    path.join(evidence, `${name}-comparison.json`),
    `${JSON.stringify(result, null, 2)}\n`
  );
  for (const file of result.newFiles) log(`New: ${file}`);
  for (const item of result.newKeys) log(`New keychain item: ${item}`);
  check(
    result.problems.length === 0,
    result.problems.length === 0
      ? `${name}: ${describeUnchanged(before, result, NAMES)}`
      : `${name}: Flutter data changed: ${result.problems.join('; ')}`
  );
}

function install(name, bundle, previous) {
  const info = simulator.install(path.resolve(options.apps, `${bundle}.app`));
  log(`Installed ${name} ${info.number}`);
  if (previous) {
    check(
      info.number > previous.number,
      `${name} ${info.number} replaced ${previous.number} without an uninstall`
    );
  }
  return info;
}

const showEntries = (name) =>
  Object.entries(ENTRIES).flatMap(([product, title]) => [
    ['launch'],
    ['openEntries', product],
    ['tapTitle', product],
    ['expectText', title],
    ['save', `${name}-${product}`],
  ]);
const showNotice = (name) => [
  ['launch'],
  ['expectId', 'keptDataNotice'],
  ...NOTICE.map((text) => ['expectText', text]),
  ['expectId', 'emailField'],
  // Signing out is offered only to a person who is signed in.
  ['absentId', 'openAccount'],
  ['wait', '5'],
  ['healthy'],
  ['save', name],
];

/** The app opens here only when it finds the stored session by itself. */
const openAccount = (name) => [
  ['launch'],
  ['wait', '20'],
  ['absentTitle', 'Offline mode'],
  ['healthy'],
  ['save', name],
];

/** Lets the helper read everything back with Flutter's own code. */
async function readSignedIn(name, person, first, command = {}) {
  const answer = await simulator.askHelper({
    workspace: person.workspace,
    ...command,
  });
  writeFileSync(
    path.join(evidence, `${name}-signed-in.json`),
    `${JSON.stringify(answer, null, 2)}\n`
  );
  for (const { feature, status, attemptCount } of answer.pending) {
    log(`${name}: unsent ${feature}, ${status}, ${attemptCount} attempts`);
  }
  const changed = findChanged(person, first, answer);
  check(
    changed.length === 0,
    `${name}: Flutter's code reads the session, the unsent signed-in note and task${changed.length === 0 ? '' : `; changed: ${changed.join(', ')}`}`
  );
}

/** Stores a session and two offline changes, then lets the app open them. */
async function addSignedIn() {
  const person = makeSignedIn();
  install('the helper', 'flutter-data');
  const first = await simulator.askHelper({ ...person, launch: 'forget' });
  const missing = findMissing(person, first);
  if (missing.length > 0) {
    throw new Error(`The helper did not store: ${missing.join(', ')}`);
  }
  install('Flutter', 'flutter');
  await follow('flutter-opens-account', openAccount('flutter-signed-in'));
  check(
    simulator.setting('device-launch-mode-v1') === "'account'",
    'before: Flutter opened its account app from the stored session'
  );
  install('the helper', 'flutter-data');
  await readSignedIn('before', person, first);
  return { person, first };
}

/** Changes one stored byte and requires the comparison to notice it. */
async function proveCheckFails(before, name) {
  const file = path.join(
    simulator.container('data'),
    name.slice('data/'.length)
  );
  const original = readFileSync(file);
  const damaged = Buffer.from(original);
  damaged[damaged.length - 1] ^= 1;
  writeFileSync(file, damaged);
  const { problems } = compareRecordings(
    before,
    await simulator.record(),
    isSystemFile
  );
  writeFileSync(file, original);
  check(
    problems.length === 1 && problems[0].startsWith(`${name}:`),
    `One changed byte in ${path.basename(name)} fails the comparison`
  );
}

async function main() {
  const { name, udid, runtime } = simulator.phone;
  log(`Simulator: ${name}, ${runtime.split('.').at(-1)} (${udid})`);
  simulator.boot();

  let info = install('Flutter', 'flutter');
  await follow('flutter-creates-entries', [
    ['launch'],
    ['expectText', 'Offline mode'],
    ['save', 'flutter-first-start'],
    ...Object.entries(ENTRIES).flatMap(([product, title]) => [
      ['launch'],
      ['openEntries', product],
      ['tapTitle', product],
      ['tapTitle', 'Create'],
      ['typeTitle', title],
      ['tapTitle', 'Save'],
      ['expectText', title],
      ['save', `flutter-created-${product}`],
      ['wait', '5'],
    ]),
  ]);
  await follow('flutter-shows-entries', showEntries('before'));
  check(true, 'before: Flutter shows both unsent entries after a restart');

  const { person, first } = await addSignedIn();
  info = install('Flutter', 'flutter');

  const before = await recordAs('1-flutter');
  const keys = Object.keys(before.keys);
  const files = [GUEST_FILE, CHANGES_FILE, CACHE_FILE];
  if (
    keys.length < 2 ||
    files.some((name) => !(before.files[name]?.size > 0))
  ) {
    throw new Error(
      `The recording lacks the data under test: ${JSON.stringify(before)}`
    );
  }
  assertDamageIsNoticed(before, GUEST_FILE, keys[0]);
  check(true, 'Changed, missing and replaced data fail the comparison');

  info = install('React Native', 'react-native', info);
  compare(before, await recordAs('2-installed'), 'after-the-update');
  await follow('react-native-first-start', showNotice('react-native-first'), {
    once: true,
  });
  compare(before, await recordAs('3-started'), 'after-first-start');
  await follow('react-native-second-start', showNotice('react-native-second'));
  compare(before, await recordAs('4-restarted'), 'after-a-restart');
  check(
    true,
    `React Native shows the notice on both starts: ${NOTICE.join('; ')}`
  );

  for (const name of [GUEST_FILE, CHANGES_FILE]) {
    await proveCheckFails(before, name);
  }

  install('Later Flutter', 'next-flutter', info);
  // Flutter may rewrite its own files once it opens, so compare before that.
  compare(before, await recordAs('5-way-back'), 'after-the-way-back');
  await follow('way-back-opens-account', openAccount('way-back-signed-in'));
  install('the later helper', 'next-flutter-data');
  await readSignedIn('way-back', person, first, { launch: 'guest' });
  install('Later Flutter', 'next-flutter');
  await follow('way-back-shows-entries', showEntries('way-back'));
  check(true, 'way-back: Flutter shows both unsent entries');
}

let error;
try {
  await main();
} catch (thrown) {
  error = thrown;
  console.error(thrown.stack);
}
const crashes = simulator.crashReports();
for (const file of crashes) {
  copyFileSync(file, path.join(evidence, path.basename(file)));
}
check(crashes.length === 0, `Crash reports of the app: ${crashes.length}`);
const failure = Boolean(error) || failed.length > 0;
const lines = [
  `# iPhone upgrade test: ${failure ? 'failed' : 'passed'}`,
  '',
  ...passed.map((text) => `- Passed: ${text}`),
  ...failed.map((text) => `- Failed: ${text}`),
  ...simulator.repeats.map((text) => `- Ran a second time: ${text}`),
  ...(error ? ['', '```', error.message, '```'] : []),
  '',
  'This simulator run does not prove the store signature or the real team. Flutter runs only as a debug build here, and its later build is the same code with a higher number. The released Flutter file and signing in are not covered. The session is made up, and no server issued it. React Native starts signed out and offers no sign-out then, so signing out is not covered. The simulator was not cut off from the network.',
  '',
  `Minutes in the simulator: ${((Date.now() - started) / 60_000).toFixed(1)}`,
  '',
];
writeFileSync(path.join(evidence, 'summary.md'), lines.join('\n'));
if (failure) process.exitCode = 1;
