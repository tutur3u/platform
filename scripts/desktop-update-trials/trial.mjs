// Usage: trial.mjs stable-a | stable-b | nightly, on a hosted Mac only.
// How the public apps behave when this Mac offers them an update that they must
// not take, or when an update is cut off. Every file is public or made here, no
// secret is used, nothing is published and all entries are made up. The public
// log only says that a case was recorded. The results are locked for the owner.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  newKeychain,
  PATHS,
  prompts,
  run,
  Started,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { EMPTY_DAY } from '../desktop-canary/signed-use/steps.mjs';
import { addRecord, call, hasRecord } from '../desktop-nightly/lumen-use.mjs';
import { tryKeys } from './keys.mjs';
import { traced, up } from '../desktop-stable/address.mjs';
import { LISTS, OLDER } from '../desktop-stable/contract.mjs';

const temp = process.env.RUNNER_TEMP;
const at = (...names) => join(temp, 'trial', ...names);
const caches = join(homedir(), 'Library/Caches');
const support = join(homedir(), 'Library/Application Support');
const STABLE = {
  id: 'com.tuturuuu.desktop',
  data: join(support, 'Tuturuuu Desktop'),
  list: '/desktop/download/native/releases.json',
  zip: (version) => `/desktop/download/${version}/Tuturuuu-macos-arm64.zip`,
};
const NIGHTLY = {
  id: 'com.tuturuuu.desktop.nightly',
  data: null,
  list: '/desktop/nightly/latest/releases.json',
  zip: (version) =>
    `/desktop/nightly/${version}/Tuturuuu-Nightly-macos-arm64.zip`,
};
const FILES = {
  '1.1.0': { kind: STABLE, ...OLDER['1.1.0'] },
  '1.1.1': { kind: STABLE, ...OLDER['1.1.1'] },
  '1.1.26123103': {
    kind: NIGHTLY,
    size: 182761917,
    sha256: 'e10af6f7495c4c58c0397f14a51be545599e94de57cc20bd138a88b29b557298',
  },
};
const HIGHER = '1.1.99';
const HIGHER_NIGHTLY = '1.1.27010299';
const OUT = at('out.txt');
const ERR = at('err.txt');
const MAP = at('offer', 'map.json');
const RESULTS = join(PATHS.shown, 'results.jsonl');

/* ---- files ---- */
const zipOf = (name) => at('zips', `${name}.zip`);
const apps = {};
function openZip(name) {
  const folder = at('apps', name);
  mkdirSync(folder, { recursive: true });
  run('ditto', '-x', '-k', zipOf(name), folder);
  apps[name] = join(
    folder,
    readdirSync(folder).find((one) => one.endsWith('.app'))
  );
  return apps[name];
}
const pack = (name) => run('ditto', '-c', '-k', '--keepParent', apps[name], zipOf(name));
function fetchPublic(version) {
  const { kind, size, sha256 } = FILES[version];
  const url = `https://tuturuuu.com${kind.zip(version)}`;
  execFileSync(
    'curl',
    ['-qfsS', '--proto', '=https', '--retry', '2', '--max-time', '300', '-o', zipOf(version), url],
    { stdio: 'ignore' }
  );
  const sum = run('shasum', '-a', '256', zipOf(version)).split(' ')[0];
  if (sum !== sha256 || statSync(zipOf(version)).size !== size)
    throw new Error('Another public file');
  openZip(version);
}
function copyOf(name, from) {
  const folder = at('apps', name);
  mkdirSync(folder, { recursive: true });
  apps[name] = join(folder, apps[from].split('/').at(-1));
  run('ditto', apps[from], apps[name]);
  return apps[name];
}
const setInfo = (app, key, value) =>
  run('/usr/libexec/PlistBuddy', '-c', `Set :${key} ${value}`, join(app, 'Contents/Info.plist'));
