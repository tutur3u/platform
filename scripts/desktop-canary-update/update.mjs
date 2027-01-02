// Usage: update.mjs update|control|exchange, on a hosted Mac only.
// Installs the older signed Canary, writes made-up entries, replaces it by hand
// with the newer one (two renames, the old one is kept) and reads the entries.
// A made-up key that the older app saved has to be found by the newer one, and one
// that the newer app saved, after a new start. Then it removes both, and they have
// to stay gone after one more start.
// `update` then writes once more and puts the older app back. `control` moves
// the data folder away at the update, and that has to be noticed. `exchange` lets
// the exchange program do it: exchange.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  CANARY,
  newKeychain,
  note,
  PATHS,
  picture,
  run,
  Started,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { tileWords } from '../desktop-canary/signed-use/steps.mjs';
import {
  GREEN,
  NOT_TESTED,
  RED,
  Stop,
} from '../desktop-canary/signed-use/words.mjs';
import { readInfo } from '../desktop-canary/verify/app-info.mjs';
import { CHAT, OLDER_CHAT } from '../desktop-nightly/chat-state.mjs';
import {
  createKeyCheck,
  NEWER_KEY,
  OLDER_KEY,
} from '../desktop-nightly/key-check.mjs';
import { call } from '../desktop-nightly/lumen-use.mjs';
import { exchange } from './exchange.mjs';
import { isGone, judgeControl, judgeUpdate, ofTheApp } from './look.mjs';
import { step, updated } from './report.mjs';
import { MADE_UP, only, row, SCREEN } from './screen.mjs';

const LIVE = CANARY.app;
const work = join(PATHS.root, 'swap');
const [NEXT, OLD, NEW_KEPT, DATA_COPY, DATA_LATER, DATA_GONE] = [
  'NEXT.app',
  'OLD.app',
  'NEW.app',
  'data-copy',
  'data-later',
  'data-gone',
].map((name) => join(work, name));
const staged = (side) => join(PATHS.root, `${side}-app`, `${CANARY.name}.app`);
const LOST = `“${SCREEN.start.text}” is back: the entries are gone`;
const MINUTES = { update: 14, control: 14, exchange: 27 };
const keys = createKeyCheck({
  keychain: PATHS.keychain,
  security: (...args) => run('security', ...args),
});

// The test could not do something of its own.
const could = (isDone, what) => {
  if (!isDone) throw new Stop(NOT_TESTED, what);
};
// The app did not do what it has to.
const must = (isDone, what) => {
  if (!isDone) throw new Stop(RED, what);
};

const build = {};
/** Which app is in place, by its build number and code hash. */
function identity(app) {
  run('codesign', '--verify', '--deep', '--strict', app);
  const said = spawnSync('codesign', ['-d', '-vvv', app], { encoding: 'utf8' });
  const hash = /^CDHash=(.+)$/mu.exec(said.stderr ?? '')?.[1];
  could(hash, 'the code hash could not be read');
  return `${readInfo(app).TuturuuuBuild} ${hash}`;
}
function assertLive(side) {
  must(
    identity(LIVE) === build[side],
    `another app is in place than the ${side} one (it may have replaced itself)`
  );
}

const processes = () => {
  const list = run('ps', '-axww', '-o', 'pid=,args=');
  could(list.includes(String(process.pid)), 'the processes could not be read');
  return list;
};
/** The app, its engine and the update helper, wherever they run from. */
async function assertClosed() {
  const isGone = await until(
    20,
    () => !ofTheApp(processes(), CANARY.name).length
  );
  must(isGone, 'the app, its engine or a helper still runs after Quit');
}
/** Nothing may run from an app that was set aside. */
function assertNoOtherCopy() {
  const other = [NEXT, OLD, NEW_KEPT];
  must(
    !ofTheApp(processes(), CANARY.name).some((args) =>
      other.some((app) => args.includes(`${app}/`))
    ),
    'a copy that was set aside is running'
  );
}
function move(from, to) {
  could(!existsSync(to), 'a place for a rename is taken');
  could(statSync(join(to, '..')).dev === statSync(from).dev, 'another volume');
  renameSync(from, to);
}
function sums(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const value = entry.isSymbolicLink()
        ? readlinkSync(path)
        : createHash('sha256').update(readFileSync(path)).digest('hex');
      return `${relative(root, path)} ${value}`;
    })
    .sort()
    .join('\n');
}

