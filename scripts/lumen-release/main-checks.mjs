import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { testsProvenAsync } from '../ci/queue-test-proof.mjs';

const REPOSITORY = 'tutur3u/platform';
/** What has to be green for the push of a commit to main before it is signed. */
export const CHECKS = [
  'main-fast-checks.yaml',
  'oxc-check.yaml',
  'security-checks.yaml',
  'turbo-unit-tests.yaml',
  'type-check.yaml',
].map((name) => `.github/workflows/${name}`);

const TEST = '.github/workflows/turbo-unit-tests.yaml';

const pushes = ({ workflow_runs }, commit) =>
  workflow_runs.filter(
    (run) =>
      run.event === 'push' &&
      run.head_branch === 'main' &&
      run.head_sha === commit &&
      run.repository.full_name === REPOSITORY &&
      run.head_repository?.full_name === REPOSITORY
  );

/** The checks that have not ended yet. Throws once one has ended in any other way than green. */
export function unfinished(list, commit) {
  if (list.total_count !== list.workflow_runs.length)
    throw new Error('GitHub did not list every check');
  const pushed = pushes(list, commit);
  return CHECKS.filter((path) => {
    const runs = pushed.filter((run) => run.path === path);
    for (const { status, conclusion } of runs)
      if (status === 'completed' && conclusion !== 'success')
        throw new Error(`${path} is not green: ${conclusion}`);
    return (
      runs.length === 0 || runs.some(({ status }) => status !== 'completed')
    );
  });
}

const github = (token) => async (path) => {
  const reply = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/actions/${path}`,
    {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    }
  );
  if (!reply.ok) throw new Error(`GitHub answered ${reply.status}`);
  return reply.text();
};

// A Test run can be green because it reused the merge queue's result. Returns
// the first run that no executed tests stand behind.
async function untested(list, commit, ask) {
  const read = async (path) =>
    JSON.parse(await ask(path.replace(/^actions\//u, '')));
  for (const run of pushes(list, commit)) {
    if (run.path !== TEST) continue;
    const jobs = await read(
      `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
    );
    if (!(await testsProvenAsync(run, jobs, read))) return run;
  }
}

/** Waits until every check of this commit is green. Stops at the first red one, or when the time is over. */
export async function waitForChecks(
  commit,
  ask,
  { tries = 240, wait = () => pause(20_000), say = console.log } = {}
) {
  if (!/^[0-9a-f]{40}$/u.test(commit ?? ''))
    throw new Error('Pass the full commit');
  const query = new URLSearchParams({
    head_sha: commit,
    event: 'push',
    branch: 'main',
    per_page: '100',
  });
  let last;
  // GitHub may not answer for a moment. That is no result, so it is asked again.
  const lost = ({ message }) => {
    last = message;
    return null;
  };
  for (let count = 1; count <= tries; count++) {
    const reply = await ask(`runs?${query}`).catch(lost);
    if (reply) {
      const list = JSON.parse(reply);
      const open = unfinished(list, commit);
      last = `Waiting for ${open.join(', ')}`;
      if (open.length === 0) {
        const run = await untested(list, commit, ask).catch(lost);
        if (run === undefined) return;
        if (run) throw new Error(`No tests are proven for run ${run.id}`);
      }
    }
    say(last);
    if (count < tries) await wait();
  }
  throw new Error(`The checks did not end in time. ${last}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { GITHUB_SHA, GITHUB_TOKEN } = process.env;
  await waitForChecks(GITHUB_SHA, github(GITHUB_TOKEN));
  console.log(`Every check of ${GITHUB_SHA} is green`);
}
