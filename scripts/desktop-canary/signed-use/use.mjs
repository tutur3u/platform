// Usage: use.mjs PART, on a hosted Mac only.
// Uses the signed app as a person does, with made-up entries. For the apps the
// network is off before the first start. The last text is typed right before
// Command-Q, sooner than the app saves by itself. The control does the same in
// Forms and kills the app instead, so there the last text has to be missing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  assertOff,
  CANARY,
  connectionOff,
  newKeychain,
  note,
  PATHS,
  picture,
  run,
  runWith,
  Started,
  step,
  works,
} from './mac.mjs';
import { APPS } from './steps.mjs';
import { GREEN, LOSS_SEEN, NOT_TESTED, RED, ROUNDS, Stop } from './words.mjs';

const KEYS = { escape: ['53'], end: ['125', 'cmd'] };
/** The app saves one second after the last change. */
const GAP_MS = 300;
const MOST_MS = 900;
const MINUTES = 7;

const need = (isDone, word, what) => {
  if (!isDone) throw new Stop(word, what);
};

/** The app offers its lock once, after a minute. Its buttons are its own. */
function closeOffer(started) {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
}

/** `see` is about the app. The others are about our own reading and pressing. */
const VERBS = {
  press: (started, words) =>
    need(started.hands('press', words), NOT_TESTED, `press ${words}`),
  click: (started, words) =>
    need(started.hands('click', words), NOT_TESTED, `click ${words}`),
  at: (started, ...where) =>
    need(started.hands('at', ...where), NOT_TESTED, `at ${where.join()}`),
  spot: (started, ...where) =>
    need(started.hands('spot', ...where), NOT_TESTED, `spot ${where.join()}`),
  wait: (started, words) =>
    need(started.shows(words), NOT_TESTED, `wait ${words}`),
  focus: (started, words) =>
    need(started.hands('focus', '5', words), NOT_TESTED, `focus ${words}`),
  see: (started, words) => need(started.shows(words, 20), RED, `see ${words}`),
  type(started, text) {
    need(started.hands('front'), NOT_TESTED, 'The app is not in front');
    run(PATHS.hands, 'type', text);
  },
  key(started, name) {
    need(started.hands('front'), NOT_TESTED, 'The app is not in front');
    run(PATHS.hands, 'key', ...KEYS[name]);
  },
  pause: () => sleep(1500),
  /** The words may still be there from before, so the app gets time first. */
  async saved(started) {
    await sleep(3000);
    need(started.shows('^Saved on this Mac$'), NOT_TESTED, 'saved');
  },
  unfold(started, words, button) {
    if (!started.shows(words, 3)) started.hands('press', button);
  },
  async copied(started, ...texts) {
    runWith('', 'pbcopy');
    need(started.hands('front'), NOT_TESTED, 'The app is not in front');
    for (const key of ['0', '8']) {
      run(PATHS.hands, 'key', key, 'cmd');
      await sleep(800);
    }
    const copy = run('pbpaste');
    // A question about the clipboard would be ours, not the app's.
    assertNoPrompt(NOT_TESTED);
    note(`copy of the board: ${copy.length} characters`);
    need(copy.includes('excalidraw'), NOT_TESTED, 'The board gave no copy');
    for (const text of texts) need(copy.includes(text), RED, `see ${text}`);
  },
};
async function follow(started, steps) {
  for (const [verb, ...words] of steps) {
    closeOffer(started);
    await VERBS[verb](started, ...words);
    // Pages move a little after a press.
    await sleep(400);
  }
}

async function openPart(started, { tile, isOpen }) {
  closeOffer(started);
  need(started.hands('menu', 'Go', 'Apps'), NOT_TESTED, 'Go > Apps');
  await sleep(1000);
  need(started.hands('press', tile), NOT_TESTED, `press ${tile}`);
  need(started.shows(isOpen, 30), RED, 'The app did not open');
  assertNoPrompt();
}

async function install() {
  await step('signature', () => {
    need(
      works('spctl', '--assess', '--type', 'execute', CANARY.app),
      RED,
      'macOS refuses the app'
    );
    need(
      works('xcrun', 'stapler', 'validate', CANARY.app),
      RED,
      'The app has no ticket'
    );
  });
  await step('first start', async () => {
    const started = await Started.open(CANARY);
    await started.firstPage();
    await started.quit();
  });
  await step('second start', async () => {
    const started = await Started.open(CANARY);
    await started.home();
    // Home is there behind the first page too, so that one has to be missing.
    need(started.lacks('^Start on this Mac$'), RED, 'The first page is back');
    need(started.shows('^Nothing planned today', 0), NOT_TESTED, 'home');
    await started.quit();
  });
  return GREEN;
}

/** True when the last text was sent as fast as it has to be. */
async function endQuickly(started, last, isControl) {
  closeOffer(started);
  const how = isControl ? 'kill' : 'quit';
  const said = started.asked('last', last, how, String(GAP_MS));
  note(`last text: ${said}`);
  const [, gap, arrived] = /^gap (\d+) arrived (true|false)$/u.exec(said) ?? [];
  need(gap, NOT_TESTED, 'The last text could not be typed');
  await started.assertGone();
  // Otherwise the control would find a loss that is ours.
  if (isControl)
    need(arrived === 'true', NOT_TESTED, 'The last text did not arrive');
  return Number(gap) <= MOST_MS;
}

async function keeps(part) {
  const isControl = part === 'control';
  const plan = APPS[isControl ? 'forms' : part];
  let started;
  let isQuick;
  await step('network off', connectionOff);
  await step('first start', async () => {
    started = await Started.open(CANARY);
    await started.firstPage();
  });
  await step('app opens', () => openPart(started, plan));
  await step('first text', async () => {
    await follow(started, plan.write);
    picture('first-text');
    assertNoPrompt();
  });
  await step(
    isControl ? 'last text and kill' : 'last text and quit',
    async () => {
      isQuick = await endQuickly(started, plan.last, isControl);
      assertNoPrompt();
    }
  );
  await step('network off at the restart', assertOff);
  await step('second start', async () => {
    started = await Started.open(CANARY);
    await started.home();
    await openPart(started, plan);
  });
  await step('entry', () => follow(started, plan.find));
  if (isControl)
    await step('last text is missing', () => follow(started, plan.lost));
  else await step('both texts', () => follow(started, plan.both));
  await step('picture', () => picture('after-the-restart'));
  await step('no question of macOS', () => assertNoPrompt());
  // The last one that reads anything, so all before it was without a network.
  await step('network still off', assertOff);
  await step('quick enough', () =>
    need(isQuick, NOT_TESTED, 'The app may have saved before it quit')
  );
  return isControl ? LOSS_SEEN : GREEN;
}

const part = process.argv[2];
setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'This took too long');
    }),
  MINUTES * 60_000
).unref();
await step('install', () => {
  need(
    Object.values(ROUNDS).flat().includes(part) && part !== 'customer',
    NOT_TESTED,
    'There is no such part'
  );
  mkdirSync(PATHS.shown, { recursive: true });
  assertFresh(CANARY);
  newKeychain();
  run('ditto', join(PATHS.opened, `${CANARY.name}.app`), CANARY.app);
});
const word = await (part === 'install' ? install() : keeps(part));
writeFileSync(PATHS.word, word);
console.log('PASS end');
process.exit(0);