/** The app offers its lock once, after a minute. */
function closeOffer(started) {
  if (started.shows(only('notNow'), 0)) started.hands('press', only('notNow'));
}
const press = (started, key) => {
  closeOffer(started);
  could(started.hands('press', only(key)), `press “${SCREEN[key].text}”`);
};
const click = (started, pattern, what) => {
  closeOffer(started);
  could(started.hands('click', pattern), `click “${what}”`);
};
const find = (started, key, seconds = 20) =>
  could(
    started.shows(only(key), seconds),
    `did not find “${SCREEN[key].text}”`
  );
function type(started, text) {
  could(started.hands('front'), 'the app is not in front');
  run(PATHS.hands, 'type', text);
}
const RETURN = '36';

async function saved(started) {
  await sleep(3000);
  must(started.shows(only('saved'), 10), `“${SCREEN.saved.text}” did not come`);
}
const menu = (started, key) =>
  could(
    started.hands('menu', SCREEN.go.text, SCREEN[key].text),
    `menu “${SCREEN.go.text}” > “${SCREEN[key].text}”`
  );
async function openTasks(started) {
  menu(started, 'tasks');
  find(started, 'newList', 30);
  await sleep(1000);
}
async function openApp(started, key) {
  closeOffer(started);
  menu(started, 'apps');
  await sleep(1000);
  click(started, only('findApp'), SCREEN.findApp.text);
  type(started, SCREEN[key].text);
  await sleep(1000);
  click(started, tileWords(SCREEN[key].text), SCREEN[key].text);
  find(started, key === 'docs' ? 'newDocument' : 'newForm', 30);
}

async function addTask(started, task) {
  await openTasks(started);
  click(started, only('addTask'), SCREEN.addTask.text);
  type(started, task);
  could(started.shows(`^${task}$`, 5), `did not find the typed “${task}”`);
  run(PATHS.hands, 'key', RETURN);
  await sleep(2000);
  must(started.shows(`^${task}$`, 10), `the task “${task}” was not added`);
}
async function writeNote(started) {
  await openApp(started, 'docs');
  press(started, 'newDocument');
  await sleep(800);
  click(started, only('title'), SCREEN.title.text);
  type(started, MADE_UP.noteTitle);
  await sleep(800);
  click(started, only('documentText'), SCREEN.documentText.text);
  type(started, MADE_UP.noteText);
  await saved(started);
}
async function writeForm(started) {
  await openApp(started, 'forms');
  press(started, 'newForm');
  await sleep(800);
  click(started, only('formTitle'), SCREEN.formTitle.text);
  type(started, MADE_UP.formTitle);
  await sleep(800);
  click(started, only('description'), SCREEN.description.text);
  type(started, MADE_UP.formText);
  await saved(started);
}

/** After the first start: Home, or the first page when the data is not found. */
async function arrive(started) {
  const either = `${only('start')}|${only('addTask')}|${only('nothingToday')}|${only('whatsNew')}`;
  const seen = started.asked('wait', '60', either);
  assertNoPrompt();
  // The words were seen on the first start, so now it is the app.
  must(seen !== null, 'neither Home nor the first page came');
  // It opens by itself after an update, a moment after Home.
  await sleep(5000);
  must(!started.shows(only('start'), 0), LOST);
  if (started.shows(only('whatsNew'), 0)) press(started, 'close');
  // Home is there behind the first page too, so that one has to be missing.
  const home = `${only('addTask')}|${only('nothingToday')}`;
  must(started.hasOnly(home, only('start')), LOST);
  assertNoPrompt();
}

