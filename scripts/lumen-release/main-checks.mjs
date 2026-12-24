import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const REPOSITORY = 'tutur3u/platform';
const CODE_SCAN = '.github/workflows/codeql.yml';
const SCAN = 'Analyze (javascript-typescript)';
const SCOPE = 'Build diff-scoped CodeQL config';
/** What has to be green for the push of a commit to main before it is signed. */
export const CHECKS = [
  'codeql.yml',
  'main-fast-checks.yaml',
  'oxc-check.yaml',
  'security-checks.yaml',
  'turbo-unit-tests.yaml',
  'type-check.yaml',
].map((name) => `.github/workflows/${name}`);

/** The checks that have not ended yet. Throws once one has ended in any other way than green. */
export function unfinished({ total_count, workflow_runs }, commit) {
  if (total_count !== workflow_runs.length)
    throw new Error('GitHub did not list every check');
  const pushed = workflow_runs.filter(
    (run) =>
      run.event === 'push' &&
      run.head_branch === 'main' &&
      run.head_sha === commit &&
      run.repository.full_name === REPOSITORY &&
      run.head_repository?.full_name === REPOSITORY
  );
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

/** The job of a code scan that read JavaScript and TypeScript, and compared what it found with main. */
export function scanJob({ total_count, jobs }) {
  const job = jobs.find(({ name }) => name === SCAN);
  const step = (name) =>
    job?.steps.find((item) => item.name === name)?.conclusion;
  if (
    total_count !== jobs.length ||
    job?.conclusion !== 'success' ||
    step('Fail on new high or critical results') !== 'success'
  )
    throw new Error('The code scan did not look at Lumen');
  // Without this step, the scan took the whole repository.
  return { id: job.id, whole: step(SCOPE) === 'skipped' };
}

/** Whether Lumen is among the folders that the log of a scan names. */
export function scannedLumen(log) {
  const [, folders] = /^\S+ +SCAN_PATHS: (\[.*\])\r?$/mu.exec(log) ?? [];
  return folders !== undefined && JSON.parse(folders).includes('apps/lumen');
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
  const read = (path) =>
    ask(path).catch(({ message }) => {
      last = message;
    });
  let runs;
  let scan;
  for (let count = 1; count <= tries; count++) {
    const reply = runs ? undefined : await read(`runs?${query}`);
    if (reply) {
      const list = JSON.parse(reply);
      const open = unfinished(list, commit);
      last = `Waiting for ${open.join(', ')}`;
      if (open.length === 0) runs = list.workflow_runs;
    }
    if (runs) {
      const { id } = runs.find(({ path }) => path === CODE_SCAN);
      const jobs = await read(`runs/${id}/jobs?per_page=100`);
      if (jobs) scan = scanJob(JSON.parse(jobs));
      if (scan?.whole) return;
      const log = scan && (await read(`jobs/${scan.id}/logs`));
      if (log && scannedLumen(log)) return;
      if (log) throw new Error('The code scan did not look at Lumen');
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
