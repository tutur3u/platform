// Usage: chat-check.mjs prepare | try | update, on a hosted Mac only.
// Opens a signed app on a Mac that never had it and goes to its chat, as a new
// person does. The chat has to come: its page says that there are no chats yet,
// the engine of this app has answered, and it has the contract and the format
// that the app was built for. Then a question gets the answer of a made-up model,
// and after a new start both are still there. Every entry is made up.
// CHECK_APP names the app, CHECK_ZIP its file and ZIP_SHA256 its sum. With
// OLDER_ZIP and OLDER_SHA256, that signed version was used here before, and the
// new one takes its place. That is no test of the updater.
// `update` is one: the older version is installed and has a made-up task, and it
// has to replace itself with CHECK_ZIP from the public website. UPDATE_BY says
// how: `menu` presses Install now, and `quit` only quits, as most people do. Then
// the task and the chat have to be there.
// A made-up key has to be found as well: one that the older version saved, after
// the new one is in its place, and one that the new version saved, after a new
// start. Then both are removed, and have to stay gone after one more start.
// No app starts unless the preparation has ended well: a keychain made for this
// run opens with its password and keeps an entry, and macOS asks nothing.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  assertFresh,
  assertNoPrompt,
  isThere,
  newKeychain,
  note,
  PATHS,
  picture,
  run,
  Started,
  step,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { EMPTY_DAY } from '../desktop-canary/signed-use/steps.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { ENGINE } from './contents.mjs';
import { createKeyCheck, NEWER_KEY, OLDER_KEY } from './key-check.mjs';
import { addRecord, answersFromIt, call } from './lumen-use.mjs';
import { wayOf, withOwnEngine } from './older-engine.mjs';
import {
  APPS,
  chatIn,
  FAILED,
  fitsNote,
  hasContract,
  isInstallingIn,
  noteIn,
  stateOf,
  titleWords,
} from './chat-state.mjs';

const {
  RUNNER_TEMP: temp,
  CHECK_APP,
  CHECK_ZIP,
  ZIP_SHA256,
  OLDER_ZIP,
  OLDER_SHA256,
  CHECK_VERSION,
  UPDATE_BY,
} = process.env;
const { name, folder, id } = APPS[CHECK_APP];
const TARGET = {
  name,
  app: join('/Applications', `${name}.app`),
  program: join('/Applications', `${name}.app`, 'Contents/MacOS', name),
  data: join(homedir(), 'Library/Application Support', folder),
};
const LUMEN = join(TARGET.data, 'Lumen');
const marker = join(temp, 'prepared');
const keys = createKeyCheck({
  keychain: PATHS.keychain,
  security: (...args) => run('security', ...args),
});
const NONE = '^No chats yet$';
/** What `answersFromIt` asks, and what its made-up model says. */
const QUESTION = 'How much rice is in stock?';
const ANSWER = '^We have 12 kilos of rice\\.';
const TASK = 'Buy rice';
const RETURN = '36';
const INSTALL = [name, 'Updates', 'Install now'];
/** An app says this where its updater can't do its work, and an older one sooner. */
const LATE = 'couldn’t install it by itself';
const need = (isDone, what, word = RED) => {
  if (!isDone) throw new Stop(word, what);
};

function assertSum(zip, expected) {
  const sum = createHash('sha256').update(readFileSync(zip)).digest('hex');
  need(sum === expected, 'Another file');
}
/** Puts a signed app where a person has it, in the place of an older one. */
function install(zip) {
  rmSync(TARGET.app, { force: true, recursive: true });
  run('ditto', '-x', '-k', zip, '/Applications');
  run('codesign', '--verify', '--deep', '--strict', TARGET.app);
  run('spctl', '--assess', '--type', 'execute', TARGET.app);
}

