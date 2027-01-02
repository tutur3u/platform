// Usage: place.mjs check | try, on a hosted Mac only. PLACE_CASE names the case.
// Shows where the signed release runs after a person has opened it from another
// place, that its chat starts there and that it can be updated. macOS starts an
// app with the mark of a download from a read-only copy, unless Finder has moved
// it.
// `download`: from Downloads, with no version in Applications. Afterwards it
//   takes the private successor as its next version.
// `marked`: from Applications, where it still has the mark.
// `same`: from Downloads, with the same version in Applications.
// `other`: from Downloads, with version 1.1.1 in Applications, which has to stay.
// `nightly`: from Applications, and it fetches Nightly through its own switch.
//   Only that Nightly opens there is tested, not its chat.
// The log is public: it gets the names of the steps, fixed words and how macOS was
// asked to open the app again, in numbers. Pictures and details are kept in the folder that `transport.mjs pictures` encrypts.
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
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
import { NOT_TESTED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { PRODUCT, readInfo } from '../desktop-nightly/app-info.mjs';
import { FEED, UPDATE } from '../desktop-nightly/release-files.mjs';
import { TEAM } from '../desktop-nightly/signature.mjs';
import { asked, traced, up } from './address.mjs';
import { isLookingAfter, logSince, readRestart } from './again-log.mjs';
import { openAsked } from './by-hand.mjs';
import { chooseNightly } from './channel-switch.mjs';
import { LISTS, OLDER, PUBLIC, RELEASE, SUCCESSOR } from './contract.mjs';
import { NIGHTLY } from './feed.mjs';
import { inspectRelease } from './inspect.mjs';
import {
  appNow,
  assertStopped,
  engineOf,
  need,
  openNew,
  shownBy,
  TARGET,
} from './made-up.mjs';
import { assertPublic } from './older.mjs';
import { copyRunning, isInstallingIn, markOfBrowser } from './proof.mjs';
import { assertFile, pathsIn } from './transport.mjs';

const { RUNNER_TEMP: temp, PLACE_CASE: name } = process.env;
const source = process.env.RELEASE_SOURCE_SHA;
const paths = pathsIn(temp);
const MARK = 'com.apple.quarantine';
const NAME = `${PRODUCT}.app`;
/** What everybody has until this release is public. */
const PREVIOUS = Object.keys(OLDER).at(-1);
const inspected = join(temp, 'inspected');
const next = join(temp, 'inspected-successor');
const candidate = join(inspected, 'zip', NAME);
const older = join(temp, 'older', UPDATE);
const olderApp = join(temp, 'older-app', NAME);
const downloaded = join(homedir(), 'Downloads', NAME);
const YES = '^Put There and Restart$';
const REFUSED = `^${PRODUCT} couldn’t be put in Applications$`;
const FIRST = '^Start on this Mac$';
const NEWEST = '^You have the newest version$';
const NO_CHATS = '^No chats yet$';
/** An engine that did not start, or that did not give the chats. */
const CHAT_FAILED =
  'chats couldn’t be read|AI isn’t ready yet. Please try again.';
const INSTALL = [PRODUCT, 'Updates', 'Install now'];

/** The signed files that the website already gives out but offers nobody. */
const OTHER = {
  version: '1.1.26123103',
  base: 'https://tuturuuu.com/desktop/nightly/1.1.26123103/',
  zip: 'Tuturuuu-Nightly-macos-arm64.zip',
  size: 182761917,
  sha256: 'e10af6f7495c4c58c0397f14a51be545599e94de57cc20bd138a88b29b557298',
};
const OTHER_NAME = 'Tuturuuu (Nightly)';
const OTHER_TARGET = {
  name: OTHER_NAME,
  app: join('/Applications', `${OTHER_NAME}.app`),
  program: join(
    '/Applications',
    `${OTHER_NAME}.app`,
    'Contents/MacOS',
    OTHER_NAME
  ),
  data: join(homedir(), 'Library/Application Support/Tuturuuu Nightly'),
};
const nightlyFolder = join(paths.release, NIGHTLY);
const nightlyApp = join(temp, 'nightly-app', `${OTHER_NAME}.app`);

const versionAt = (app) => {
  try {
    return readInfo(app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
const marked = (path) =>
  run('find', path, '-xattrname', MARK, '-print', '-quit').trim() !== '';
const same = (one, two) => works('diff', '-r', '--no-dereference', one, two);
/** Every file with its number on the disk, so a replaced one is another one. */
const filesOf = (path) =>
  run(
    ...['sh', '-c'],
    'find "$1" -exec stat -f "%i %z %m %Sp %N" {} + | shasum -a 256',
    ...['sh', path]
  );

async function check() {
  await step('signed release', () =>
    inspectRelease(paths.release, inspected, { ...RELEASE, source })
  );
  if (name === 'download')
    await step('signed successor', () =>
      inspectRelease(paths.successor, next, { ...SUCCESSOR, source })
    );
  if (name === 'other')
    await step('exact public version', () =>
      assertPublic(
        older,
        { ...OLDER[PREVIOUS], list: LISTS.release },
        join(temp, 'older-app')
      )
    );
  if (name === 'nightly')
    await step('signed Nightly', async () => {
      const zip = join(nightlyFolder, OTHER.zip);
      // Not earlier, because the release may hold nothing but its own files.
      mkdirSync(nightlyFolder);
      renameSync(join(temp, NIGHTLY, OTHER.zip), zip);
      await assertFile(zip, OTHER.sha256, OTHER.size);
      run('ditto', '-x', '-k', zip, join(temp, 'nightly-app'));
      const rule = `=anchor apple generic and certificate leaf[subject.OU] = "${TEAM}"`;
      run('codesign', '--verify', '--deep', '--strict', '-R', rule, nightlyApp);
      run('spctl', '--assess', '--type', 'execute', nightlyApp);
      need(versionAt(nightlyApp) === OTHER.version, 'Another Nightly');
      writeFileSync(
        join(nightlyFolder, 'latest.json'),
        JSON.stringify({
          version: OTHER.version,
          name: OTHER_NAME,
          app: 'com.tuturuuu.desktop.nightly',
          processor: 'arm64',
          macos: '13.0',
          files: {
            zip: { name: OTHER.zip, size: OTHER.size, sha256: OTHER.sha256 },
          },
        }),
        { flag: 'wx' }
      );
    });
}

/** As the browser and macOS leave an app that was in a zip. */
function mark(path) {
  const value = markOfBrowser(Date.now(), randomUUID());
  run('xattr', '-r', '-s', '-w', MARK, value, path);
  need(marked(path), 'The app has no mark', NOT_TESTED);
}
function download() {
  mkdirSync(join(homedir(), 'Downloads'), { recursive: true });
  need(!isThere(downloaded), 'It is there already', NOT_TESTED);
  run('ditto', '-x', '-k', join(paths.release, UPDATE), join(downloaded, '..'));
  mark(downloaded);
}

const programs = () => run('ps', '-axww', '-o', 'pid=,args=');
/** The start from the read-only copy that macOS has made. */
const findCopy = () => {
  const copy = copyRunning(programs(), PRODUCT);
  return copy && new Started({ ...TARGET, program: copy.program }, copy.pid);
};

/** Opens it as a double click does, and presses the button of the offer. */
async function putThere(path) {
  let copy;
  await step('macOS runs it from a temporary copy', async () => {
    copy = await openAsked(path, findCopy);
    note(copy.target.program);
  });
  await step('it offers to go to Applications', () => {
    need(copy.shows(YES, 60), 'It offers nothing');
    picture('offer');
    copy.pressed = Date.now();
    need(copy.hands('press', YES), 'press the button', NOT_TESTED);
  });
  return copy;
}

/**
 * A new person's chat. The engine of this very start answers with the version
 * and the format of this app, the app has accepted it, and the page is ready.
 */
async function assertChat(started, version) {
  await step(`the chat of ${version} is ready`, async () => {
    await engineOf(started, shownBy({ version, isNative: true }));
    need(started.shows(NO_CHATS, 60), 'The chat is not ready');
    need(started.hasOnly(NO_CHATS, CHAT_FAILED), 'The chat says an error');
    need(isThere(join(TARGET.data, 'Lumen/kept-data')), 'No engine was taken');
    assertNoPrompt();
    picture('chat');
  });
}

/** The app that now runs in Applications is the candidate without a mark. */
async function assertPlaced(copy) {
  let started;
  await step('it starts again from Applications', async () => {
    let isLookedAfter = false;
    const pid = await until(120, () => {
      if (copy.isRunning()) return null;
      isLookedAfter ||= isLookingAfter(programs(), TARGET.program);
      return appNow();
    });
    const log = logSince(copy.pressed);
    note(log);
    const { waited, requests, refused } = readRestart(log, copy.pid, PUBLIC.id);
    console.log(
      `macOS was asked after ${waited ?? 'unknown'} ms, ${requests} times, and ${refused} times it still counted the ended app`
    );
    need(pid, 'It did not start again');
    need(isLookedAfter, 'Nothing looked whether it started');
    const isOver = () => !isLookingAfter(programs(), TARGET.program);
    need(await until(15, isOver), 'The step of the restart goes on');
    need(!findCopy(), 'A temporary copy runs as well');
    const { since } = copy;
    started = Object.assign(new Started(TARGET, pid), { since });
  });
  await step('the app there is the signed one without a mark', () => {
    need(!marked(TARGET.app), 'It still has the mark');
    need(same(TARGET.app, candidate), 'Its files differ from the candidate');
    need(
      works('codesign', '--verify', '--deep', '--strict', TARGET.app),
      'The signature'
    );
    need(works('spctl', '--assess', '--type', 'execute', TARGET.app), 'macOS');
    need(
      !readdirSync('/Applications').some((one) => one.startsWith('.tuturuuu-')),
      'Something is left beside it'
    );
  });
  await step('its window opens and offers nothing more', async () => {
    need(started.shows(FIRST, 90), 'The first page did not come');
    need(started.hasOnly(FIRST, YES), 'It offers the same again');
    assertNoPrompt();
    await started.firstPage();
  });
  await assertChat(started, RELEASE.version);
  return started;
}

/** The public list names the version before, which is older. It has to offer nothing. */
async function assertNothingOlder(started) {
  await step(`the public list names ${PREVIOUS}`, async () => {
    const answer = await fetch(PUBLIC.releases + LISTS.release, {
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    const { currentRelease } = await answer.json();
    need(currentRelease === PREVIOUS, 'Another version is public', NOT_TESTED);
  });
  await step('its update menu finds nothing newer', () => {
    need(
      started.hands('menu', PRODUCT, 'Check for updates'),
      'Check for updates',
      NOT_TESTED
    );
    need(
      started.shows(NEWEST, 60),
      'It does not say that it is the newest version'
    );
    picture('newest');
    need(versionAt(TARGET.app) === RELEASE.version, 'Another version is there');
  });
}

async function updateThere(started) {
  await step('quit', async () => {
    await started.quit();
    await assertStopped('The app still runs');
  });
  await step('local address', () =>
    up(SUCCESSOR.version, paths.successor, LISTS.release)
  );
  let again;
  await step('it finds the next version', async () => {
    again = await openNew();
    const isReady = () => again.asked('item', ...INSTALL) === 'plain';
    const isOffered = await until(300, isReady);
    note(traced());
    need(isOffered, 'The update was not offered');
    need(asked(FEED) > 0 && asked(UPDATE) > 0, 'It came from elsewhere');
  });
  await step('the next version takes its place', async () => {
    const old = again.pid;
    need(again.hands('menu', ...INSTALL), 'Install now', NOT_TESTED);
    const pid = await until(300, () => {
      const found = appNow();
      const isBusy = isInstallingIn(run('launchctl', 'list'), PUBLIC.id);
      return (
        found !== old &&
        !isBusy &&
        versionAt(TARGET.app) === SUCCESSOR.version &&
        found
      );
    });
    need(pid, 'The next version did not start');
    need(same(TARGET.app, join(next, 'zip', NAME)), 'Its files differ');
    need(!marked(TARGET.app), 'It has the mark');
    const updated = new Started(TARGET, pid);
    await updated.home();
  });
}

const CASES = {
  async download() {
    await step('downloaded, with nothing in Applications', download);
    const started = await assertPlaced(await putThere(downloaded));
    await assertNothingOlder(started);
    await updateThere(started);
  },
  async marked() {
    await step('in Applications with the mark', () => {
      run('ditto', candidate, TARGET.app);
      mark(TARGET.app);
    });
    const started = await assertPlaced(await putThere(TARGET.app));
    await assertNothingOlder(started);
  },
  async same() {
    let before;
    await step('downloaded, with the same version in Applications', () => {
      run('ditto', candidate, TARGET.app);
      before = filesOf(TARGET.app);
      download();
    });
    const started = await assertPlaced(await putThere(downloaded));
    await step('the app that was there was not replaced', () =>
      need(filesOf(TARGET.app) === before, 'Its files were changed')
    );
    await assertNothingOlder(started);
  },
  async other() {
    let before;
    await step(`downloaded, with ${PREVIOUS} in Applications`, () => {
      run('ditto', olderApp, TARGET.app);
      before = filesOf(TARGET.app);
      download();
    });
    const copy = await putThere(downloaded);
    await step(`it says no and leaves ${PREVIOUS} as it is`, async () => {
      need(copy.shows(REFUSED, 60), 'It does not say that it could not');
      picture('refused');
      need(filesOf(TARGET.app) === before, 'The files there were changed');
      need(same(TARGET.app, olderApp), 'The app there is another one');
      need(copy.isRunning() && !appNow(), 'Another app started');
      need(copy.hands('press', '^OK$'), 'press OK', NOT_TESTED);
      await copy.quit();
    });
    let started;
    await step(`${PREVIOUS} still opens`, async () => {
      started = await openNew();
      await started.firstPage();
    });
    await assertChat(started, PREVIOUS);
  },
  async nightly() {
    let started;
    await step('in Applications as after its update', async () => {
      run('ditto', candidate, TARGET.app);
      started = await openNew();
      await started.firstPage();
    });
    await assertChat(started, RELEASE.version);
    await step('quit', async () => {
      await started.quit();
      await assertStopped('The app still runs');
    });
    await step('local address', () =>
      up(RELEASE.version, paths.release, LISTS.release)
    );
    await step('Nightly is chosen in Settings', async () => {
      started = await openNew();
      await started.home();
      await chooseNightly(started);
      need(started.hands('press', '^Open$'), 'press Open', NOT_TESTED);
    });
    await step('the switch opens Nightly, its chat is not tested', async () => {
      const pid = await until(300, () => {
        const line = programs()
          .split('\n')
          .find((one) => one.trimEnd().endsWith(` ${OTHER_TARGET.program}`));
        return line && Number(line.trim().split(' ')[0]);
      });
      note(traced());
      need(pid, 'Nightly did not start');
      need(!marked(OTHER_TARGET.app), 'It has the mark');
      need(same(OTHER_TARGET.app, nightlyApp), 'Its files differ');
      const other = new Started(OTHER_TARGET, pid);
      need(other.shows(FIRST, 90), 'The first page did not come');
      need(other.hasOnly(FIRST, YES), 'It runs from a temporary copy');
      assertNoPrompt();
      picture('nightly');
      await other.quit();
    });
    await step('Stable stayed as it was', () => {
      need(started.isRunning(), 'Stable ended');
      need(same(TARGET.app, candidate), 'The files of Stable were changed');
    });
  },
};

async function tryCase() {
  await step('a fresh Mac', () => {
    assertFresh(TARGET);
    newKeychain();
  });
  await CASES[name]();
}

const modes = { check, try: tryCase };
const mode = process.argv[2];
setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'This took too long');
    }),
  18 * 60_000
).unref();
await step('mode', () => {
  if (!Object.hasOwn(modes, mode ?? '') || !Object.hasOwn(CASES, name ?? ''))
    throw new Stop(NOT_TESTED, 'There is no such part');
  mkdirSync(PATHS.shown, { recursive: true });
  rmSync(PATHS.word, { force: true });
});
await modes[mode]();
await sleep(100);
console.log(`PASS ${mode} ${name}`);
process.exit(0);
