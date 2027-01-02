// An installed older version updates itself although its first project is in
// Recently deleted and nobody has asked anything since it started. Its engine
// then refuses to list the answers of that project. Hosted Macs only, and every
// entry is made up.
//   restart  the button on the card of the update
//   quit     Command-Q, and the person opens the app afterwards
//   idle     "When idle" is refused, and the next quit installs the update
//   button   the same, but the button is pressed during a try and after it
//   reopen   the person opens the app while the installer works, which after
//            the button opens it too. Each moment is a round of its own, with
//            the same data
// The new version has to run at the end. After an early opening the older one may
// run again, whole and with all data. Then a second try has to work: a quit during
// the download changes nothing, and a quit after it installs the new version. Where
// only a second opening works, the word is TO DECIDE, never green.
// The log is public: names of steps, versions, times and fixed words.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  newKeychain,
  PATHS,
  picture,
  run,
  Started,
  step,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import {
  deleteFirst,
  isUnasked,
  lostData,
  missing,
} from '../desktop-idle/deleted.mjs';
import { PRODUCT, readInfo } from '../desktop-nightly/app-info.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import {
  call,
  codeOf,
  readKey,
  saveKey,
} from '../desktop-nightly/lumen-use.mjs';
import { UPDATE } from '../desktop-nightly/release-files.mjs';
import { slowDown, traced, up } from './address.mjs';
import { PUBLIC } from './contract.mjs';
import {
  delayFor,
  endedIn,
  exchangeIn,
  howOpened,
  installerIn,
  judgeOpening,
  loadsIn,
  nearness,
  runsFromPlace,
  SECOND_TRY,
  TO_DECIDE,
  triesIn,
  WAYS,
} from './deleted-rules.mjs';
import {
  assertStopped,
  declineOffer,
  need,
  openNew,
  savedKeys,
  sessionNow,
  slotNow,
  TARGET,
} from './made-up.mjs';
import { isInstallingIn, isOnly, isProgram, processesIn } from './proof.mjs';

const MENU = [PRODUCT, 'Updates'];
const CARD = '^Restart to update$';
const STAYED =
  '^The app can’t restart right now\\. Everything is still open\\.$';
const CHOICE = join(TARGET.data, 'updates.json');
const OUTPUT = join(PATHS.root, 'app-output.txt');
const FAULTS = join(PATHS.root, 'app-faults.txt');
const PLACES = join(PATHS.root, 'places.txt');
const KEPT = join(PATHS.root, 'kept-data');
const ENGINE_PROGRAM = join(TARGET.app, ENGINE);
const ARROW = '124';
const Q = '12';
const could = (isDone, what) => need(isDone, what, NOT_TESTED);