/** The entries that are not there. A page that can't be read ends the test. */
async function lookFor(started, tasks) {
  const missing = [];
  await openTasks(started);
  for (const task of tasks)
    if (isGone(started, only('newList'), `^${task}$`))
      missing.push(`task “${task}”`);
  for (const [app, marker, what, title, text] of [
    ['docs', 'newDocument', 'note', MADE_UP.noteTitle, MADE_UP.noteText],
    ['forms', 'newForm', 'form', MADE_UP.formTitle, MADE_UP.formText],
  ]) {
    await openApp(started, app);
    if (isGone(started, only(marker), row(title))) {
      missing.push(`${what} “${title}”`, `${what} text “${text}”`);
      continue;
    }
    closeOffer(started);
    could(started.hands('press', row(title)), `press “${title}”`);
    if (isGone(started, only(marker), `^${text}$`))
      missing.push(`${what} text “${text}”`);
  }
  assertNoPrompt();
  picture('entries');
  return missing;
}
const readAll = async (started, tasks) =>
  judgeUpdate(await lookFor(started, tasks));
/** Every name that `lookFor` can give for these tasks. */
const all = (tasks) => [
  ...tasks.map((task) => `task “${task}”`),
  `note “${MADE_UP.noteTitle}”`,
  `note text “${MADE_UP.noteText}”`,
  `form “${MADE_UP.formTitle}”`,
  `form text “${MADE_UP.formText}”`,
];

/** One start: the right app before and after it, and no question of macOS. */
async function session(side, action) {
  assertLive(side);
  const started = await Started.open(CANARY);
  await sleep(3000);
  assertNoPrompt();
  assertNoOtherCopy();
  assertLive(side);
  const result = await action(started);
  assertNoPrompt();
  closeOffer(started);
  await started.quit();
  await assertClosed();
  assertLive(side);
  return result;
}

/** The engine that the running app has started, or null while it doesn't answer. */
async function engineNow() {
  try {
    const data = join(CANARY.data, 'Lumen/data');
    const read = (file) => readFileSync(join(data, file), 'utf8');
    const { pid, port } = JSON.parse(read('lumen.pid'));
    const secret = read('session-token').trim();
    const engine = { pid, origin: `http://127.0.0.1:${port}`, secret };
    const { status } = await call(engine, 'GET', 'meta');
    return status === 200 ? engine : null;
  } catch {
    return null;
  }
}
/** Opens the chat, which starts the engine. An older app has it by another name. */
async function engineOf(started) {
  closeOffer(started);
  could(
    [CHAT, OLDER_CHAT].some((name) =>
      started.hands('menu', SCREEN.go.text, name)
    ),
    'the chat is not in the menu'
  );
  must(started.shows(only('ask'), 60), 'the chat did not open');
  const engine = await until(30, engineNow);
  must(engine, 'the engine of the chat does not answer');
  return engine;
}
/** One start of the app in which something is done with its keys. */
const withEngine = (side, action) =>
  session(side, async (started) => {
    await arrive(started);
    await action(await engineOf(started));
  });

async function replace() {
  await assertClosed();
  move(LIVE, OLD);
  move(NEXT, LIVE);
  assertLive('after');
  must(identity(OLD) === build.before, 'the older app was not kept as it was');
}

async function prepare() {
  await step('install the older app', () => {
    assertFresh(CANARY);
    newKeychain();
    keys.assertFresh();
    mkdirSync(work, { recursive: true });
    for (const side of ['before', 'after']) {
      must(
        works('spctl', '--assess', '--type', 'execute', staged(side)),
        `macOS refuses the ${side} app`
      );
      must(
        works('xcrun', 'stapler', 'validate', staged(side)),
        `the ${side} app has no ticket`
      );
      build[side] = identity(staged(side));
    }
    run('ditto', staged('before'), LIVE);
    renameSync(staged('after'), NEXT);
    assertLive('before');
  });
  await step('older app: first start and entries', () =>
    session('before', async (started) => {
      await started.firstPage();
      await addTask(started, MADE_UP.task);
      await writeNote(started);
      await writeForm(started);
      picture('written');
      assertNoPrompt();
    })
  );
  await step('older app: opens again with all entries', () =>
    session('before', async (started) => {
      await arrive(started);
      await readAll(started, [MADE_UP.task]);
    })
  );
}

