// One fresh hosted Mac per case, after desktop-stable/use.mjs check.
// The workflow must always run address.mjs down and desktop-idle/remove.mjs.
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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
import { NOT_TESTED } from '../desktop-canary/signed-use/words.mjs';
import { PRODUCT, readInfo } from '../desktop-nightly/app-info.mjs';
import { FEED, UPDATE } from '../desktop-nightly/release-files.mjs';
import { assertSignatures, TEAM } from '../desktop-nightly/signature.mjs';
import { asked, traced, up } from '../desktop-stable/address.mjs';
import { olderFrom, PUBLIC, requestFrom } from '../desktop-stable/contract.mjs';
import { OTHER_LIST } from '../desktop-stable/feed.mjs';
import {
  appNow,
  need,
  NEWER,
  openNew,
  sessionNow,
  TARGET,
} from '../desktop-stable/made-up.mjs';
import { isInstallingIn } from '../desktop-stable/proof.mjs';
import { assertProvenance } from '../desktop-stable/release-source.mjs';
import { pathsIn } from '../desktop-stable/transport.mjs';
import { checkChat, findingsOf, LABELS } from './visibility.mjs';
import { chatOf } from './chat.mjs';
import { deleteFirst, isUnasked, lostData } from './deleted.mjs';
import {
  HOLD_MS,
  matches,
  observe,
  QUIET_MS,
  quiet,
  restarted,
  stayed,
  supports,
} from './proof.mjs';

const env = process.env;
const temp = env.RUNNER_TEMP;
const paths = pathsIn(temp);
const which = env.IDLE_CASE;
/** Nothing holds the restart back. */
const isFree = ['clean', 'deleted'].includes(which);
const now = () => performance.now();
const { field } = NEWER;
const draft = 'Buy rice on Friday';
const menu = [PRODUCT, 'Updates'];
const item = (app, name) => app.asked('item', ...menu, name);
const ready = (app) => item(app, 'Install now') === 'plain';
const info = () => readInfo(TARGET.app);
const possible = (ok, reason) => need(ok, reason, NOT_TESTED);
const stage = (name, action) => step(name, action, { isSecret: true });

// Read only elapsed seconds, never keys, coordinates or clipboard contents.
// Combined session events include the keyboard and mouse used by hands.
function idleSeconds() {
  const seconds = run(
    '/usr/bin/osascript',
    '-l',
    'JavaScript',
    '-e',
    "ObjC.import('CoreGraphics'); $.CGEventSourceSecondsSinceLastEventType(0, 4294967295)"
  ).trim();
  possible(seconds.length > 0, 'Missing Mac idle clock');
  return Number(seconds);
}

function noInput(ms) {
  possible(quiet(idleSeconds(), ms), 'No proof of uninterrupted idle time');
}

function feed() {
  const isWhole = asked(FEED) > 0 && asked(UPDATE) > 0;
  const isOther = asked(OTHER_LIST) > 0;
  // Fixed words, names of files, counts and types of questions.
  if (!isWhole || isOther) console.log(traced());
  need(isWhole, 'Incomplete local download');
  need(!isOther, 'Wrong update list');
}

const inspected = (folder) => join(temp, folder, 'zip', `${PRODUCT}.app`);

async function exact(expected, folder) {
  const installed = info();
  need(matches(installed, expected), 'Wrong installed version or build');
  assertProvenance(installed, env.RELEASE_SOURCE_SHA);
  need(
    works('diff', '-r', '--no-dereference', TARGET.app, inspected(folder)),
    'Installed files differ from the inspected app'
  );
  need(
    works('codesign', '--verify', '--deep', '--strict', TARGET.app),
    'Signature'
  );
  await assertSignatures(TARGET.app, TEAM);
  need(
    works('spctl', '--assess', '--type', 'execute', TARGET.app),
    'Gatekeeper'
  );
}

function original(app) {
  need(stayed(app.pid, appNow(), info()), 'The original app or build changed');
}