/** Signed by nobody, under a higher number. */
function made(name, from, version) {
  const app = copyOf(name, from);
  setInfo(app, 'CFBundleShortVersionString', version);
  setInfo(app, 'CFBundleVersion', '99999');
  run('codesign', '--force', '--deep', '--sign', '-', app);
  pack(name);
}
/** Signed with a certificate made on this Mac. */
function selfSigned(name, from, version) {
  const app = copyOf(name, from);
  setInfo(app, 'CFBundleShortVersionString', version);
  setInfo(app, 'CFBundleVersion', '99999');
  const chain = at('own.keychain-db');
  const conf = at('own.cnf');
  writeFileSync(
    conf,
    '[req]\ndistinguished_name=n\nx509_extensions=e\nprompt=no\n[n]\nCN=Update trial\n[e]\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\nbasicConstraints=critical,CA:FALSE\n'
  );
  const ssl = (...args) => run('/usr/bin/openssl', ...args);
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2', '-config', conf, '-keyout', at('own.key'), '-out', at('own.pem'));
  ssl('pkcs12', '-export', '-inkey', at('own.key'), '-in', at('own.pem'), '-passout', 'pass:made-up', '-out', at('own.p12'));
  run('security', 'create-keychain', '-p', 'made-up', chain);
  run('security', 'unlock-keychain', '-p', 'made-up', chain);
  run('security', 'import', at('own.p12'), '-k', chain, '-P', 'made-up', '-T', '/usr/bin/codesign');
  run('security', 'set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', 'made-up', chain);
  const old = [...run('security', 'list-keychains', '-d', 'user').matchAll(/"([^"]+)"/gu)].map(([, one]) => one);
  run('security', 'list-keychains', '-d', 'user', '-s', chain, ...old);
  const sum = run('/usr/bin/openssl', 'x509', '-noout', '-fingerprint', '-sha1', '-in', at('own.pem')).split('=')[1].replaceAll(':', '').trim();
  try {
    run('codesign', '--force', '--deep', '--keychain', chain, '--sign', sum, app);
  } finally {
    run('security', 'list-keychains', '-d', 'user', '-s', ...old);
  }
  pack(name);
}
/** The real app with one changed file, in a whole archive. */
function changedFile(name, from) {
  const app = copyOf(name, from);
  const file = join(app, 'Contents/Resources/app.asar');
  const bytes = readFileSync(file);
  const where = Math.floor(bytes.length / 2);
  bytes[where] ^= 1;
  writeFileSync(file, bytes);
  pack(name);
}
function changedByte(name, from) {
  const bytes = readFileSync(zipOf(from));
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  writeFileSync(zipOf(name), bytes);
}
const shortened = (name, from) => {
  const bytes = readFileSync(zipOf(from));
  writeFileSync(zipOf(name), bytes.subarray(0, Math.floor(bytes.length / 2)));
};

/* ---- what this Mac offers ---- */
const sums = {};
/** macOS compares both with what it has loaded, before any signature. */
const sumOf = (name) =>
  (sums[name] ??= {
    sha256: run('shasum', '-a', '256', zipOf(name)).split(' ')[0],
    size: statSync(zipOf(name)).size,
  });
const listFor = (kind, version, sum = { sha256: 'a'.repeat(64), size: 1 }) =>
  JSON.stringify({
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: new Date().toISOString(),
          name: version,
          notes: '',
          url: `https://tuturuuu.com${kind.zip(version)}`,
          ...sum,
        },
      },
    ],
  });
function setMap(map) {
  writeFileSync(`${MAP}.new`, JSON.stringify(map));
  renameSync(`${MAP}.new`, MAP);
}
/**
 * The list names the checksum and the size of the file itself, so that only its
 * signature can stop it, or those of the file `named`, or a wrong `size`.
 * `holdAt`: the archive stops there until it is withdrawn.
 */
const offer = (kind, version, file, { named = file, size, ...more } = {}) =>
  setMap({
    [kind.list]: {
      text: listFor(kind, version, { ...sumOf(named), ...(size && { size }) }),
    },
    [kind.zip(version)]: { file: zipOf(file), ...more },
  });
const withdraw = (kind, version) =>
  setMap({ [kind.list]: { text: listFor(kind, version) } });

