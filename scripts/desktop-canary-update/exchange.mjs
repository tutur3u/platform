// The exchange of two signed Canaries by the exchange program as it is on main. The
// trial start and the way back at a start are the ones inside the signed apps.
// Every case starts with the older app in place and with the same entries.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  CANARY,
  isThere,
  note,
  PATHS,
  picture,
  run,
  Started,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import {
  GREEN,
  NOT_TESTED,
  RED,
  Stop,
} from '../desktop-canary/signed-use/words.mjs';
import { offer, REPOSITORY, startFeed, stopFeed } from './feed.mjs';
import { step } from './report.mjs';

const LIVE = CANARY.app;
const ROOT = join(CANARY.data, 'Updates');
const work = join(PATHS.root, 'exchange');
const inode = (path) => lstatSync(path).ino;
const pids = (pattern) =>
  (spawnSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).stdout ?? '')
    .split('\n')
    .filter(Boolean);
/** The exchange program, the way back at a start, and the agent with the key. */
const PROGRAM = 'ruby --disable-gems|^/usr/bin/ssh-agent -t 240';
const kill = (list) => list.length && works('kill', '-KILL', ...list);
const said = (folder, name) => {
  const file = join(folder, name);
  return isThere(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

/** `app`: what update.mjs knows about the two apps and their entries. */
export async function exchange(app) {
  const { arrive, assertClosed, assertLive, next, older } = app;
  const must = (isDone, what) => {
    if (!isDone) throw new Stop(RED, what);
  };
  const could = (isDone, what) => {
    if (!isDone) throw new Stop(NOT_TESTED, what);
  };
  let feed;
  let count = 0;

  /** The app that stays open by itself, once nothing changes any more. */
  async function opened(seconds = 240) {
    const pid = await until(seconds, async () => {
      const [first] = pids(`^${CANARY.program.replaceAll(/[()]/gu, '\\$&')}`);
      if (!first || pids(PROGRAM).length) return null;
      await sleep(15_000);
      return works('kill', '-0', first) ? Number(first) : null;
    });
    must(pid, 'no app came back by itself');
    return new Started(CANARY, pid);
  }
  async function readAndQuit(started) {
    await arrive(started);
    await app.readAll(started);
    await started.quit();
    await assertClosed();
  }

  /** `acts` before the app quits, and `during` while the program works. */
  async function takes({ acts = () => {}, during = async () => {} }) {
    await assertClosed();
    assertLive('before');
    rmSync(ROOT, { recursive: true, force: true });
    mkdirSync(ROOT, { mode: 0o700 });
    count += 1;
    const tip = offer(`offer ${count}`);
    const incoming = join(work, `incoming-${count}`);
    const file = join(work, `job-${count}.json`);
    const expires = Date.now() + 3600_000;
    const { hostKey, reader } = feed;
    const authority = { repository: REPOSITORY, hostKey, tip, expires };
    const job = { live: LIVE, next, root: ROOT, incoming, reader, authority };
    writeFileSync(file, JSON.stringify(job));
    const child = spawn(
      process.execPath,
      ['--no-warnings', join(import.meta.dirname, 'quits.mjs'), file],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        // Like every command of mac.mjs, it gets no variable of the job.
        env: {
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          LANG: 'en_US.UTF-8',
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        },
      }
    );
    // If it ends early, the steps below say so.
    child.on('error', (error) => note(`quits.mjs: ${error.code}`));
    child.stdin.on('error', (error) => note(`quits.mjs: ${error.code}`));
    let folder = '';
    let problem = '';
    child.stdout.on('data', (text) => (folder += text));
    child.stderr.on('data', (text) => (problem += text));
    const isReady = await until(180, () => folder.endsWith('\n'));
    if (!isReady) note(problem);
    must(isReady, 'the exchange program did not get ready');
    folder = folder.trim();
    rmSync(incoming, { recursive: true, force: true });
    await acts(folder);
    const first = inode(LIVE);
    child.stdin.write('\n');
    await during({ folder, hasSwapped: () => inode(LIVE) !== first });
    return folder;
  }
  const told = (name, folder) => {
    const isPutOff = isThere(join(folder, 'deferred.json'));
    const outcome =
      said(folder, 'outcome.json')?.outcome ?? (isPutOff ? 'put off' : 'none');
    note(`${name}: outcome ${outcome}, put off ${isPutOff}`);
    return outcome;
  };
  /** As fast as it can, so that the moment is met. */
  const at = async (isNow, what) => {
    const end = Date.now() + 120_000;
    while (!isNow()) {
      could(Date.now() < end, `the moment did not come: ${what}`);
      await sleep(2);
    }
  };
  async function stays(name, options, outcome) {
    const folder = await takes(options);
    const started = await opened();
    must(told(name, folder) === outcome, `${name}: another outcome`);
    await readAndQuit(started);
    assertLive('before');
    picture(`stays-${count}`);
  }

  await step('exchange: a feed on this Mac alone', () => {
    mkdirSync(work, { recursive: true });
    feed = startFeed();
  });
  await step('exchange: withdrawn before the last look, the older stays', () =>
    stays('withdrawn', { acts: () => offer('withdrawn') }, 'put off')
  );
  await step('exchange: changed after the check, the older stays', () =>
    stays(
      'changed',
      {
        acts: (folder) => {
          const inside = `${CANARY.name}.app/Contents/Resources/app.asar`;
          appendFileSync(join(folder, inside), 'x');
        },
      },
      'refused'
    )
  );
  await step('exchange: the newer one ends at once, the older comes back', () =>
    stays(
      'ends at once',
      {
        during: async ({ hasSwapped }) => {
          await at(hasSwapped, 'exchange');
          const mine = `^${CANARY.program.replaceAll(/[()]/gu, '\\$&')}`;
          await at(() => pids(mine).length, 'start of the newer app');
          kill(pids(mine));
        },
      },
      'rollback'
    )
  );

  // `isMet`: what has to be true right after the kill, or the moment was missed.
  // Around the exchange both sides are right, and the public line says which.
  const wrote = ({ folder }, name) => isThere(join(folder, name));
  for (const [name, isNow, isMet] of [
    [
      'it asks the feed',
      (state) => wrote(state, 'working'),
      (state) => !wrote(state, 'attempted') && !state.hasSwapped(),
    ],
    [
      'it is around the exchange',
      (state) => wrote(state, 'attempted'),
      (state) => !wrote(state, 'installed.json'),
    ],
    [
      'the newer one is in place',
      (state) => state.hasSwapped(),
      (state) => state.hasSwapped() && !wrote(state, 'installed.json'),
    ],
  ])
    await step(`exchange: its program is killed when ${name}`, async () => {
      let hasSwapped;
      const folder = await takes({
        during: async (state) => {
          ({ hasSwapped } = state);
          await at(() => isNow(state), name);
          kill(pids(PROGRAM));
          could(await until(10, () => !pids(PROGRAM).length), 'it still runs');
          could(isMet(state), `the moment was missed: ${name}`);
          const side = hasSwapped() ? 'newer' : 'older';
          console.log(`At the kill the ${side} app was in place`);
        },
      });
      // Nobody is left to open it, so the person does, as by a double click.
      could(works('open', '-a', LIVE), 'open the app');
      // Nobody has confirmed the newer one, so the older one has to come back.
      const isBack = await until(240, () => !hasSwapped());
      must(isBack, 'the older app did not come back');
      const started = await opened();
      told(name, folder);
      assertLive('before');
      await readAndQuit(started);
    });

  // Whether it goes on or is put off is up to the older app. Neither may harm.
  await step('exchange: somebody opens the app while it works', async () => {
    const folder = await takes({
      during: async (state) => {
        await at(() => isThere(join(state.folder, 'working')), 'it works');
        could(works('open', '-a', LIVE), 'open the app');
        could(!state.hasSwapped(), 'it was opened after the exchange');
      },
    });
    const started = await opened();
    const outcome = told('opened meanwhile', folder);
    must(['healthy', 'put off'].includes(outcome), 'another outcome');
    console.log(`Opened meanwhile, it was ${outcome}`);
    const side = outcome === 'healthy' ? 'after' : 'before';
    assertLive(side);
    must(
      side === 'after' || isThere(join(folder, `${CANARY.name}.app`)),
      'the prepared copy is gone'
    );
    await readAndQuit(started);
    if (side === 'before') return;
    rmSync(LIVE, { recursive: true });
    run('ditto', older, LIVE);
  });
  await step('exchange: the newer one, with all entries', async () => {
    const folder = await takes({});
    const started = await opened();
    must(told('exchange', folder) === 'healthy', 'it was not confirmed');
    assertLive('after');
    await readAndQuit(started);
    picture('exchanged');
  });
  await step('exchange: nothing of the feed is left', () =>
    could(stopFeed(), 'the feed is left')
  );
  return GREEN;
}
