// Usage: use.mjs check | upgrade | offline | back, on a hosted Mac only.
// A `way` behind the version goes to deleted-trial.mjs instead of `upgrade`.
// `check` reads the signed files. `upgrade` installs the version UPDATE_FROM,
// uses it as a person does and puts the next one in its place. Version 1.0.0 is
// replaced from the disk image, because that is how people get the release. The
// updater of 1.0.3 does it at the quit, that of 1.1.1 and of the release with
// "Install now".
// `offline` starts that one without a network. `back` takes the planner to its
// copy for the older version and puts that version there again, which has to
// open everything still. Version 1.0 reads no form, and 1.1.1 no subtask. The
// steps back to 1.1.1 are those of the download page, in the same order, after
// the case that its last step helps with: 1.1.1 was installed without the copy.
// The next version is the release, or its private successor when the release
// itself updates. Every entry is made up.
// The log is public: it gets the names of the steps and fixed words. Pictures
// and details are kept in the folder that `transport.mjs pictures` encrypts.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  assertOff,
  connectionOff,
  isThere,
  letNetworkBack,
  networkReturned,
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
import { CHECKSUMS, FEED, UPDATE } from '../desktop-nightly/release-files.mjs';
import { assertSignatures, TEAM } from '../desktop-nightly/signature.mjs';
import { planDesktop } from '../lumen-packs/desktop.stable.mjs';
import { asked, traced, up } from './address.mjs';
import { dragFrom, openDragged } from './by-hand.mjs';
import { DELETED, olderFrom, PUBLIC, requestFrom } from './contract.mjs';
import { deletedTrial } from './deleted-trial.mjs';
import { engine } from './engine.mjs';
import { inspectRelease, sha256 } from './inspect.mjs';
import { checkApp, readApp } from './licence-check.mjs';
import { OTHER_LIST } from './feed.mjs';
import { isInstallingIn, finishRecovery, offerState } from './proof.mjs';
import {
  addKey,
  assertRemovedKey,
  assertSavedKey,
  addForm,
  addSlides,
  addSubtask,
  appNow,
  askFirst,
  assertAsksFirst,
  assertKept,
  assertNoSubtask,
  assertShown,
  assertSettingsFirst,
  assertStopped,
  declineOffer,
  fill,
  FORM_ROW,
  forms,
  libraryNow,
  need,
  NEWER,
  NO_FORMS,
  openNew,
  removeKey,
  shownBy,
  TARGET,
} from './made-up.mjs';
import { assertPublic } from './older.mjs';
import { sumsOf } from './sums.mjs';
import { pathsIn } from './transport.mjs';

const temp = process.env.RUNNER_TEMP;
const paths = pathsIn(temp);
const from = olderFrom(process.env);
const part = from.isRelease ? 'successor' : 'release';
/** What the older version becomes. */
const request = requestFrom({ ...process.env, RELEASE_PART: part });
const inspected = join(temp, 'inspected');
/** The app in the image has no ticket of its own, so the two are not the same. */
const candidate = join(
  inspected,
  from.byHand ? 'image' : 'zip',
  `${PRODUCT}.app`
);
const older = from.isRelease
  ? join(paths.release, UPDATE)
  : join(temp, 'older', UPDATE);
/** What the older version shows, and which engine it has. */
const OLDER = shownBy(from);
/** The numbers of the made-up entries, for the start without a network. */
const kept = join(PATHS.root, 'entries.json');
/** This file says that the person has answered the question. */
const answered = join(TARGET.data, 'read-1.1');
/** It can be chosen once macOS has the update and has found it to be ours. */
const MENU = from.isNative
  ? [PRODUCT, 'Updates', 'Install now']
  : [PRODUCT, 'Restart to Update'];
/**
 * The app names the newest copy that version 1.0 can open. Of the others, only
 * the one from before the subtask has the slides, which 1.0 cannot read.
 */
const COPY = from.isNative
  ? '^Use the copy last changed .* · Requires a newer version than 1\\.0$'
  : '^Use the copy last changed .* · Newest copy for 1\\.0$';
const OFFER = '^An update is ready$';
const TOO_NEW = '^Your planner needs a newer Tuturuuu$';
const QUESTION = '^Before you use this new version$';
const MINUTES = { check: 12, upgrade: 26, offline: 6, back: 17 };