/* ---- the installed app ---- */
let T;
function useTarget(kind, from) {
  const name = apps[from].split('/').at(-1);
  const app = join('/Applications', name);
  const program = run('/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleExecutable', join(apps[from], 'Contents/Info.plist')).trim();
  T = { kind, name: program, app, program: join(app, 'Contents/MacOS', program), data: kind.data, cache: join(caches, `${kind.id}.ShipIt`) };
}
const info = (key) => {
  const { status, stdout } = spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(T.app, 'Contents/Info.plist')], { encoding: 'utf8' });
  return status === 0 ? stdout.trim() : '';
};
const versionNow = () => info('CFBundleShortVersionString');
const inode = () => {
  try {
    return statSync(T.app).ino;
  } catch {
    return null;
  }
};
const installerPid = () => {
  const line = run('launchctl', 'list').split('\n').find((one) => one.endsWith(`${T.kind.id}.ShipIt`));
  const pid = Number(line?.split('\t')[0]);
  return pid > 0 ? pid : null;
};
const pids = (start) =>
  run('ps', '-axww', '-o', 'pid=,args=').split('\n').map((line) => line.trim().match(/^(\d+) +(.*)$/u)).filter((one) => one?.[2].startsWith(start)).map(([, pid]) => Number(pid));
const appPid = () => pids(T.program).find((pid) => run('ps', '-o', 'args=', '-p', String(pid)).trim().startsWith(T.program)) ?? null;
async function stop() {
  works('launchctl', 'remove', `${T.kind.id}.ShipIt`);
  await until(15, () => {
    const all = pids(`${T.app}/Contents`);
    if (all.length) works('sudo', 'kill', '-KILL', ...all.map(String));
    return !all.length;
  });
  works('sudo', 'pkill', '-KILL', '-x', 'ShipIt');
}
const choose = (auto) => {
  const file = join(T.data, 'updates.json');
  if (auto) rmSync(file, { force: true });
  else writeFileSync(file, JSON.stringify({ auto, when: 'quit', checkedAt: null }), { mode: 0o600 });
};
async function open() {
  writeFileSync(OUT, '');
  writeFileSync(ERR, '');
  const isOpened = works('open', '--stdout', OUT, '--stderr', ERR, '-a', T.app);
  const pid = await until(30, appPid);
  if (!pid) return { isOpened, app: null };
  return { isOpened, app: new Started(T, pid) };
}
const isReady = (app) => app.asked('item', T.name, 'Updates', 'Install now') === 'plain';
const faults = () =>
  `${readFileSync(OUT, 'utf8')}\n${readFileSync(ERR, 'utf8')}`.split('\n').filter((line) => line.includes('[updater]')).map((line) => line.slice(0, 300));
const PHRASES = {
  checkFailed: 'Couldn’t check for updates',
  loadFailed: 'Couldn’t download the new version',
  prepareFailed: 'Couldn’t prepare the new version',
  installFailed: 'Couldn’t install the new version',
  offline: 'The update server can’t be reached',
  server: 'The update server didn’t give a valid answer',
  refused: 'The new version didn’t pass the safety check',
  declined: 'macOS needs the OK of an administrator',
  space: 'There isn’t enough free space',
  unknown: 'Something went wrong\\.',
  newest: 'You have the latest version|latest version',
  loading: 'Downloading the new version',
  ready: 'A new version is ready',
  byHand: 'couldn’t install it by itself',
};
let shots = 0;
const shot = (name) => {
  shots += 1;
  works('screencapture', '-x', join(PATHS.shown, `${String(shots).padStart(3, '0')}-${name}.png`));
};
/** What a person reads about the update, on its page in Settings. */
async function words(app, name) {
  // A box of the app may lie over that page, and it is a part of the answer.
  const inFront = Object.keys(PHRASES).filter((key) => app.shows(PHRASES[key], 0));
  shot(`${name}-box`);
  if (app.shows('^Later$', 0)) app.hands('press', '^Later$');
  app.hands('menu', T.name, 'Settings…');
  app.shows('^Updates$', 10);
  app.hands('press', '^Updates$');
  await sleep(1200);
  const seen = Object.keys(PHRASES).filter((key) => app.shows(PHRASES[key], 0));
  shot(name);
  return { inFront, seen };
}
async function session(app) {
  for (const item of ['Lumen', 'Mira']) if (app.hands('menu', 'Go', item)) break;
  return until(120, async () => {
    try {
      const note = JSON.parse(readFileSync(join(T.data, 'Lumen/data/lumen.pid'), 'utf8'));
      const secret = readFileSync(join(T.data, 'Lumen/data/session-token'), 'utf8').trim();
      const own = { origin: `http://127.0.0.1:${note.port}`, secret };
      process.kill(note.pid, 0);
      return (await call(own, 'GET', 'meta')).status === 200 && own;
    } catch {
      return null;
    }
  });
}
const sameAs = () => {
  const found = Object.entries(apps).find(([, path]) => works('diff', '-rq', '--no-dereference', T.app, path));
  return found?.[0] ?? null;
};

