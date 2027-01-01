// Usage: beside.mjs apart | together | control | clear, on a hosted Mac only.
// Uses the public Stable and the signed Canary on one Mac, with made-up forms
// and without a network, and looks at what each of them leaves on the disk.
// `apart`: one after the other, each of them twice. Each shows only its own
//   form, and the files, settings and keychain entries of the other one stay as
//   they are.
// `together`: both are open at once. Each can quit without the other. Stable's
//   files stay as they are from its end on, while Canary runs, quits and is
//   deleted, and Stable works after Canary's files are deleted.
// `control`: one byte of Stable's data is changed before Canary is used. The
//   comparison has to find this file and no other.
// It sees what an app shows and what changed on the disk, and never what an app
// reads there.
// `clear` removes what both apps left in the Library.
// The public log gets names of steps and fixed words only.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  assertOff,
  CANARY as CANARY_PLACE,
  connectionOff,
  isThere,
  newKeychain,
  note,
  PATHS,
  picture,
  PUBLIC as PUBLIC_PLACE,
  run,
  Started,
  step as stepOfMac,
  stopApps,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import { LAST_SECONDS } from '../desktop-canary/signed-use/offline.mjs';
import { EMPTY_DAY, rowWords } from '../desktop-canary/signed-use/steps.mjs';
import { NOT_TESTED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { TEAM } from '../desktop-canary/verify/signature.mjs';
import { PUBLIC } from '../desktop-stable/contract.mjs';
import { apart, control } from './apart.mjs';
import {
  assertOwn as assertOwnOf,
  atRest,
  closeOffer,
  could,
  inTime,
  must,
  quit,
  quitInFront as quitOnceInFront,
  watchNames,
} from './checks.mjs';
import { PARTS } from './judge.mjs';
import {
  CANARY,
  changesIn,
  entriesIn,
  linesOf,
  linesOfAll,
  placesIn,
  STABLE,
  UNKNOWN,
} from './places.mjs';
import { together } from './together.mjs';

const LIBRARY = join(homedir(), 'Library');
/**
 * Of a whole part with the download. What needs the network off has less than
 * `LAST_SECONDS` from the switch on, which is the limit that counts.
 */
const MINUTES = 9;
/** A little before the network goes off, so this clock is never behind. */
let offSince = Number.NaN;
const isLate = () => performance.now() - offSince >= LAST_SECONDS * 1000;
const step = (name, action) => stepOfMac(name, () => inTime(action, isLate));
/** The public Stable, by its own address and sum. */
const RELEASE = {
  address: `${PUBLIC.releases}1.1.1/Tuturuuu-macos-arm64.zip`,
  size: 177698607,
  sha256: '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
};
const RULE = `=anchor apple generic and identifier "${PUBLIC.id}" and certificate leaf[subject.OU] = "${TEAM}"`;
const APPS = {
  [STABLE]: {
    owner: STABLE,
    // Stable keeps its data under another name than its own.
    target: {
      ...PUBLIC_PLACE,
      data: join(PUBLIC_PLACE.data, '..', PUBLIC.data),
    },
    from: join(PATHS.root, 'stable', `${PUBLIC_PLACE.name}.app`),
    title: 'Survey stable',
    text: 'stable words 123',
  },
  [CANARY]: {
    owner: CANARY,
    target: CANARY_PLACE,
    from: join(PATHS.opened, `${CANARY_PLACE.name}.app`),
    title: 'Survey canary',
    text: 'canary words 456',
  },
};
const stable = APPS[STABLE];
const canary = APPS[CANARY];
const other = (app) => (app === stable ? canary : stable);

/** The folder of its data, as the looks write it. */
for (const app of [stable, canary])
  app.data = app.target.data.slice(LIBRARY.length + 1);
const lookAround = watchNames(homedir(), note);

/** Each place and entry that has to do with Tuturuuu, or NOT TESTED. */
function found() {
  lookAround();
  const dump = run('security', 'dump-keychain', PATHS.keychain);
  const all = [...placesIn(LIBRARY), ...entriesIn(dump)];
  const unknown = all.filter(({ owner }) => owner === UNKNOWN);
  for (const { path, name } of unknown) note(`unknown: ${path ?? name}`);
  could(!unknown.length, 'Something has our name and no known owner');
  return all;
}
function look({ owner, target }) {
  const lines = linesOfAll(
    LIBRARY,
    found().filter((each) => each.owner === owner)
  );
  return isThere(target.app) ? linesOf('/', target.app.slice(1), lines) : lines;
}
const settled = (app) =>
  atRest(
    () => look(app),
    () => sleep(2000)
  );
/** A look at an app that was used. Without data and an entry it says nothing. */
async function keptBy(app) {
  const lines = await settled(app);
  const data = `${app.data}/`;
  could(
    [...lines].some(
      ([path, line]) => path.startsWith(data) && /^file/u.test(line)
    ),
    'The app has no data in its folder'
  );
  could(
    [...lines.keys()].some((path) => path.startsWith('keychain entry ')),
    'The app has no entry in the keychain'
  );
  return lines;
}
function compare(app, before, after) {
  const changes = changesIn(before, after);
  note(`${app.owner}: ${changes.length} changes\n${changes.join('\n')}`);
  return changes;
}
async function assertKept(app, before) {
  must(
    !compare(app, before, await settled(app)).length,
    `The files of ${app.owner} are not the same any more`
  );
}

const assertOwn = (started, app) => assertOwnOf(started, app, other(app));
async function openForms(started) {
  closeOffer(started);
  await started.openApp('Forms');
  must(started.shows('^New form$', 30), 'Forms did not open');
  assertNoPrompt();
}
/** The first page, no form of the other app, and then a form of its own. */
async function firstUse(app) {
  const started = await Started.open(app.target);
  await started.firstPage();
  await openForms(started);
  must(
    started.hasOnly('^New form$', rowWords(other(app).title)),
    'The form of the other app is there'
  );
  const does = (...words) => {
    closeOffer(started);
    could(started.hands(...words), words.join(' '));
  };
  const type = (text) => {
    does('front');
    run(PATHS.hands, 'type', text);
  };
  does('press', '^New form$');
  await sleep(400);
  does('click', '^Form title$');
  type(app.title);
  could(started.shows(`^${app.title}$`), 'The title is not there');
  does('click', '^Description$');
  type(app.text);
  // `Saved` may still be there from the title.
  await sleep(3000);
  could(started.shows('^Saved on this Mac$'), 'The form was not saved');
  assertOwn(started, app);
  picture(`${app.owner}-first`);
  assertNoPrompt();
  return started;
}
async function nextUse(app) {
  const started = await Started.open(app.target);
  await started.home();
  must(
    started.hasOnly(EMPTY_DAY, '^Start on this Mac$'),
    'The first page is back'
  );
  await openForms(started);
  assertOwn(started, app);
  closeOffer(started);
  could(started.hands('press', rowWords(app.title)), 'The form did not open');
  must(started.shows(`^${app.text}$`, 20), 'The text of the form is not there');
  picture(`${app.owner}-again`);
  assertNoPrompt();
  return started;
}

async function install() {
  for (const { target } of Object.values(APPS)) assertFresh(target);
  newKeychain();
  could(!found().length, 'Something of the apps was here before');
  const response = await fetch(RELEASE.address, {
    redirect: 'error',
    signal: AbortSignal.timeout(180_000),
  });
  could(response.status === 200, 'The public app is not there');
  const data = Buffer.from(await response.arrayBuffer());
  could(
    data.length === RELEASE.size &&
      createHash('sha256').update(data).digest('hex') === RELEASE.sha256,
    'The public app is another file than the one named here'
  );
  const zip = join(PATHS.root, 'stable.zip');
  writeFileSync(zip, data);
  mkdirSync(join(PATHS.root, 'stable'));
  run('ditto', '-x', '-k', zip, join(PATHS.root, 'stable'));
  for (const { from, target } of Object.values(APPS))
    run('ditto', from, target.app);
  run(
    'codesign',
    '--verify',
    '--deep',
    '--strict',
    '-R',
    RULE,
    stable.target.app
  );
}

const quitInFront = (app) =>
  quitOnceInFront(app, (started) => {
    run('open', '-a', started.target.app);
    return until(10, () => started.hands('front'));
  });
function deleteCanary() {
  removeFiles(CANARY);
  rmSync(canary.target.app, { recursive: true });
}
const mac = {
  compare,
  hasPlaces: (app) => found().some(({ owner }) => owner === app.owner),
  quit,
  assertKept,
  assertOwn,
  deleteCanary,
  firstUse,
  keptBy,
  nextUse,
  pause: () => sleep(2000),
  quitInFront,
  step,
};

function removeFiles(...owners) {
  for (const { owner, path } of placesIn(LIBRARY))
    if (owners.includes(owner))
      rmSync(join(LIBRARY, path), { force: true, recursive: true });
}
/** It runs in any case, also when nothing was installed. */
async function clear() {
  try {
    await stopApps();
    removeFiles(STABLE, CANARY);
    if (placesIn(LIBRARY).some(({ owner }) => owner !== UNKNOWN))
      throw new Error('Something is left');
    console.log('PASS clear');
  } catch {
    console.log('FAIL clear');
    process.exitCode = 1;
  }
}

async function main(part) {
  setTimeout(
    () =>
      step('time', () => {
        throw new Stop(NOT_TESTED, 'This took too long');
      }),
    MINUTES * 60_000
  ).unref();
  await step('install', async () => {
    could(Object.hasOwn(PARTS, part), 'There is no such part');
    mkdirSync(PATHS.shown, { recursive: true });
    await install();
  });
  await step('network off', () => {
    offSince = performance.now();
    return connectionOff();
  });
  const does = { apart, control, together }[part];
  const word = await does({ stable, canary, library: LIBRARY, mac });
  await step('nothing of Lumen on its own', () => found());
  await step('no question of macOS', () => assertNoPrompt());
  // The last one, so everything before it was without a network.
  await step('network still off', assertOff);
  writeFileSync(PATHS.word, word);
  console.log('PASS end');
  process.exit(0);
}

const mode = process.argv[2];
await (mode === 'clear' ? clear() : main(mode));