async function prepare() {
  await step('the signed app that was named', () => {
    assertSum(CHECK_ZIP, ZIP_SHA256);
    if (OLDER_ZIP) assertSum(OLDER_ZIP, OLDER_SHA256);
  });
  await step('a fresh Mac', () => assertFresh(TARGET));
  await step('a keychain that opens with its password', () => {
    newKeychain();
    run('security', 'lock-keychain', PATHS.keychain);
    run('security', 'unlock-keychain', '-p', 'made-up', PATHS.keychain);
    run(
      ...['security', 'add-generic-password', '-a', 'check', '-s', 'check'],
      ...['-w', 'made-up', PATHS.keychain]
    );
    keys.assertFresh();
    assertNoPrompt(NOT_TESTED);
  });
  await step('in Applications', () => install(OLDER_ZIP || CHECK_ZIP));
  writeFileSync(marker, ZIP_SHA256, { flag: 'wx' });
}

/** The running engine and what it says about itself, or null while it doesn't answer. */
async function engineNow() {
  try {
    const read = (file) => readFileSync(join(LUMEN, 'data', file), 'utf8');
    const { pid, port } = JSON.parse(read('lumen.pid'));
    const session = {
      pid,
      origin: `http://127.0.0.1:${port}`,
      secret: read('session-token').trim(),
    };
    const { status, value } = await call(session, 'GET', 'meta');
    return status === 200 && value ? { session, said: value } : null;
  } catch {
    return null;
  }
}

/** The app offers its lock once, over everything else. */
function closeOffer(started) {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
}
/** The archive of the app that is installed now, as text. */
const archive = () =>
  readFileSync(join(TARGET.app, 'Contents/Resources/app.asar'), 'latin1');
/** Opens the chat and returns what its page says: `ready`, `failed` or null. */
async function openChat(started, sign) {
  closeOffer(started);
  const item = chatIn(archive());
  need(item, 'The name of the chat', NOT_TESTED);
  need(started.hands('menu', 'Go', item), 'The menu', NOT_TESTED);
  const state = await until(150, () =>
    stateOf(started.shows(sign, 0), started.shows(FAILED, 0))
  );
  picture('chat');
  assertNoPrompt();
  return state;
}
async function assertChat(started, sign) {
  const state = await openChat(started, sign);
  need(state, 'The chat says nothing', NOT_TESTED);
  need(state === 'ready', 'The chat could not start');
  // One look at the whole page.
  need(started.hasOnly(sign, FAILED), 'It says both');
  need(started.shows('^Ask a question$', 5), 'Nobody can ask anything');
  // The app writes this file only after its engine was found to be the right one.
  need(isThere(join(LUMEN, 'kept-data')), 'The engine was not accepted');
}
async function assertEngine() {
  const engine = await until(20, engineNow);
  need(engine, 'The engine does not answer');
  const app = archive();
  const needsContract = hasContract(CHECK_APP, app);
  need(
    fitsNote(noteIn(app), engine.said, needsContract),
    'Built for another engine'
  );
  return engine.session;
}
/**
 * A key that the older version has saved, and in words how. What goes wrong here
 * says nothing about the new version.
 */