/* ---- one case ---- */
let list;
let usedFrom;
let sameAsLast;
async function install(name) {
  works('sudo', 'rm', '-rf', T.app);
  run('ditto', apps[name], T.app);
  usedFrom = name;
}
async function reset(from, mode = true) {
  await stop();
  if (existsSync(T.cache)) {
    works('hdiutil', 'detach', '-force', T.cache);
    rmSync(T.cache, { recursive: true, force: true });
  }
  await install(from);
  rmSync(T.data, { recursive: true, force: true });
  run('ditto', at('kept'), T.data);
  choose(mode);
}
const ownTrace = (from) => traced().slice(from).split('\n').filter((line) => !line.startsWith('name type')).slice(0, 60);
/** Waits for an offer, a fault or nothing more. */
async function heard(app, seconds = 150) {
  const start = Date.now();
  const before = traced().length;
  const state = await until(seconds, () => {
    if (!app.isRunning()) return 'closed';
    if (isReady(app)) return 'ready';
    if (faults().length) return 'fault';
    const trace = traced().slice(before);
    const isAsked = trace.includes('list ends');
    const isLoading = trace.includes('zip begins');
    return isAsked && !isLoading && Date.now() - start > 45_000 && 'nothing';
  });
  return state || 'unclear';
}
async function rest(seconds = 120) {
  await until(seconds, () => !installerPid());
  await sleep(4000);
}
/** What is installed, if it is whole, if it opens, and if the entries are there. */
async function after(result) {
  result.installed = versionNow();
  result.isSame = sameAs();
  sameAsLast = result.isSame;
  result.isValid = works('codesign', '--verify', '--deep', '--strict', T.app);
  result.isAllowed = works('spctl', '--assess', '--type', 'execute', T.app);
  result.leftovers = existsSync(T.cache) ? readdirSync(T.cache) : [];
  if (appPid()) await stop();
  choose(false);
  const { app } = await open();
  result.opens = Boolean(app && app.shows(EMPTY_DAY, 60));
  if (app) {
    const own = await session(app);
    result.entries = Boolean(own && (await hasRecord(own, list)));
    result.runs = versionNow();
    shot(`${result.name}-after`);
  }
  await stop();
}
async function quitApp(app) {
  const own = app.pid;
  // The app offers its lock once, and that box would take the keys.
  if (app.shows('^Not Now$', 0)) app.hands('press', '^Not Now$');
  app.hands('front');
  run(PATHS.hands, 'key', '12', 'cmd');
  return Boolean(await until(25, () => !pids(T.program).includes(own)));
}
const only = process.env.ONLY_CASES?.split(',').filter(Boolean);
async function scenario(name, from, act) {
  if (only?.length && !only.includes(name)) return;
  const start = Date.now();
  const result = { name, from };
  const mark = traced().length;
  try {
    await reset(from);
    await act(result);
    await after(result);
    result.done = true;
  } catch (error) {
    result.error = String(error?.stack ?? error).slice(0, 900);
    shot(`${name}-error`);
  }
  result.trace = ownTrace(mark);
  result.seconds = Math.round((Date.now() - start) / 1000);
  appendFileSync(RESULTS, `${JSON.stringify(result)}\n`);
  // The public log never says how a case ended.
  console.log(`RECORDED ${name}`);
  await stop();
}
/** Opens the app, lets it look, reads what it says, and quits. */
const looksAndQuits = (kind, version, file, more) => async (result) => {
  offer(kind, version, file, more);
  await hearAndQuit(result);
};
async function hearAndQuit(result) {
  const { app } = await open();
  if (!app) throw new Error('It did not open');
  result.state = await heard(app);
  result.faults = faults();
  result.words = await words(app, result.name);
  result.versionWhileOpen = versionNow();
  result.quits = await quitApp(app);
  await rest();
}
async function readyApp(result) {
  const { app } = await open();
  if (!app) throw new Error('It did not open');
  result.state = await heard(app, 200);
  if (result.state !== 'ready') {
    result.faults = faults();
    throw new Error('It was not ready');
  }
  return app;
}
async function held(result) {
  const from = traced().length;
  const { app } = await open();
  if (!app) throw new Error('It did not open');
  result.isHeld = Boolean(
    await until(120, () => traced().slice(from).includes('zip holds'))
  );
  if (!result.isHeld) throw new Error('The download did not wait');
  return app;
}
/** Ends the installer at a moment after the app has gone. */
const endsInstaller = (kind, version, moment) => async (result) => {
  offer(kind, version, version);
  const app = await readyApp(result);
  const old = inode();
  const quitting = quitApp(app);
  const began = Date.now();
  await until(25, () => !appPid());
  const gone = Date.now();
  const isMoment = () =>
    moment === 'exchange' ? inode() !== old : Date.now() - gone >= moment;
  while (!isMoment() && Date.now() - gone < 60_000) await sleep(1);
  const pid = installerPid();
  result.killedAt = Date.now() - gone;
  result.isKilled = Boolean(pid && works('sudo', 'kill', '-KILL', String(pid)));
  result.atKill = { version: versionNow(), inode: inode(), old };
  await quitting;
  result.sinceQuit = Date.now() - began;
  await sleep(2000);
  result.isBack = Boolean(installerPid());
  result.twoSeconds = versionNow();
  await rest(90);
};
const CACHE_IMAGE = at('small.sparseimage');
const fullDisk = (kind, version, size) => async (result) => {
  rmSync(CACHE_IMAGE, { force: true });
  run('hdiutil', 'create', '-size', size, '-fs', 'HFS+', '-volname', 'small', '-type', 'SPARSE', CACHE_IMAGE);
  mkdirSync(T.cache, { recursive: true });
  run('hdiutil', 'attach', CACHE_IMAGE, '-mountpoint', T.cache, '-nobrowse', '-owners', 'off');
  offer(kind, version, version);
  await hearAndQuit(result);
  works('hdiutil', 'detach', '-force', T.cache);
  rmSync(T.cache, { recursive: true, force: true });
};
const noPermission = (kind, version) => async (result) => {
  offer(kind, version, version);
  const before = statSync('/Applications');
  run('sudo', 'chown', '-R', 'root:wheel', T.app);
  run('sudo', 'chmod', '-R', 'go-w', T.app);
  run('sudo', 'chown', 'root:wheel', '/Applications');
  run('sudo', 'chmod', '755', '/Applications');
  try {
    const { app } = await open();
    if (!app) throw new Error('It did not open');
    const asked = await until(150, () => prompts().length || faults().length || isReady(app));
    result.asked = prompts();
    result.isAsked = Boolean(asked);
    shot(`${result.name}-question`);
    // Nobody gives the OK.
    works('sudo', 'pkill', '-KILL', '-x', 'SecurityAgent');
    await sleep(8000);
    result.asksAgain = prompts();
    result.state = isReady(app) ? 'ready' : 'other';
    result.faults = faults();
    result.words = await words(app, result.name);
    result.quits = await quitApp(app);
    await rest();
  } finally {
    run('sudo', 'chown', `${before.uid}:${before.gid}`, '/Applications');
    run('sudo', 'chmod', (before.mode & 0o7777).toString(8), '/Applications');
  }
};