function armed(app) {
  const choice = JSON.parse(
    readFileSync(join(TARGET.data, 'updates.json'), 'utf8')
  );
  need(choice.auto === true && choice.when === 'idle', 'Idle choice not saved');
  need(item(app, 'Update automatically') === 'marked', 'Automatic updates off');
  need(
    item(app, 'When idle') === 'marked' && ready(app),
    'Idle update not ready'
  );
}

const composerName = 'Ask a question';
// Bound even an unresponsive accessibility request to the same five seconds.
const composer = (app, expected) =>
  app.askedWithin(5000, 'composer', '5', composerName, expected) === 'composer';

let observations;
/** What the case with a deleted project has made. */
let made;

async function engineOf(app) {
  const session = await until(120, () => sessionNow(app, NEWER));
  possible(session, 'The signed engine of this start is missing');
  return session;
}

/** A start of its own, so that nobody has asked anything since the next one. */
async function deleteTheFirst() {
  const before = await openNew();
  await before.firstPage();
  made = await deleteFirst(await engineOf(before));
  possible(made, 'The first project could not be deleted');
  await before.quit();
}

async function page(app, preparing = false) {
  possible(app.hands('front'), 'The app lost focus');
  try {
    observations = await checkChat({
      preparing,
      previous: observations,
      now,
      sleep,
      read: (timeout) =>
        JSON.parse(
          timeout === undefined
            ? app.asked('chat', composerName, ...LABELS)
            : app.askedWithin(timeout, 'chat', composerName, ...LABELS)
        ),
      log: (message, detail) => console.log(message, JSON.stringify(detail)),
      picture: () => picture('chat-accessibility'),
      probe: {
        click: () => {
          assertNoPrompt();
          return app.hands('click', field);
        },
        focus: (expected) => composer(app, expected),
        type: () => run(PATHS.hands, 'type', 'x'),
        clear: () => run(PATHS.hands, 'key', '51'),
      },
    });
    if (preparing)
      console.log(
        'Chat input verified',
        JSON.stringify(findingsOf(observations))
      );
  } catch {
    possible(false, 'Chat is obscured or the input proof is incomplete');
  }
  assertNoPrompt();
}

async function prepare(app) {
  if (made) await app.home();
  else await app.firstPage();
  const isReady = await until(300, () => ready(app));
  if (!isReady) console.log(traced());
  need(isReady, 'No ready update');
  feed();
  original(app);
  need(item(app, 'On next quit') === 'marked', 'Unexpected starting choice');
  // Start on this Mac never opens a web app. Leave the initial Settings
  // overlay before going directly to the private chat. Go > Chat would open the
  // team chat of the website, which needs an account.
  if (app.shows('^' + NEWER.settings[0][0] + '$', 0))
    possible(app.hands('press', '^Close$'), 'Cannot leave Settings');
  if (app.shows('^Version 1\\.1\\.99 is ready$', 1))
    possible(app.hands('press', '^Later$'), 'Cannot hide the notice');
  possible(app.hands('menu', ...NEWER.menu), 'Cannot open the private chat');
  possible(app.shows(field, 60), 'Missing composer');
  await page(app, true);
  return chatOf(app, made?.project);
}

async function arm(app) {
  await page(app);
  possible(app.hands('click', field), 'Cannot focus Chat');
  // A real input in this view resets the same activity clock in every case.
  // AX menu actions alone are not guaranteed to count as keyboard activity.
  const since = now();
  if (which === 'draft') {
    run(PATHS.hands, 'type', draft);
    possible(
      app.hands('focus', '5', `^${draft}$`),
      'Draft not in the composer'
    );
  } else run(PATHS.hands, 'key', '124');
  if (isFree && !composer(app, '')) {
    console.log('Chat proof failed', 'clearing');
    possible(false, 'Clean composer is not empty');
  }
  const idle = idleSeconds();
  possible(idle >= 0 && idle < 10, 'Mac did not register the last input');
  possible(app.hands('menu', ...menu, 'When idle'), 'Cannot select When idle');
  need(
    await until(5, () => item(app, 'When idle') === 'marked'),
    'The idle choice is missing'
  );
  armed(app);
  original(app);
  return since;
}