async function update() {
  let older;
  let newer;
  await step('older app: saves a key', () =>
    withEngine('before', async (engine) => {
      older = await keys.save(engine, OLDER_KEY);
    })
  );
  await step('copy of the data', () => {
    run('ditto', CANARY.data, DATA_COPY);
    could(sums(DATA_COPY) === sums(CANARY.data), 'the copy differs');
  });
  await step('replace by the newer app', replace);
  updated();
  await step('newer app: no question, all entries', () =>
    session('after', async (started) => {
      await arrive(started);
      await readAll(started, [MADE_UP.task]);
    })
  );
  await step('newer app: finds the key of the older app, and saves one', () =>
    withEngine('after', async (engine) => {
      await keys.find(engine, older);
      newer = await keys.save(engine, NEWER_KEY);
    })
  );
  const removed = [];
  await step(
    'newer app: finds both keys after a new start, and removes them',
    () =>
      withEngine('after', async (engine) => {
        await keys.find(engine, older);
        await keys.find(engine, newer);
        for (const one of [older, newer])
          removed.push(await keys.remove(engine, one));
      })
  );
  await step('newer app: both keys are gone after a new start', () =>
    withEngine('after', async (engine) => {
      for (const one of removed) await keys.gone(engine, one);
      keys.assertRan(
        ...[`save ${OLDER_KEY}`, `find ${OLDER_KEY}`, `save ${NEWER_KEY}`],
        ...[`find ${OLDER_KEY}`, `find ${NEWER_KEY}`],
        ...[`remove ${OLDER_KEY}`, `remove ${NEWER_KEY}`],
        ...[`gone ${OLDER_KEY}`, `gone ${NEWER_KEY}`]
      );
    })
  );
  await step('newer app: one more entry', () =>
    session('after', async (started) => {
      await arrive(started);
      await addTask(started, MADE_UP.laterTask);
      assertNoPrompt();
    })
  );
  await step('newer app: opens again with all entries', () =>
    session('after', async (started) => {
      await arrive(started);
      await readAll(started, [MADE_UP.task, MADE_UP.laterTask]);
    })
  );
  await step('way back: put the older app back', async () => {
    await assertClosed();
    run('ditto', CANARY.data, DATA_LATER);
    could(sums(DATA_LATER) === sums(CANARY.data), 'the copy differs');
    move(LIVE, NEW_KEPT);
    move(OLD, LIVE);
    assertLive('before');
  });
  // Red only when something from before the update is missing. What the newer
  // app wrote may be lost here; the log says which, for the way-back note.
  await step('way back: the older app shows what was written before', () =>
    session('before', async (started) => {
      await arrive(started);
      await readAll(started, [MADE_UP.task]);
      await openTasks(started);
      const isThere = !isGone(
        started,
        only('newList'),
        `^${MADE_UP.laterTask}$`
      );
      const said = `way back: “${MADE_UP.laterTask}”, written with the newer app, is ${isThere ? 'still there' : 'lost'}`;
      note(said);
      console.log(said);
      picture('way-back');
    })
  );
  return GREEN;
}

/**
 * The same update, proven good first. Then the data folder is moved away, and
 * the same look has to find exactly these entries missing.
 */
async function control() {
  await step('replace by the newer app', replace);
  updated();
  await step('newer app: all entries before the control', () =>
    session('after', async (started) => {
      await arrive(started);
      await readAll(started, [MADE_UP.task]);
    })
  );
  await step('move the data folder away', async () => {
    await assertClosed();
    move(CANARY.data, DATA_GONE);
  });
  let word;
  await step('the missing data is noticed', () =>
    session('after', async (started) => {
      // Without data the app begins anew. From there the pages can be read.
      await started.firstPage();
      const missing = await lookFor(started, [MADE_UP.task]);
      word = judgeControl(missing, all([MADE_UP.task]));
      picture('loss-seen');
    })
  );
  return word;
}

const part = process.argv[2];
setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'this took too long');
    }),
  (MINUTES[part] ?? 1) * 60_000
).unref();
could(Object.hasOwn(MINUTES, part ?? ''), 'there is no such part');
await prepare();
const PARTS = {
  update,
  control,
  exchange: () =>
    exchange({
      ...{ arrive, assertClosed, assertLive },
      next: NEXT,
      older: staged('before'),
      readAll: (started) => readAll(started, [MADE_UP.task]),
    }),
};
const word = await PARTS[part]();
writeFileSync(PATHS.word, word);
console.log('PASS end');
process.exit(0);
