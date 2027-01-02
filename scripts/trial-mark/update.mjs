// Usage: update.mjs | update.mjs watch FILE, on a hosted Mac only.
// UPDATE_FROM and UPDATE_TO are public versions, and UPDATE_FEED says who offers
// the new one: `website` is the real one, and `this-mac` answers in its place
// with the same public files, for a version whose list is not online.
// Shows that macOS marks the download, that the installed app has the mark
// nowhere, and that it opens by itself. A mark that nobody saw before the
// install says nothing about its removal, so that is NOT TESTED.
// The app offers its website for any version that is more than a day old, and
// installs nothing while that notice is open. It also shows it after a fault of
// the updater, so the notice of a younger version ends this red.
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  newKeychain,
  note,
  PATHS,
  picture,
  prompts,
  run,
  Started,
  step,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { EMPTY_DAY } from '../desktop-canary/signed-use/steps.mjs';
import { NOT_TESTED } from '../desktop-canary/signed-use/words.mjs';
import { readInfo } from '../desktop-nightly/app-info.mjs';
import { traced, up } from '../desktop-stable/address.mjs';
import { LISTS, PUBLIC } from '../desktop-stable/contract.mjs';
import { appNow, need, openNew, TARGET } from '../desktop-stable/made-up.mjs';
import { copyRunning, isInstallingIn } from '../desktop-stable/proof.mjs';
import { appOf, folderOf, known, nameOf } from './public.mjs';

const MARK = 'com.apple.quarantine';
/** The updater of macOS unpacks every update into a new folder in here. */
const CACHE = join(homedir(), 'Library/Caches', `${PUBLIC.id}.ShipIt`);
const OFFER = '^An update is ready$';
const QUESTION = '^Before you use this new version$';
const LATE = [
  'A new version is ready',
  'Tuturuuu couldn’t install it by itself\\. Download it from our website and replace this app with it\\. Your data stays\\.',
];
const DAY = 24 * 60 * 60_000;
const PUT_THERE = '^Put There and Restart$';

const { UPDATE_FROM, UPDATE_TO, UPDATE_FEED, RUNNER_TEMP } = process.env;
const from = known(UPDATE_FROM);
const to = known(UPDATE_TO);
/** Version 1.0 has another menu, another list and older data. */
const isFirst = from.version.startsWith('1.0.');
const MENU = isFirst
  ? [PUBLIC.product, 'Restart to Update']
  : [PUBLIC.product, 'Updates', 'Install now'];

const unpacked = () => {
  if (!existsSync(CACHE)) return [];
  return readdirSync(CACHE)
    .filter((name) => name.startsWith('update.'))
    .flatMap((name) => {
      const folder = join(CACHE, name);
      try {
        return readdirSync(folder).map((file) => join(folder, file));
      } catch {
        // The installer has just removed it.
        return [];
      }
    });
};
function markOf(path) {
  try {
    return run('xattr', '-p', MARK, path).trim();
  } catch {
    return null;
  }
}
/** Flags and the app that wrote it. The rest is a time and a number. */
const plain = (mark) => {
  const [flags, , agent] = mark.split(';');
  return `${flags}, written by ${agent || 'nobody named'}`;
};

/**
 * The app takes the mark off the unpacked app before it offers the update. So
 * this looks all the time, from before the first start, and writes down when a
 * file or app came, got the mark, lost it and went.
 */
async function watch(file) {
  const seen = new Map();
  const tell = (path, is, mark) =>
    appendFileSync(
      file,
      `${JSON.stringify({ at: new Date().toISOString(), path: relative(CACHE, path), is, mark })}\n`
    );
  const end = Date.now() + 20 * 60_000;
  while (Date.now() < end) {
    const now = unpacked();
    for (const path of now) {
      const before = seen.get(path);
      if (before === undefined) tell(path, 'there');
      const mark = markOf(path);
      if (mark && !before) tell(path, 'marked', mark);
      if (!mark && before) tell(path, 'unmarked');
      seen.set(path, mark);
    }
    for (const path of seen.keys())
      if (!now.includes(path)) {
        tell(path, 'gone');
        seen.delete(path);
      }
    await sleep(20);
  }
}