const versionNow = () => {
  try {
    return readInfo(TARGET.app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
/** The part of macOS that puts the update in its place. */
const isInstalling = () => isInstallingIn(run('launchctl', 'list'), PUBLIC.id);
const isInstalled = () => versionNow() === request.version && !isInstalling();

/** The new app is exactly the candidate, and macOS takes it as ours. */
async function assertCandidate() {
  const info = readInfo(TARGET.app);
  need(info.CFBundleShortVersionString === request.version, 'The version');
  need(info.CFBundleVersion === request.build, 'The build');
  need(
    works('diff', '-r', '--no-dereference', TARGET.app, candidate),
    'The installed files differ from the candidate'
  );
  need(
    works('codesign', '--verify', '--deep', '--strict', TARGET.app),
    'The signature'
  );
  need(works('spctl', '--assess', '--type', 'execute', TARGET.app), 'macOS');
  // With this mark, macOS runs a copy that cannot be updated again. When Finder
  // has copied the app it does not, and `openDragged` looks at that.
  need(
    from.byHand ||
      !run('xattr', TARGET.app).split('\n').includes('com.apple.quarantine'),
    'The app is in quarantine'
  );
}

async function check() {
  if (from.isRelease) {
    const release = requestFrom({ ...process.env, RELEASE_PART: 'release' });
    await step('signed release', () =>
      inspectRelease(paths.release, join(temp, 'inspected-release'), release)
    );
  } else
    await step('exact public version', () =>
      assertPublic(older, from, join(temp, 'older-app'))
    );
  await step('signed files', () =>
    inspectRelease(paths[part], inspected, request)
  );
  // The publication asks the same once more. By then the release is signed.
  await step('licences and library sources', () =>
    checkApp(readApp(candidate, engine.sha256))
  );
  await step('files as the publication reads them', () =>
    planDesktop(
      paths.release,
      sha256(readFileSync(join(paths.release, CHECKSUMS)))
    )
  );
  if (!from.isRelease)
    await step('sums for an approval to publish', async () => {
      for (const line of await sumsOf(paths.release, inspected))
        console.log(line);
    });
}

async function installOlder() {
  rmSync(TARGET.app, { force: true, recursive: true });
  run('ditto', '-x', '-k', older, '/Applications');
  need(versionNow() === from.version, 'The older version', NOT_TESTED);
  need(
    readInfo(TARGET.app).CFBundleVersion === from.build,
    'The older build',
    NOT_TESTED
  );
  await assertSignatures(TARGET.app, TEAM);
}

/** The new version has to ask before it opens data of version 1.0. */
async function answerQuestion(started, before) {
  await step('quit at the question', async () => {
    need(started.shows(QUESTION, 60), 'The question did not come');
    picture('question');
    assertNoPrompt();
    need(!isThere(answered), 'It counts as answered already');
    // The last look was before this version had ever started.
    need(libraryNow() === before, 'The library was changed at the start');
    need(started.hands('press', '^Quit$'), 'press Quit', NOT_TESTED);
    await started.assertGone();
    await assertStopped('Quit left something running');
    need(libraryNow() === before, 'The library was changed before the answer');
    need(!isThere(answered), 'Quit counts as an answer');
  });
  let again;
  await step('go on', async () => {
    again = await openNew();
    need(again.shows(QUESTION, 60), 'The question did not come again');
    need(again.hands('press', '^Go on$'), 'press Go on', NOT_TESTED);
    await again.home();
    need(isThere(answered), 'The answer was not kept');
  });
  return again;
}

async function restarted(started) {
  await started.quit();
  await assertStopped('The app or its engine still runs');
  const again = await openNew();
  await again.home();
  return again;
}

/** The new version with what the older one had, and its first new entry. */
async function lookAfter(started, entries) {
  await step('no to the offer of the lock', () => declineOffer(started));
  await step(
    'Lumen uses the signed engine and reads the retained entries',
    async () => {
      await assertKept(started, entries, NEWER);
      picture('entries-after');
      assertNoPrompt();
    }
  );
  await step('chat, memory and project on the page', () =>
    assertShown(started, entries)
  );
  if (!from.isNative)
    await step('something that version 1.0 cannot open', async () => {
      await addForm(started);
      picture('form');
    });
  await step('text in slides after a real click', async () => {
    await addSlides(started);
    picture('slides');
  });
  // The last change, so the copy from before it has everything else.
  if (from.isNative)
    await step('something that version 1.1.1 cannot open', async () => {
      await addSubtask(started);
      picture('subtask');
    });
  let slot;
  await step('a new key is saved', async () => {
    slot = await addKey(started, `sk-made-up-${randomUUID()}`, NEWER);
  });
  await step('the new key after a restart', async () => {
    started = await restarted(started);
    await assertSavedKey(started, slot, NEWER);
  });
  let others;
  await step('the new key is removed', async () => {
    others = await removeKey(started, slot, NEWER);
  });
  await step('it is still gone after a restart', async () => {
    started = await restarted(started);
    const { active } = entries.key;
    await assertRemovedKey(started, slot, others, NEWER, active);
  });
  await step('quit', () => started.quit());
}

/** People get the release from the website and put it there themselves. */
async function replaceByHand(old, entries) {
  await step(`${from.version} offers nothing and stays`, async () => {
    let answer;
    try {
      answer = run(
        'swift',
        join(import.meta.dirname, 'menu.swift'),
        String(old.pid),
        ...MENU
      ).trim();
    } catch {
      answer = null;
    }
    const offered = offerState(answer);
    need(offered !== null, 'The update menu could not be read', NOT_TESTED);
    need(offered === false, 'It offers an update');
    await old.quit();
    await assertStopped('The older app or its engine still runs');
    need(versionNow() === from.version, 'Another version is there');
  });
  const before = libraryNow();
  await step('replaced from the disk image', async () => {
    await dragFrom(paths[part]);
    await assertStopped('Nobody asked for a new start');
    need(libraryNow() === before, 'The library was changed meanwhile');
  });
  await step('installed files', assertCandidate);
  let started;
  await step('first start of the new version', async () => {
    started = await openDragged();
  });
  started = await answerQuestion(started, before);
  await step('Settings first with 1.0.0 data', () =>
    assertSettingsFirst(started, NEWER)
  );
  await lookAfter(started, entries);
}

async function upgrade() {
  if (from.way)
    return deletedTrial(from.way, {
      from: {
        version: from.version,
        app: join(temp, 'older-app', `${PRODUCT}.app`),
        words: OLDER,
      },
      to: { version: request.version, app: candidate, words: NEWER },
      release: [request.version, paths[part], from.list],
      opening: DELETED.opening,
    });
  let started;
  let entries;
  await step(`install ${from.version}`, async () => {
    assertFresh(TARGET);
    newKeychain();
    await installOlder();
  });
  if (!from.byHand)
    await step('local address', () =>
      up(request.version, paths[part], from.list)
    );
  await step(`first start of ${from.version}`, async () => {
    started = await openNew();
    await started.firstPage();
  });
  if (from.isNative)
    await step('Settings first with an empty profile', () =>
      assertSettingsFirst(started, OLDER)
    );
  await step('made-up entries', async () => {
    entries = await fill(started, `sk-made-up-${randomUUID()}`, OLDER);
    writeFileSync(kept, JSON.stringify(entries));
    picture('entries-before');
  });
  if (from.byHand) return replaceByHand(started, entries);
  await step(`${from.version} finds the update`, async () => {
    const isReady = () => started.asked('item', ...MENU) === 'plain';
    const isOffered = await until(300, isReady);
    note(traced());
    need(isOffered, 'The update was not offered');
    picture('offered');
    // Both came whole from here, and nobody asked for the other list.
    need(asked(FEED) > 0 && asked(UPDATE) > 0, 'It came from elsewhere');
    need(asked(OTHER_LIST) === 0, 'It reads the list of other versions');
    need(versionNow() === from.version, 'It was installed too early');
  });
  let before;
  if (from.isNative)
    await step('install now', async () => {
      const old = started.pid;
      const since = Date.now();
      need(started.hands('menu', ...MENU), 'Install now', NOT_TESTED);
      need(
        await until(60, () => !started.isRunning()),
        'The older app did not end'
      );
      const pid = await until(300, () => {
        const found = appNow();
        return found !== old && isInstalled() && found;
      });
      need(pid, 'The new app did not start');
      started = Object.assign(new Started(TARGET, pid), { since });
    });
  else
    await step('installed at the quit', async () => {
      if (started.shows(OFFER, 1))
        need(started.hands('press', '^Later$'), 'press Later', NOT_TESTED);
      await started.quit();
      await assertStopped('The older app or its engine still runs');
      before = libraryNow();
      need(await until(300, isInstalled), 'It was not installed');
      await sleep(3000);
      await assertStopped('Nobody asked for a new start');
      need(libraryNow() === before, 'The library was changed meanwhile');
    });
  await step('installed files', assertCandidate);
  if (from.isNative)
    await step('no question', async () => {
      await started.home();
      need(
        started.hasOnly('^Nothing planned today', QUESTION),
        'It asks about data of 1.0'
      );
    });
  else {
    await step('first start of the new version', async () => {
      started = await openNew();
    });
    started = await answerQuestion(started, before);
  }
  await lookAfter(started, entries);
}

async function offline() {
  let started;
  const entries = JSON.parse(readFileSync(kept, 'utf8'));
  await step('new app without the local address', () => {
    need(
      !readFileSync('/etc/hosts', 'utf8').includes('tuturuuu.com'),
      'The address is still there',
      NOT_TESTED
    );
    need(versionNow() === request.version, 'Another version', NOT_TESTED);
  });
  let recovery;
  await step('network off', async () => {
    recovery = await connectionOff();
  });
  await step('start without a network', async () => {
    started = await openNew();
    await started.home();
    need(
      started.hasOnly('^Nothing planned today', QUESTION),
      'The question came again'
    );
  });
  await step('entries without a network', async () => {
    await assertKept(started, entries, NEWER);
    picture('entries-without-a-network');
    assertNoPrompt();
  });
  // The last one that reads anything, so all before it was without a network.
  await step('network still off', assertOff);
  await step('quit without a network', () => started.quit());
  await step('offline recovery finished before rollback', async () => {
    await assertStopped('The app did not quit offline');
    letNetworkBack();
    need(
      await finishRecovery(recovery),
      'Network recovery did not finish cleanly',
      NOT_TESTED
    );
    need(await networkReturned(), 'The network did not come back', NOT_TESTED);
  });
}

/** Version 1.1.1 cannot open the subtask, says so and changes nothing. */
async function withoutTheCopy(started) {
  await started.quit();
  await assertStopped('The new app or its engine still runs');
  await installOlder();
  const old = await openNew();
  need(old.shows(TOO_NEW, 60), 'It does not say that it needs a newer version');
  picture('needs-newer');
  return newAgain(old);
}

/** The new version in the place of the older one, which still runs. */
async function newAgain(old) {
  await old.quit();
  await assertStopped('The older app or its engine still runs');
  rmSync(TARGET.app, { force: true, recursive: true });
  run('ditto', candidate, TARGET.app);
  await assertCandidate();
  const again = await openNew();
  await again.home();
  return again;
}

/** For somebody who does not want the new version after all. */
async function back() {
  let started;
  const entries = JSON.parse(readFileSync(kept, 'utf8'));
  await step('start the new version once more', async () => {
    need(!from.isRelease, 'Nobody goes back to the release here', NOT_TESTED);
    need(versionNow() === request.version, 'Another version', NOT_TESTED);
    started = await openNew();
    await started.home();
    if (from.isNative) return;
    await forms(started);
    need(started.shows(FORM_ROW), 'The form is lost');
  });
  if (from.isNative) {
    await step('updates ask first', () => askFirst(started));
    await step(`${from.version} without the copy`, async () => {
      started = await withoutTheCopy(started);
    });
  }
  await step(`go back to the copy for ${from.version}`, async () => {
    const press = (words) =>
      need(started.hands('press', words), `press ${words}`, NOT_TESTED);
    need(
      started.hands('menu', 'File', 'Go back to a copy…'),
      'File > Go back to a copy…',
      NOT_TESTED
    );
    need(started.shows(COPY, 30), 'There is no copy for the older version');
    picture('copies');
    press(COPY);
    await started.home();
    if (from.isNative) await assertNoSubtask(started);
    else {
      await forms(started);
      // Its button is there before the list, so only an empty list says enough.
      need(started.shows(NO_FORMS, 30), 'The list of forms is not empty');
      need(started.hasOnly(NO_FORMS, FORM_ROW), 'The form is still there');
    }
    await assertKept(started, entries, NEWER);
    picture('copy-in-the-new-version');
    await started.quit();
    await assertStopped('The new app or its engine still runs');
  });
  await step(`install ${from.version} again`, installOlder);
  await step(`start ${from.version} again`, async () => {
    started = await openNew();
    await started.home();
  });
  await step('entries in the older version', async () => {
    await assertKept(started, entries, OLDER);
    if (from.isNative) assertAsksFirst('It updates without a question');
    picture('entries-back');
    assertNoPrompt();
  });
  // The last steps, because all before them need this key.
  if (from.isNative) {
    const { active } = entries.key;
    let others;
    await step(`the key of ${from.version} is removed`, async () => {
      started = await newAgain(started);
      others = await removeKey(started, active, NEWER);
    });
    await step('that key is still gone after a restart', async () => {
      started = await restarted(started);
      await assertRemovedKey(started, active, others, NEWER);
    });
  }
  await step('quit', () => started.quit());
}

const modes = { check, upgrade, offline, back };
const mode = process.argv[2];
setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'This took too long');
    }),
  (MINUTES[mode] ?? 1) * 60_000
).unref();
await step('mode', () => {
  if (!Object.hasOwn(modes, mode ?? ''))
    throw new Stop(NOT_TESTED, 'There is no such part');
  mkdirSync(PATHS.shown, { recursive: true });
  rmSync(PATHS.word, { force: true });
});
await modes[mode]();
await sleep(100);
console.log(`PASS ${mode}`);
process.exit(0);