async function protect(app, chat, answer) {
  const sample = async () => {
    original(app);
    armed(app);
    await page(app);
    if (answer) await answer.check();
    else {
      need(app.hands('focus', '0', `^${draft}$`), 'Draft missing from Chat');
      await chat.empty();
    }
  };
  await observe(sample, now, sleep);
  noInput(HOLD_MS);
  original(app);
  feed();
}

async function control(app, since, successor) {
  const began = Date.now();
  if (made)
    possible(
      await isUnasked(await engineOf(app), made),
      'The first project is not deleted, or something was asked'
    );
  const gone = await until(125, () => !app.isRunning());
  need(gone && now() - since >= QUIET_MS, 'Missing or premature idle exit');
  noInput(QUIET_MS);
  const pid = await until(300, () => {
    const current = appNow();
    if (!current || current === app.pid) return false;
    const list = run('launchctl', 'list');
    possible(list.includes('Label'), 'Missing installer list');
    const installing = isInstallingIn(list, PUBLIC.id);
    return restarted(app.pid, current, info(), installing) && current;
  });
  need(pid, 'The successor did not start');
  await exact(successor, 'inspected');
  const next = Object.assign(new Started(TARGET, pid), { since: began });
  await next.home();
  need(next.isRunning() && appNow() === pid, 'The new app did not stay open');
  feed();
  if (!made) return;
  const lost = await lostData(await engineOf(next), made);
  need(!lost, lost);
}

setTimeout(() => {
  void stage('trial deadline', () => possible(false, 'Time expired'));
}, 26 * 60_000).unref();

let app;
let successor;
let chat;
await stage('signed installation and local feed', async () => {
  possible(supports(env), 'Unsupported case or source');
  const from = olderFrom(env);
  successor = requestFrom({ ...env, RELEASE_PART: 'successor' });
  possible(from.isRelease && !isThere(PATHS.word), 'Unexpected trial state');
  for (const [folder, expected] of [
    ['inspected-release', from],
    ['inspected', successor],
  ]) {
    const checked = readInfo(inspected(folder));
    possible(matches(checked, expected), 'Missing inspected app');
    assertProvenance(checked, env.RELEASE_SOURCE_SHA);
  }
  mkdirSync(PATHS.shown, { recursive: true });
  note(`idle ${which}`);
  assertFresh(TARGET);
  possible(!isThere(PATHS.keychain), 'Existing test keychain');
  writeFileSync(join(PATHS.root, 'idle-owner'), env.GITHUB_RUN_ID, {
    flag: 'wx',
  });
  newKeychain();
  run('ditto', '-x', '-k', join(paths.release, UPDATE), '/Applications');
  await exact(from, 'inspected-release');
  if (which === 'deleted') await deleteTheFirst();
  await up(successor.version, paths.successor, from.list);
});
await stage('ready update and empty private chat', async () => {
  app = await openNew();
  chat = await prepare(app);
});
await stage('automatic idle update', async () => {
  const answer = which === 'answer' ? await chat.begin() : null;
  let released = false;
  try {
    const since = await arm(app);
    if (isFree) return await control(app, since, successor);
    await protect(app, chat, answer);
    if (answer) {
      // Keep the next idle tick from racing the final saved-turn read.
      possible(
        app.hands('menu', ...menu, 'On next quit'),
        'Cannot leave idle mode'
      );
      need(
        await until(5, () => item(app, 'On next quit') === 'marked'),
        'Choice did not change'
      );
      await answer.check();
      released = true;
      await answer.finish();
      original(app);
    }
  } finally {
    if (answer && !released) await answer.release();
  }
});
// Only a repeat reads this, and puts it into its receipt.
appendFileSync(
  env.GITHUB_OUTPUT,
  `${which}=${JSON.stringify(findingsOf(observations))}\n`
);
console.log(`PASS idle ${which}`);
process.exit(0);