const events = join(RUNNER_TEMP, 'marks.jsonl');
const watched = () =>
  existsSync(events)
    ? readFileSync(events, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

/** Every file, folder and link in the app, and how many have the mark. */
function countIn(app) {
  const count = (...rule) =>
    run('find', app, ...rule, '-print')
      .split('\n')
      .filter(Boolean).length;
  return { all: count(), marked: count('-xattrname', MARK) };
}

const versionNow = () => {
  try {
    return readInfo(TARGET.app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
const isInstalled = () =>
  versionNow() === to.version &&
  !isInstallingIn(run('launchctl', 'list'), PUBLIC.id);

/** What was marked before the install. Only this makes the rest a proof. */
function lookBefore() {
  const all = watched();
  for (const { at, path, is, mark } of all)
    console.log(`SEEN ${at} ${path} ${is}${mark ? `: ${plain(mark)}` : ''}`);
  const wasMarked = (end) =>
    all.some(({ path, is }) => is === 'marked' && path.endsWith(end));
  const wasThere = (end) => all.some(({ path }) => path.endsWith(end));
  if (wasThere('.zip'))
    need(wasMarked('.zip'), 'The zip had no mark', NOT_TESTED);
  else console.log('SEEN no zip in the folder of the installer');
  need(wasMarked('.app'), 'The unpacked app had no mark', NOT_TESTED);
  const apps = unpacked().filter((path) => path.endsWith('.app'));
  need(apps.length === 1, 'There is not one unpacked app', NOT_TESTED);
  const [app] = apps;
  const { all: files, marked } = countIn(app);
  const program = markOf(join(app, 'Contents/MacOS', PUBLIC.product));
  console.log(`BEFORE ${marked} of ${files} in the unpacked app have the mark`);
  console.log(`BEFORE its program: ${program ? plain(program) : 'no mark'}`);
  console.log(`BEFORE the app's own folder: ${markOf(app) ? 'mark' : 'none'}`);
  need(marked > 0 && program, 'Nothing inside had a mark', NOT_TESTED);
}

/** A person presses Later here. No other notice is closed. */
async function closeLate(started, published) {
  const hours = ((Date.now() - published) / 3_600_000).toFixed(1);
  console.log(`BEFORE the list names ${to.version} since ${hours} hours`);
  if (!LATE.every((words) => started.shows(words, 5)))
    return console.log('SEEN no notice that offers the website');
  console.log(`SEEN notice: ${LATE.join(' | ').replaceAll('\\', '')}`);
  picture('notice');
  need(UPDATE_FEED === 'website', 'The updater reports a fault');
  need(Date.now() - published >= DAY, 'The updater reports a fault');
  const isGone = () => {
    if (!started.shows(LATE[1], 0)) return true;
    started.hands('press', '^Later$');
    return false;
  };
  need(await until(20, isGone), 'The notice does not go away', NOT_TESTED);
  // The app hears of the answer a moment after the notice has gone.
  await sleep(2000);
  picture('notice-closed');
}

/** The new version comes by itself. Any question of macOS ends this red. */
async function opensItself(old) {
  const pid = await until(300, () => {
    assertNoPrompt();
    const found = appNow();
    return found !== old && isInstalled() && found;
  });
  need(pid, 'The new version did not open by itself');
  const started = new Started(TARGET, pid);
  const hasWindow = () => {
    assertNoPrompt();
    return /^Windows: [1-9]/u.test(started.asked('windows') ?? '');
  };
  need(await until(90, hasWindow), 'It has no window');
  return started;
}

async function update() {
  console.log(`APP ${nameOf(from)}`);
  console.log(`BECOMES ${nameOf(to)}, offered by ${UPDATE_FEED}`);
  let started;
  let published;
  await step(`install public ${from.version}`, () => {
    assertFresh(TARGET);
    newKeychain();
    run('ditto', appOf(from.version), TARGET.app);
    need(versionNow() === from.version, 'Another version', NOT_TESTED);
    need(countIn(TARGET.app).marked === 0, 'It has a mark', NOT_TESTED);
  });
  await step('who offers the update', async () => {
    const folder = folderOf(to.version);
    const list = JSON.parse(readFileSync(join(folder, 'releases.json')));
    need(list.currentRelease === to.version, 'Another release', NOT_TESTED);
    published = Date.parse(list.releases[0].updateTo.pub_date);
    need(Number.isFinite(published), 'The list has no time', NOT_TESTED);
    const hosts = readFileSync('/etc/hosts', 'utf8');
    need(!hosts.includes('tuturuuu.com'), 'Another address', NOT_TESTED);
    if (UPDATE_FEED === 'this-mac')
      await up(to.version, folder, isFirst ? LISTS.older : LISTS.release);
  });
  const watcher = spawn(
    process.execPath,
    [import.meta.filename, 'watch', events],
    { stdio: 'ignore' }
  );
  process.on('exit', () => watcher.kill('SIGKILL'));
  await step(`first start of ${from.version}`, async () => {
    started = await openNew();
    await started.firstPage();
  });
  await step('the update is offered', async () => {
    const isReady = () => started.asked('item', ...MENU) === 'plain';
    const isOffered = await until(420, isReady);
    if (UPDATE_FEED === 'this-mac') note(traced());
    picture('offered');
    need(isOffered, 'The update was not offered');
    need(watcher.exitCode === null, 'Nobody watched', NOT_TESTED);
    need(versionNow() === from.version, 'Installed too early', NOT_TESTED);
  });
  await step('before the install, the download has the mark', lookBefore);
  await step('the notice of a version that is not new', () =>
    closeLate(started, published)
  );
  await step('the new version is installed and opens by itself', async () => {
    const old = started.pid;
    if (isFirst && started.shows(OFFER, 1))
      need(started.hands('press', '^Later$'), 'press Later', NOT_TESTED);
    need(started.hands('menu', ...MENU), MENU.join(' > '), NOT_TESTED);
    started = await opensItself(old);
  });
  await step('after the install, no file has the mark', () => {
    const { all, marked } = countIn(TARGET.app);
    console.log(`AFTER ${marked} of ${all} in the installed app have the mark`);
    need(marked === 0, 'The mark is still there');
  });
  await step('it is exactly the public app, and macOS takes it', () => {
    const wanted = appOf(to.version);
    need(readInfo(TARGET.app).CFBundleVersion === to.build, 'Another build');
    need(
      works('diff', '-r', '--no-dereference', TARGET.app, wanted),
      'Its files differ'
    );
    const check = ['codesign', '--verify', '--deep', '--strict', TARGET.app];
    need(works(...check), 'The signature');
    need(works('spctl', '--assess', '--type', 'execute', TARGET.app), 'macOS');
  });
  await step('its page opens, and macOS neither asks nor warns', async () => {
    // Version 1.1 has a question of its own before it opens data of 1.0.
    if (isFirst)
      need(
        started.shows(`${QUESTION}|${EMPTY_DAY}`, 90),
        'Its page did not come'
      );
    else await started.home();
    picture('new-version');
    need(!started.shows(PUT_THERE, 1), 'It runs from a read-only copy');
    const all = run('ps', '-axww', '-o', 'pid=,args=');
    need(!copyRunning(all, PUBLIC.product), 'macOS runs a read-only copy');
    need(appNow() === started.pid, 'It did not stay open');
    assertNoPrompt();
    console.log(`AFTER questions of macOS: ${prompts().length}`);
  });
  console.log(`PASS public ${from.version} became public ${to.version}`);
}

if (process.argv[2] === 'watch') await watch(process.argv[3]);
else {
  mkdirSync(PATHS.shown, { recursive: true });
  await update();
  // The watcher and the app may go on, and this Mac is thrown away.
  process.exit(0);
}