/* ---- the cases ---- */
/** A good update has to work here first, or a refusal says nothing. */
async function control(act) {
  await act();
  if (!only?.length && sameAsLast !== '1.1.1') throw new Error('No good update');
}
async function prepare(kind, from) {
  useTarget(kind, from);
  newKeychain();
  const before = existsSync(support) ? readdirSync(support) : [];
  await install(from);
  setMap({});
  const { app } = await open();
  if (!app) throw new Error('The first start');
  await app.firstPage();
  T.data ??= join(
    support,
    readdirSync(support).find((one) => !before.includes(one) && one.startsWith('Tuturuuu'))
  );
  const own = await session(app);
  const added = own && (await addRecord(own));
  if (!added?.list) throw new Error('The entries');
  list = added.list;
  await quitApp(app);
  await sleep(3000);
  await stop();
  choose(false);
  run('ditto', T.data, at('kept'));
  console.log('READY');
}
const PARTS = {
  async 'stable-a'() {
    for (const one of ['1.1.0', '1.1.1', '1.1.26123103']) fetchPublic(one);
    made('unsigned', '1.1.1', HIGHER);
    try {
      selfSigned('own', '1.1.1', HIGHER);
    } catch (error) {
      appendFileSync(RESULTS, `${JSON.stringify({ name: 'own', error: String(error) })}\n`);
    }
    changedFile('changed', '1.1.1');
    changedByte('byte', '1.1.1');
    shortened('short', '1.1.1');
    await lead('1.1.1');
    await prepare(STABLE, '1.1.0');
    const offered = (name, version, file, more, from = '1.1.0') =>
      scenario(name, from, looksAndQuits(STABLE, version, file, more));
    await control(() => offered('s-good', '1.1.1', '1.1.1'));
    await offered('s-sum-byte', '1.1.1', 'byte', { named: '1.1.1' });
    await offered('s-sum-short', '1.1.1', 'short', { named: '1.1.1' });
    await offered('s-sum-channel', '1.1.1', '1.1.26123103', { named: '1.1.1' });
    await offered('s-size', '1.1.1', '1.1.1', { size: 177698608 });
    await offered('s-unsigned', HIGHER, 'unsigned');
    if (existsSync(zipOf('own'))) await offered('s-own', HIGHER, 'own');
    await offered('s-changed', '1.1.1', 'changed');
    await offered('s-byte', '1.1.1', 'byte');
    await offered('s-short', '1.1.1', 'short');
    await offered('s-channel', HIGHER, '1.1.26123103');
    await offered('s-older', '1.1.0', '1.1.0', {}, '1.1.1');
    await offered('s-older-named-new', HIGHER, '1.1.0', {}, '1.1.1');
    await scenario('s-list', '1.1.0', async (result) => {
      setMap({ [STABLE.list]: { text: '{"currentRelease":' } });
      await hearAndQuit(result);
    });
    await scenario('s-no-list', '1.1.0', async (result) => {
      setMap({});
      await hearAndQuit(result);
    });
  },
  async 'stable-b'() {
    for (const one of ['1.1.0', '1.1.1']) fetchPublic(one);
    await lead('1.1.1');
    await prepare(STABLE, '1.1.0');
    await control(() => scenario('s-good-too', '1.1.0', looksAndQuits(STABLE, '1.1.1', '1.1.1')));
    await scenario('s-gone-before', '1.1.0', async (result) => {
      withdraw(STABLE, '1.1.0');
      await hearAndQuit(result);
    });
    await scenario('s-gone-during', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1', { holdAt: 0.5 });
      const app = await held(result);
      withdraw(STABLE, '1.1.0');
      result.state = await until(60, () => faults().length && 'fault');
      result.faults = faults();
      result.words = await words(app, result.name);
      result.quits = await quitApp(app);
      await rest();
    });
    await scenario('s-gone-after', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1');
      const app = await readyApp(result);
      withdraw(STABLE, '1.1.0');
      await sleep(3000);
      result.quits = await quitApp(app);
      await rest();
    });
    await scenario('s-cut', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1', { cutAt: 0.5 });
      await hearAndQuit(result);
      result.first = versionNow();
      offer(STABLE, '1.1.1', '1.1.1');
      const app = await readyApp(result);
      await quitApp(app);
      await rest();
    });
    await scenario('s-killed-loading', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1', { holdAt: 0.5 });
      const app = await held(result);
      works('kill', '-KILL', String(app.pid));
      await rest();
    });
    await scenario('s-killed-ready', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1');
      const app = await readyApp(result);
      works('kill', '-KILL', String(app.pid));
      await sleep(15_000);
      await rest();
    });
    for (const moment of [0, 1500, 3000, 4500, 'exchange'])
      await scenario(`s-installer-${moment}`, '1.1.0', endsInstaller(STABLE, '1.1.1', moment));
    await scenario('s-full-loading', '1.1.0', fullDisk(STABLE, '1.1.1', '100m'));
    await scenario('s-full-unpacking', '1.1.0', fullDisk(STABLE, '1.1.1', '300m'));
    await scenario('s-back', '1.1.0', async (result) => {
      offer(STABLE, '1.1.1', '1.1.1');
      const app = await readyApp(result);
      await quitApp(app);
      await rest();
      result.newer = versionNow();
      choose(false);
      const { app: newer } = await open();
      const own = newer && (await session(newer));
      const second = own && (await addRecord(own));
      result.second = Boolean(second?.list);
      await quitApp(newer);
      await sleep(3000);
      await install('1.1.0');
      const { app: back } = await open();
      const old = back && (await session(back));
      result.secondIsThere = Boolean(old && second?.list && (await hasRecord(old, second.list)));
      result.back = versionNow();
      await stop();
    });
    await scenario('s-permission', '1.1.0', noPermission(STABLE, '1.1.1'));
  },
  async nightly() {
    try {
      for (const one of await tryKeys(at('keys')))
        appendFileSync(RESULTS, `${JSON.stringify(one)}\n`);
      console.log('RECORDED keys');
    } catch (error) {
      appendFileSync(RESULTS, `${JSON.stringify({ name: 'keys', error: String(error) })}\n`);
    }
    const own = '1.1.26123103';
    for (const one of ['1.1.1', own]) fetchPublic(one);
    made('unsigned', own, HIGHER_NIGHTLY);
    try {
      selfSigned('own', own, HIGHER_NIGHTLY);
    } catch (error) {
      appendFileSync(RESULTS, `${JSON.stringify({ name: 'own', error: String(error) })}\n`);
    }
    changedFile('changed', own);
    changedByte('byte', own);
    shortened('short', own);
    await lead('1.1.1');
    await prepare(NIGHTLY, own);
    const offered = (name, file, version = HIGHER_NIGHTLY) =>
      scenario(name, own, looksAndQuits(NIGHTLY, version, file));
    await offered('n-same-named-new', own);
    await offered('n-unsigned', 'unsigned');
    if (existsSync(zipOf('own'))) await offered('n-own', 'own');
    await offered('n-changed', 'changed');
    await offered('n-byte', 'byte');
    await offered('n-short', 'short');
    await offered('n-channel', '1.1.1');
    await scenario('n-gone-before', own, async (result) => {
      withdraw(NIGHTLY, '1.1.26123102');
      await hearAndQuit(result);
    });
    await scenario('n-gone-during', own, async (result) => {
      offer(NIGHTLY, HIGHER_NIGHTLY, own, { holdAt: 0.5 });
      const app = await held(result);
      withdraw(NIGHTLY, '1.1.26123102');
      result.state = await until(60, () => faults().length && 'fault');
      result.faults = faults();
      result.words = await words(app, result.name);
      result.quits = await quitApp(app);
      await rest();
    });
    await scenario('n-killed-loading', own, async (result) => {
      offer(NIGHTLY, HIGHER_NIGHTLY, own, { holdAt: 0.5 });
      const app = await held(result);
      works('kill', '-KILL', String(app.pid));
      await rest();
    });
  },
};
/** The name of the website leads to this Mac from here on. */
async function lead(version) {
  setMap({ [STABLE.list]: { text: listFor(STABLE, version) } });
  await up(version, at('offer'), LISTS.release);
  console.log('ADDRESS');
}

const part = process.argv[2];
if (!Object.hasOwn(PARTS, part ?? '')) throw new Error('There is no such part');
for (const one of ['zips', 'apps', 'offer']) mkdirSync(at(one), { recursive: true });
mkdirSync(PATHS.shown, { recursive: true });
let code = 0;
// Keeps this Mac awake, and ends with it.
spawn('caffeinate', ['-dimsu', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
const late = setTimeout(() => finish(1), Number(process.env.TRIAL_MINUTES ?? 70) * 60_000);
function finish(how) {
  const tar = at('results.tar');
  works('tar', '-cf', tar, '-C', PATHS.shown, '.');
  run('/usr/bin/openssl', 'smime', '-encrypt', '-binary', '-aes-256-cbc', '-outform', 'DER', '-in', tar, '-out', join(temp, 'results.bin'), join(import.meta.dirname, 'results.pem'));
  console.log(how ? 'ENDED EARLY' : 'ENDED');
  process.exit(how);
}
try {
  await PARTS[part]();
} catch (error) {
  code = 1;
  appendFileSync(RESULTS, `${JSON.stringify({ name: 'the trial', error: String(error?.stack ?? error) })}\n`);
}
clearTimeout(late);
finish(code);