const versionNow = () => {
  try {
    return readInfo(TARGET.app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
/** Which folder lies at the place of the app. */
const placeNow = () => {
  try {
    return statSync(TARGET.app).ino;
  } catch {
    return null;
  }
};
const loads = () => loadsIn(traced(), UPDATE);
const isInstalling = () => isInstallingIn(run('launchctl', 'list'), PUBLIC.id);
const processes = () =>
  processesIn(
    run(
      ...['env', 'TZ=UTC', 'LC_ALL=C', 'ps', '-axww'],
      ...['-o', 'pid=,ppid=,lstart=,args=']
    )
  );
const appsNow = () =>
  processes().filter(({ args }) => isProgram(args, TARGET.program));
const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Writes down every other folder at the place of the app, and when the installer ends. */
const WATCHER = `
const { appendFileSync, statSync } = require('node:fs');
const [app, file, installer] = process.argv.slice(1);
let last;
let waits = Number(installer) > 0;
setInterval(() => {
  let now = 'none';
  try { now = String(statSync(app).ino); } catch {}
  if (now !== last) appendFileSync(file, Date.now() + ' ' + now + '\\n');
  last = now;
  if (!waits) return;
  try { process.kill(Number(installer), 0); } catch (error) {
    waits = error.code !== 'ESRCH';
    if (!waits) appendFileSync(file, Date.now() + ' ended\\n');
  }
}, 5);
setTimeout(() => process.exit(), 50 * 60000);
`;

/**
 * `from` and `to` are { version, app, words }: the folder with exactly this app,
 * and what it shows as in shown.mjs. `release` is what `up` of address.mjs
 * takes. `opening` is { by, moments }: how the older version ends, by `restart`
 * or `quit`, and when it is opened again, as `delayFor` reads it.
 */
export async function deletedTrial(way, { from, to, release, opening }) {
  could(WAYS.includes(way), 'There is no such way');
  const sides = { [from.version]: from, [to.version]: to };
  const by = opening?.by;
  let made;
  /** The number of the key in use, and what macOS lists. Neither is secret. */
  let key;

  const install = ({ app, version }) => {
    rmSync(TARGET.app, { force: true, recursive: true });
    run('ditto', app, TARGET.app);
    could(versionNow() === version, 'Another version was installed');
  };
  /** Without a choice, the app loads an update and installs it at the quit. */
  const choose = (auto) =>
    auto
      ? rmSync(CHOICE, { force: true })
      : writeFileSync(
          CHOICE,
          JSON.stringify({ auto, when: 'quit', checkedAt: null }),
          { mode: 0o600 }
        );

  async function engineOf(app, { words }) {
    could(app.hands('menu', ...words.menu), words.menu.join(' > '));
    const session = await until(120, () => sessionNow(app, words));
    need(session, 'The engine of this start does not answer');
    return session;
  }

  /** The app with its output in a file, which says why it did not close. */
  async function openHeard() {
    await assertStopped('Something of the app still runs');
    writeFileSync(OUTPUT, '');
    const since = Date.now();
    could(
      works('open', '--stdout', OUTPUT, '--stderr', FAULTS, '-a', TARGET.app),
      'The app could not be opened'
    );
    const pid = await until(30, () => appsNow()[0]?.pid);
    need(pid, 'The app did not start');
    return Object.assign(new Started(TARGET, pid), { since });
  }
  const tries = () => triesIn(readFileSync(OUTPUT, 'utf8'));

  /** The older version in the state of the fault, with the update loaded. */
  async function offered() {
    const app = await openHeard();
    await app.home();
    could(
      await isUnasked(await engineOf(app, from), made),
      'The first project is not deleted, or something was asked'
    );
    const isReady = () => app.asked('item', ...MENU, 'Install now') === 'plain';
    need(await until(300, isReady), 'The update was not offered');
    need(app.shows(CARD, 15), 'The card of the update is missing');
    need(versionNow() === from.version, 'It was installed too early');
    return app;
  }
  const pressCard = (app) => could(app.hands('press', CARD), 'press the card');

  /** One whole app that runs from its place, and all that the person had. */
  async function whole(pid, since) {
    const version = versionNow();
    const side = sides[version];
    need(side, 'Another version is there');
    need(appsNow().length === 1, 'Not exactly one app runs');
    const { stdout } = spawnSync(
      'lsof',
      ['-a', '-p', String(pid), '-d', 'txt', '-Fn'],
      { encoding: 'utf8', timeout: 30_000 }
    );
    could(stdout?.includes('\nn/'), 'The files of the app could not be read');
    need(runsFromPlace(stdout, TARGET.program), 'The app lost its files');
    need(
      works('diff', '-r', '--no-dereference', TARGET.app, side.app),
      'The installed files differ'
    );
    need(
      works('codesign', '--verify', '--deep', '--strict', TARGET.app),
      'The signature'
    );
    need(works('spctl', '--assess', '--type', 'execute', TARGET.app), 'macOS');
    const app = Object.assign(new Started(TARGET, pid), { since });
    await app.home();
    const session = await engineOf(app, side);
    const own = processes().find((one) => one.pid === pid)?.started;
    const isOld = ({ args, started }) =>
      isProgram(args, ENGINE_PROGRAM) && started < own;
    const isAlone = () => !processes().some(isOld);
    need(own && (await until(20, isAlone)), 'An older engine still runs');
    const lost = await missing(session, made);
    need(!lost, lost);
    await assertSameKey(session);
    need(appsNow()[0]?.pid === pid, 'The app did not stay open');
    need(versionNow() === version, 'The app was changed while it was open');
    assertNoPrompt();
    return { app, side, session };
  }
  /** The first project is deleted, so the key is asked for in the other one. */
  const keyIn = async (session) =>
    codeOf(
      await call(
        ...[session, 'POST', 'keys/openai/allow', {}, undefined, made.project]
      )
    );

  /**
   * The same saved entry, by its number, name and time, and the engine reads it.
   * The value itself is never compared.
   */
  async function assertSameKey(session) {
    need((await keyIn(session)) === '200', 'The saved key cannot be read');
    const slot = await slotNow(session, made.project);
    need(slot === key.active, 'Another key is in use');
    need(isOnly(key.saved, savedKeys()), 'The keychain holds other keys');
  }

  /** The installer opens the new version, as it does after the button. */
  async function becomesNew(old, since) {
    need(await until(60, () => !isAlive(old)), 'The older app did not end');
    const pid = await until(300, () => {
      const found = appsNow()[0]?.pid;
      const isNew = versionNow() === to.version && !isInstalling();
      return found !== old && isNew && found;
    });
    need(pid, 'The new version did not open by itself');
    return whole(pid, since);
  }

  async function prepare() {
    await step(`install ${from.version}`, () => {
      assertFresh(TARGET);
      newKeychain();
      install(from);
      // So that the starts before the trial load nothing.
      mkdirSync(TARGET.data, { mode: 0o700, recursive: true });
      choose(false);
    });
    await step(
      'two projects, a key, and the first project is deleted',
      async () => {
        const app = await openNew();
        await app.firstPage();
        const session = await engineOf(app, from);
        could(
          (await saveKey(session, `sk-made-up-${randomUUID()}`)) === '200' &&
            (await readKey(session)) === '200',
          'The key was not saved'
        );
        key = { active: await slotNow(session), saved: savedKeys() };
        could(key.active && key.saved.length === 1, 'The place of the key');
        made = await deleteFirst(session);
        could(made, 'The first project could not be deleted');
        await assertSameKey(session);
        await app.quit();
      }
    );
    // The app asks this once, after a minute. Open, it would hold an update back.
    if (['idle', 'button', 'reopen'].includes(way))
      await step('no to the offer of the lock', async () => {
        const app = await openNew();
        await app.home();
        await declineOffer(app);
        await app.quit();
      });
    await step('local address', async () => {
      await assertStopped('The older app still runs');
      await up(...release);
      choose(true);
    });
  }

  async function finish({ app, side, session }) {
    await step('the first project comes back with its record', async () => {
      need(side === to, 'The new version is not there');
      const lost = await lostData(session, made);
      need(!lost, lost);
      picture('end');
      await app.quit();
    });
  }

  async function restart() {
    let app;
    await step('the update is offered', async () => {
      app = await offered();
      picture('offered');
    });
    await step('the button brings the new version', async () => {
      const since = Date.now();
      pressCard(app);
      app = await becomesNew(app.pid, since);
    });
    return app;
  }

  async function installsAtQuit(app) {
    let next;
    await step(
      'installed after the quit, and nothing opens by itself',
      async () => {
        await app.quit();
        const isInstalled = () =>
          versionNow() === to.version && !isInstalling();
        need(await until(300, isInstalled), 'It was not installed');
        await sleep(3000);
        await assertStopped('The app or its engine still runs');
      }
    );
    await step('the new version opens', async () => {
      const started = await openNew();
      next = await whole(started.pid, started.since);
    });
    return next;
  }

  async function quit() {
    let app;
    await step('the update is offered', async () => {
      app = await offered();
    });
    return installsAtQuit(app);
  }

  /** The app and its update are as they were, and it says why it waits. */
  function assertWaits(app) {
    need(tries().isExpected, 'It waits for another reason', NOT_TESTED);
    could(app.isRunning(), 'The older version did not wait');
    need(versionNow() === from.version, 'The app was changed');
  }
  const waitFor = (app, isReached) =>
    until(180, () => {
      assertWaits(app);
      return isReached(tries());
    });
  /** During a try, the app hears neither the button nor a quit. */
  async function betweenTries(app) {
    const { whole: before } = tries();
    const isOver = (now) => !now.isTrying && now.whole > before;
    could(await waitFor(app, isOver), 'No try has ended');
    await sleep(1000);
  }

  async function refused() {
    let app;
    await step('the update is offered', async () => {
      app = await offered();
    });
    await step(
      'When idle waits after two tries, and nothing changes',
      async () => {
        could(app.hands('front'), 'The app is not in front');
        run(PATHS.hands, 'key', ARROW);
        could(app.hands('menu', ...MENU, 'When idle'), 'choose When idle');
        const isChosen = () =>
          app.asked('item', ...MENU, 'When idle') === 'marked';
        could(await until(5, isChosen), 'When idle was not chosen');
        await betweenTries(app);
        await betweenTries(app);
        console.log(`SEEN ${tries().whole} tries, each refused by the engine`);
        const session = await until(20, () => sessionNow(app, from.words));
        need(session, 'The engine ended');
        const lost = await missing(session, made);
        need(!lost, lost);
        assertWaits(app);
      }
    );
    return app;
  }
  const idle = async () => installsAtQuit(await refused());

  async function button() {
    let app = await refused();
    await step('the button during a try', async () => {
      could(
        await waitFor(app, (now) => now.isTrying),
        'There was no other try'
      );
      pressCard(app);
      could(tries().isTrying, 'The press came too late');
      const isSaid = app.shows(STAYED, 5);
      await sleep(3000);
      const isOpen = app.isRunning();
      console.log(
        `SEEN first press: ${isOpen ? 'the app stays open' : 'the app ends'}, ${isSaid ? 'and the card says so' : 'without a word'}`
      );
      could(isOpen, 'The first press ended the app');
      picture('first-press');
      assertWaits(app);
    });
    await step('the second press brings the new version', async () => {
      const since = Date.now();
      pressCard(app);
      app = await becomesNew(app.pid, since);
    });
    return app;
  }

  /** Opens it as a double click does. Nobody waits for the answer here. */
  function openAgain() {
    const child = spawn('/usr/bin/open', ['-a', TARGET.app], {
      stdio: 'ignore',
    });
    return new Promise((resolve) => {
      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));
    });
  }
  /** Until app and place are the same for ten seconds. */
  async function settled() {
    const end = Date.now() + 240_000;
    let last = '';
    let since = Date.now();
    while (Date.now() < end) {
      const pid = appsNow()[0]?.pid ?? null;
      const version = versionNow();
      const now = `${pid} ${version}`;
      if (now !== last) since = Date.now();
      last = now;
      const isDone = version !== to.version || !isInstalling();
      const seconds = (Date.now() - since) / 1000;
      if (version && isDone && seconds >= (pid ? 10 : 30)) return pid;
      await sleep(250);
    }
    throw new Stop(RED, 'The app and the installer do not come to rest');
  }
  /** One end of the app, and one more opening `delay` ms later or at the exchange. */
  async function endAndOpen(app, press, delay) {
    writeFileSync(PLACES, '');
    const installer = installerIn(run('launchctl', 'list'), PUBLIC.id);
    const watcher = spawn(
      process.execPath,
      ['-e', WATCHER, TARGET.app, PLACES, String(installer)],
      { stdio: 'ignore' }
    );
    try {
      could(
        await until(10, () => readFileSync(PLACES, 'utf8') !== ''),
        'Nobody watches the place of the app'
      );
      could(app.hands('front'), 'The app is not in front');
      const older = placeNow();
      const began = Date.now();
      if (press === 'quit') run(PATHS.hands, 'key', Q, 'cmd');
      else pressCard(app);
      while (isAlive(app.pid) && Date.now() - began < 60_000) await sleep(5);
      need(!isAlive(app.pid), 'The older app did not end');
      const gone = Date.now();
      if (delay === null) {
        while (placeNow() === older && Date.now() - gone < 300_000)
          await sleep(2);
        need(placeNow() !== older, 'It was not installed');
      } else await sleep(delay);
      const at = Date.now() - gone;
      const isOpened = await openAgain();
      return { at, began, gone, isOpened, pid: await settled() };
    } finally {
      watcher.kill('SIGKILL');
    }
  }

  /** The app ends before it has all of the update, so nothing may change. */
  async function quitsTooEarly(app) {
    could(
      await until(120, () => loads().open === 1),
      'The second download did not begin'
    );
    could(
      app.asked('item', ...MENU, 'Install now') !== 'plain',
      'The download was over too early'
    );
    await app.quit();
    could(
      await until(20, () => loads().open === 0),
      'The download goes on without the app'
    );
    slowDown(false);
    await sleep(3000);
    await assertStopped('The app or its engine still runs');
    need(versionNow() === from.version, 'Half an update was installed');
    const next = await openNew();
    const now = await whole(next.pid, next.since);
    need(now.side === from, 'Another version runs');
    console.log(
      `SEEN a quit during the download leaves ${from.version} with all data`
    );
    return now.app;
  }

  /** The older version ran again. Without help it offers the update once more. */
  async function secondTry({ app }, isEarly) {
    const open = isEarly ? await quitsTooEarly(app) : app;
    const isReady = () =>
      open.asked('item', ...MENU, 'Install now') === 'plain';
    need(await until(300, isReady), 'The update is not offered again');
    return installsAtQuit(open);
  }

  /** One opening. Returns the whole new version, and when it was exchanged. */
  async function round(delay, isEarly) {
    const before = loads();
    const app = await offered();
    // What an older version loads after this stays on its way until it quits.
    slowDown(isEarly);
    const { at, began, gone, isOpened, pid } = await endAndOpen(app, by, delay);
    const text = readFileSync(PLACES, 'utf8');
    const exchange = exchangeIn(text, gone);
    const second = pid ? null : await openNew();
    const version = versionNow();
    const word = judgeOpening({
      ...{ worked: pid !== null, version },
      ...{ from: from.version, to: to.version },
    });
    const near = nearness({
      ...{ at, exchange, ended: endedIn(text, gone) },
      isSeen: delay === null,
    });
    console.log(
      `ROUND ${by}, opened ${at} ms after the end, ${near}: ${version || 'no version'}, ${howOpened(by, second !== null)}${isOpened ? '' : ', and macOS refused the first one'}, ${word}`
    );
    need(word !== RED, 'No whole app is there');
    // Lost data or a broken app is red, also where somebody has to decide.
    let now = await whole(pid ?? second.pid, second?.since ?? began);
    picture('opened-again');
    need(word !== TO_DECIDE, 'It needed a second opening', TO_DECIDE);
    const isAgain = word === SECOND_TRY;
    if (isAgain) now = await secondTry(now, isEarly);
    slowDown(false);
    const { whole: all, broken } = loads();
    console.log(
      `SEEN downloads of the update in this round: ${all - before.whole} whole, ${broken - before.broken} broken off`
    );
    return { now, isAgain, went: exchange?.went };
  }

  async function reopen() {
    let now;
    let exchange;
    let isTried = false;
    await step('the data is kept for every round', () => {
      run('ditto', TARGET.data, KEPT);
      could(
        works('diff', '-r', '--no-dereference', TARGET.data, KEPT),
        'The data could not be kept'
      );
    });
    for (const [index, moment] of opening.moments.entries()) {
      if (index) {
        await finish(now);
        await step(
          `${from.version} again, with the data from before`,
          async () => {
            await assertStopped('The new app or its engine still runs');
            rmSync(TARGET.data, { force: true, recursive: true });
            run('ditto', KEPT, TARGET.data);
            install(from);
          }
        );
      }
      await step(`opened while the installer works: ${moment}`, async () => {
        const found = await round(delayFor(moment, exchange), !isTried);
        now = found.now;
        exchange = found.went ?? exchange;
        isTried ||= found.isAgain;
      });
    }
    await step('the second try', () =>
      could(isTried, `No opening left ${from.version} in its place`)
    );
    return now;
  }

  await prepare();
  const ways = { restart, quit, idle, button, reopen };
  await finish(await ways[way]());
}