async function olderKey(started) {
  let kept;
  await beforeUpdate(async () => {
    const state = await openChat(started, NONE);
    need(state, 'Its chat says nothing');
    const way = wayOf(versionNow(), state);
    if (state === 'ready') {
      const engine = await until(20, engineNow);
      need(engine, 'The engine of the older version does not answer');
      kept = await keys.save(engine.session, OLDER_KEY);
    } else {
      // Away from the chat, so the app doesn't start its engine once more.
      await openTasks(started);
      const program = join(TARGET.app, ENGINE);
      const isRunning = () =>
        run('ps', '-axww', '-o', 'args=').includes(program);
      need(await until(20, () => !isRunning()), 'Its engine still runs');
      const place = { program, folder: LUMEN, home: homedir() };
      kept = await withOwnEngine(place, (session) =>
        keys.save(session, OLDER_KEY)
      );
    }
    assertNoPrompt();
    say(`The key of the older version was saved ${way}.`);
  });
  return kept;
}
/** A fixed sentence, for the public log and the summary of the run. */
function say(line) {
  console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${line}\n`);
}

async function quit(started) {
  closeOffer(started);
  await started.quit();
}

async function tryIt() {
  let started;
  await step('the preparation ended well', () => {
    need(existsSync(marker), 'It is not prepared', NOT_TESTED);
    need(!isThere(LUMEN), 'The chat was here before', NOT_TESTED);
  });
  await step('the first start comes to Home', async () => {
    started = await Started.open(TARGET);
    await started.firstPage();
  });
  let kept;
  if (OLDER_ZIP) {
    await step('the older version was used before, and has a key', async () => {
      kept = await olderKey(started);
      await quit(started);
    });
    await step('the new version starts in its place', async () => {
      install(CHECK_ZIP);
      started = await Started.open(TARGET);
      await started.home();
    });
  }
  await useChat(started, kept);
}

/**
 * From the first look at the chat to the last quit. `older` is what the version
 * before has saved, where there was one.
 */
async function useChat(started, older) {
  await step('the chat is ready', () => assertChat(started, NONE));
  let session;
  await step('the engine is the one that the app was built for', async () => {
    session = await assertEngine();
  });
  if (older)
    await step('the key of the older version is found', async () => {
      await keys.find(session, older);
      assertNoPrompt();
    });
  let title;
  await step('a question gets its answer', async () => {
    need((await addRecord(session)).list, 'The record', NOT_TESTED);
    need((await answersFromIt(session)).passed, 'The chat got no answer');
    const { value: chats } = await call(session, 'GET', 'chat');
    need(chats?.length === 1, 'The chat is not in the list');
    title = titleWords(chats[0].title || QUESTION);
  });
  let newer;
  await step('a key is saved', async () => {
    newer = await keys.save(session, NEWER_KEY);
    assertNoPrompt();
  });
  await step('the chat is still there after a new start', async () => {
    await quit(started);
    started = await Started.open(TARGET);
    await started.home();
    await assertChat(started, title);
    session = await assertEngine();
    need(started.hands('press', title), 'press the chat', NOT_TESTED);
    need(started.shows(ANSWER, 30), 'The answer is not shown');
    picture('answer');
  });
  await step('every saved key is found after a new start', async () => {
    for (const one of [older, newer]) if (one) await keys.find(session, one);
    assertNoPrompt();
  });
  const removed = [];
  await step('every saved key is removed', async () => {
    for (const one of [older, newer])
      if (one) removed.push(await keys.remove(session, one));
    assertNoPrompt();
  });
  await step('the removed keys are gone after a new start', async () => {
    await quit(started);
    started = await Started.open(TARGET);
    await started.home();
    await assertChat(started, title);
    session = await assertEngine();
    for (const one of removed) await keys.gone(session, one);
    assertNoPrompt();
    const all = OLDER_ZIP ? [OLDER_KEY, NEWER_KEY] : [NEWER_KEY];
    const each = (what) => all.map((provider) => `${what} ${provider}`);
    keys.assertRan(
      ...(OLDER_ZIP ? [`save ${OLDER_KEY}`, `find ${OLDER_KEY}`] : []),
      ...[`save ${NEWER_KEY}`, ...each('find')],
      ...[...each('remove'), ...each('gone')]
    );
  });
  await step('quit', () => quit(started));
}

const versionNow = () => {
  try {
    const list = join(TARGET.app, 'Contents/Info.plist');
    const key = 'CFBundleShortVersionString';
    return run('plutil', '-extract', key, 'raw', '-o', '-', list).trim();
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
/** The app that runs from Applications, however it was started. */
const pidNow = () => {
  const line = run('ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .find((one) => one.trimEnd().endsWith(` ${TARGET.program}`));
  return line ? Number(line.trim().split(' ')[0]) : null;
};
/** The offer of the website, and the notice of the new version behind it. */
async function closeLate(started) {
  if (!started.shows(LATE, 5)) return;
  note('It offered the website as well');
  picture('offers-the-website');
  const isGone = () => {
    if (!started.shows(LATE, 0)) return true;
    started.hands('press', '^Later$');
    return false;
  };
  need(await until(20, isGone), 'The offer does not go away', NOT_TESTED);
}

/** macOS has put the new version there, and its installer has ended. */
const isInstalled = () =>
  versionNow() === CHECK_VERSION &&
  !isInstallingIn(run('launchctl', 'list'), id);

async function openTasks(started) {
  closeOffer(started);
  need(started.hands('menu', 'Go', 'Tasks'), 'Go > Tasks', NOT_TESTED);
  need(started.shows('^New list$', 30), 'Tasks did not open');
  // Home has a field with the same name.
  const isAway = () => !started.shows(EMPTY_DAY, 0);
  need(await until(10, isAway), 'Home did not go away');
}
async function addTask(started) {
  await openTasks(started);
  need(started.hands('click', '^Add a task$'), 'Add a task');
  run(PATHS.hands, 'type', TASK);
  need(started.shows(`^${TASK}$`, 5), 'It was not typed');
  run(PATHS.hands, 'key', RETURN);
  need(started.shows(`^${TASK}$`), 'The task was not added');
  picture('task');
}

const BY = {
  async menu(started) {
    closeOffer(started);
    need(started.hands('menu', ...INSTALL), 'Install now', NOT_TESTED);
    const pid = await until(300, () => {
      const found = pidNow();
      return found !== started.pid && isInstalled() && found;
    });
    need(pid, 'The new version did not start');
    return new Started(TARGET, pid);
  },
  async quit(started) {
    await quit(started);
    need(await until(300, isInstalled), 'The new version was not installed');
    need(!pidNow(), 'It started without being asked');
    return Started.open(TARGET);
  },
};

/** What fails before the update says nothing about the new version. */
async function beforeUpdate(action) {
  try {
    await action();
  } catch (error) {
    throw error instanceof Stop ? new Stop(NOT_TESTED, error.message) : error;
  }
}

async function update() {
  let started;
  const fresh = join(temp, 'fresh');
  await step('the preparation ended well', () => {
    need(existsSync(marker), 'It is not prepared', NOT_TESTED);
    need(OLDER_ZIP && Object.hasOwn(BY, UPDATE_BY), 'Which way', NOT_TESTED);
    mkdirSync(fresh);
    run('ditto', '-x', '-k', CHECK_ZIP, fresh);
  });
  await step('the older version starts', () =>
    beforeUpdate(async () => {
      need(versionNow() !== CHECK_VERSION, 'It is not the older');
      started = await Started.open(TARGET);
      await started.firstPage();
    })
  );
  // First, because what the app says about it covers the page.
  await step('it finds the new version by itself', async () => {
    const isReady = () => started.asked('item', ...INSTALL) === 'plain';
    need(await until(420, isReady), 'The update was not ready');
    picture('ready');
    await closeLate(started);
    need(versionNow() !== CHECK_VERSION, 'It was installed too early');
  });
  await step('it has a task', () => beforeUpdate(() => addTask(started)));
  let kept;
  await step('it has a key', async () => {
    kept = await olderKey(started);
    need(versionNow() !== CHECK_VERSION, 'It was installed too early');
  });
  await step(`the new version takes its place: ${UPDATE_BY}`, async () => {
    started = await BY[UPDATE_BY](started);
  });
  await step('the installed app is the public one', () => {
    const app = join(fresh, `${name}.app`);
    need(works('diff', '-r', '--no-dereference', app, TARGET.app), 'Files');
    const marks = ['-xattrname', 'com.apple.quarantine', '-print', '-quit'];
    need(!run('find', TARGET.app, ...marks).trim(), 'It has the mark');
    const isSigned = ['--verify', '--deep', '--strict', TARGET.app];
    need(works('codesign', ...isSigned), 'The signature');
    const isAllowed = ['--assess', '--type', 'execute', TARGET.app];
    need(works('spctl', ...isAllowed), 'macOS refuses it');
  });
  await step('the task is still there', async () => {
    await started.home();
    await openTasks(started);
    need(started.shows(`^${TASK}$`, 30), 'The task is gone');
    picture('task-after-update');
  });
  await useChat(started, kept);
}

const modes = { prepare, try: tryIt, update };
const mode = process.argv[2];
if (!Object.hasOwn(modes, mode ?? ''))
  throw new Error('prepare, try or update');
const minutes = mode === 'update' ? 25 : 14;
setTimeout(() => process.exit(1), minutes * 60_000).unref();
mkdirSync(PATHS.shown, { recursive: true });
await modes[mode]();
console.log(`PASS ${mode} ${CHECK_APP}`);
process.exit(0);
