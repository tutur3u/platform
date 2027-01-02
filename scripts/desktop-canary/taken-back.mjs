// Shuts the private feed and opens it again. Shutting takes back whatever is
// offered at that moment and wins against any release: both replace the same
// branch, and only if it is still at the commit that they have read. A release
// gives up when that fails. This one reads again and repeats.
import { mkdtempSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { requireOwner } from './ci-approval.mjs';
import { get } from './ci-main.mjs';
import { workflow as release } from './ci-history.mjs';
import { buildNumber } from './ci-pin.mjs';
import { bareStore, feedTarget, REOPENED, WITHDRAWN } from './ci-snapshot.mjs';

const SHA = /^[a-f0-9]{40}$/;
/** The names of these jobs and steps are a public record. Others read them. */
export const WITHDRAWAL = {
  workflow: '.github/workflows/desktop-canary-withdraw.yaml',
  job: 'canary-withdraw',
};
export const REOPENING = {
  workflow: '.github/workflows/desktop-canary-reopen.yaml',
  job: 'canary-reopen',
};
/** Only words of ours reach the public log. An error of Git names the feed. */
class Told extends Error {}
/** Within the time limit of the job, so that a run always says how it ended. */
export const PATIENCE = { tries: 8, within: 4 * 60_000 };

/** No switch can turn a withdrawal off, and it needs nothing that is set by hand. */
export function mayRun(env, { workflow, job }) {
  requireOwner(
    env.GITHUB_REPOSITORY === 'tutur3u/platform' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_REF_PROTECTED === 'true' &&
      env.GITHUB_RUN_ATTEMPT === '1' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      env.GITHUB_WORKFLOW_REF ===
        `tutur3u/platform/${workflow}@refs/heads/main` &&
      env.GITHUB_JOB === job &&
      /^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '')
  );
}

/** Null if GitHub doesn't say it. That never holds up a withdrawal. */
async function mainNow(read) {
  try {
    const { name, commit } = await read('branches/main');
    return name === 'main' && SHA.test(commit?.sha ?? '') ? commit.sha : null;
  } catch {
    return null;
  }
}

/** The highest build number that exists: that of the newest run, or null. */
async function newestBuild(read) {
  try {
    const { workflow_runs: runs } = await read(
      `actions/workflows/${release}/runs?per_page=1`
    );
    return Number(buildNumber(String(runs[0].run_number)));
  } catch {
    return null;
  }
}

/**
 * Takes back what is offered, also if nothing is. The feed then holds one file,
 * which names the newest commit of main and the newest build number. Whatever was
 * offered or is being built is not newer than these, and none of it may return.
 */
export async function takeBack(
  store,
  { run, read = get, now = Date.now, pause = delay }
) {
  const end = now() + PATIENCE.within;
  for (let tries = 0; tries < PATIENCE.tries && now() < end; tries++) {
    // Longer each time, so that a short outage doesn't use up all tries.
    if (tries) await pause(tries * 2000);
    try {
      const head = store.current();
      // After the head, so that neither is older than the offer.
      const [main, build] = await Promise.all([
        mainNow(read),
        newestBuild(read),
      ]);
      const at = new Date(now()).toISOString();
      const mark = { v: 1, main, build, run, at };
      store.add(WITHDRAWN, Buffer.from(JSON.stringify(mark)));
      const next = store.commit();
      requireOwner(SHA.test(next));
      try {
        store.replace(next, head);
      } catch {
        // Somebody was faster, or the answer got lost. The feed itself says it.
      }
      if (store.current() === next) return { ...mark, tip: next };
    } catch {
      // No answer. What the feed says is what counts, so it is asked again.
    }
  }
  throw new Told('NOT TAKEN BACK. The feed may still offer a Canary.');
}

/** What the withdrawal of this run has left. Any other state is refused. */
export function markOf(store, withdrawal) {
  requireOwner(SHA.test(store.head) && store.names().join() === WITHDRAWN);
  let mark;
  try {
    mark = JSON.parse(store.read(WITHDRAWN, 4096).toString('utf8'));
  } catch {
    // Reported like a mark without a commit.
  }
  if (!SHA.test(mark?.main ?? '') || !Number.isSafeInteger(mark.build))
    throw new Told('The mark is incomplete. Withdraw once more, then reopen.');
  if (!withdrawal || mark.run !== withdrawal)
    throw new Told('Another withdrawal has shut the feed.');
  return mark;
}

async function isAhead(read, from, to) {
  if (from === to) return true;
  const compared = await read(`compare/${from}...${to}`);
  return (
    compared.status === 'ahead' &&
    compared.behind_by === 0 &&
    compared.merge_base_commit?.sha === from
  );
}

/**
 * Opens a feed that was shut. It offers nothing by itself. `repaired` is the
 * commit on main with the repair, newer than all that main had when the feed was
 * shut. Only a commit that contains it can be offered afterwards, and only under
 * a number that no run had then. `withdrawal` is the run that has shut the feed.
 */
export async function reopen(store, { withdrawal, repaired, run, read = get }) {
  requireOwner(SHA.test(repaired ?? ''));
  const mark = markOf(store, withdrawal);
  const main = await mainNow(read);
  requireOwner(main !== null && (await isAhead(read, repaired, main)));
  const { sha, parents } = await read('commits/' + repaired);
  requireOwner(sha === repaired);
  if (parents?.length !== 1)
    throw new Told('Name the commit with the repair itself, not a merge.');
  // A release has to come after the commit before the repair.
  const after = parents[0].sha;
  requireOwner(SHA.test(after));
  if (!(await isAhead(read, mark.main, after)))
    throw new Told('The repair has to be newer than the withdrawal.');
  const opened = { v: 1, after, build: mark.build, repaired, withdrawal, run };
  store.add(REOPENED, Buffer.from(JSON.stringify(opened)));
  const next = store.commit();
  requireOwner(SHA.test(next));
  // One try. A withdrawal in between wins, and then this needs a new decision.
  try {
    store.replace(next, store.head);
  } catch {
    // The answer may have got lost. The feed itself says it.
  }
  requireOwner(store.current() === next);
  return opened;
}

async function withFeed(env, mode, use) {
  requireOwner(isAbsolute(env.RUNNER_TEMP ?? ''));
  const dir = mkdtempSync(join(env.RUNNER_TEMP, 'feed-'));
  try {
    return await use(bareStore(dir, feedTarget(env), mode, env));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(env, mode) {
  const run = env.GITHUB_RUN_ID;
  if (mode === 'withdraw') {
    mayRun(env, WITHDRAWAL);
    const { main, build } = await withFeed(env, 'withdraw', (store) =>
      takeBack(store, { run })
    );
    console.log('TAKEN BACK. The feed was read again and offers nothing.');
    if (!main || !build)
      console.log(
        'GitHub said too little. Withdraw once more before reopening.'
      );
    return;
  }
  requireOwner(mode === 'reopen');
  mayRun(env, REOPENING);
  const { repaired } = await withFeed(env, 'reopen', (store) =>
    reopen(store, {
      withdrawal: env.CANARY_WITHDRAWAL_RUN,
      repaired: env.CANARY_REPAIRED_IN,
      run,
    })
  );
  console.log(`OPEN. Only a Canary that contains ${repaired} can be offered.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.env, process.argv[2]).catch((error) => {
    const word = process.argv[2] === 'withdraw' ? 'TAKEN BACK' : 'OPEN';
    console.error(error instanceof Told ? error.message : `NOT ${word}.`);
    process.exitCode = 1;
  });
