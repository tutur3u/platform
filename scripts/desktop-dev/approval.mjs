// Usage: approval.mjs check | alone
// Decides whether one dispatched run may build and sign one commit of
// Tuturuuu (Dev). The approval is a file on main, and its build number works for
// one run, whether that run ends well or not. This workflow publishes nothing.
//
// `check` reads the file from the commit that started the run and once more from
// main as it is now, so taking the file away stops the run at the next check.
// `alone` makes sure that no other job is using the certificate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ACTOR,
  approvalPath,
  assertApproval,
  REPOSITORY,
  requestFrom,
  titleOf,
  WORKFLOW,
} from './contract.mjs';

/** The other workflows whose jobs use the same certificate, with those jobs. */
export const SIGNERS = {
  'desktop-stable-one-off.yaml': /^Sign and notarize\b/u,
  'desktop-nightly-release.yaml':
    /^(?:canary-sign|signed-keychain-trial|Sign and notarize\b.*)$/u,
};

const PAGE = 100;
const PAGES = 20;

async function get(path) {
  const response = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/${path}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env.GH_TOKEN}`,
        'cache-control': 'no-cache',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    }
  );
  assert.equal(response.status, 200, `GitHub answered ${response.status}`);
  return response.json();
}

/** Main still has exactly the approval that this run began with. */
export async function assertStillApproved(text, request, read) {
  const file = await read(`contents/${approvalPath(request)}?ref=main`);
  assert.equal(file.encoding, 'base64', 'The approval is not on main');
  assert.equal(
    Buffer.from(file.content, 'base64').toString('utf8'),
    text,
    'The approval on main is another one now'
  );
}

/**
 * The commit has the reviewed files and is the tip of a branch of this
 * repository. GitHub also hands out commits of forks under our name.
 */
export async function assertSource({ source }, tree, read) {
  const commit = await read(`git/commits/${source}`);
  assert.equal(commit.sha, source, 'This commit is not there');
  assert.equal(commit.tree?.sha, tree, 'The commit has other files');
  const branches = await read(`commits/${source}/branches-where-head`);
  assert.ok(
    Array.isArray(branches) &&
      branches.some(({ commit: tip }) => tip?.sha === source),
    'The commit has to be the tip of a branch of this repository'
  );
}

/** This is the only run that ever named this build number. */
export async function assertFirstUse(request, env, read) {
  const own = await read(`actions/runs/${env.GITHUB_RUN_ID}`);
  for (const [found, expected] of [
    [String(own.id), env.GITHUB_RUN_ID],
    [own.path, `.github/workflows/${WORKFLOW}`],
    [own.event, 'workflow_dispatch'],
    [own.head_branch, 'main'],
    [own.head_sha, env.GITHUB_SHA],
    [own.run_attempt, 1],
    [own.actor?.login, ACTOR],
    [own.triggering_actor?.login, ACTOR],
    [own.display_title, titleOf(request)],
  ])
    assert.equal(found, expected, 'This run may not sign');
  const seen = new Map();
  for (let page = 1; ; page++) {
    assert.ok(page <= PAGES, 'The list of runs is too long');
    const { workflow_runs: runs } = await read(
      `actions/workflows/${WORKFLOW}/runs?per_page=${PAGE}&page=${page}`
    );
    assert.ok(Array.isArray(runs), 'The list of runs is incomplete');
    for (const run of runs) seen.set(run.run_number, run);
    if (runs.length < PAGE) break;
  }
  // The numbers have no gaps, so a missing one was deleted, and nobody can say
  // which build it signed.
  assert.ok(
    seen.size > 0 && seen.size === Math.max(...seen.keys()),
    'A run is missing in the list'
  );
  assert.equal(
    seen.get(own.run_number)?.id,
    own.id,
    'This run is not in the list'
  );
  for (const run of seen.values())
    assert.ok(
      run.id === own.id ||
        String(run.display_title).split(' ')[1] !== request.build,
      'Another run had this build number'
    );
}

/** No other job uses the certificate now. */
export async function assertAlone(read) {
  for (const [workflow, name] of Object.entries(SIGNERS)) {
    const { workflow_runs: runs, total_count: count } = await read(
      `actions/workflows/${workflow}/runs?status=in_progress&per_page=${PAGE}`
    );
    assert.ok(
      Array.isArray(runs) && runs.length === count,
      'The list of runs is incomplete'
    );
    for (const { id } of runs) {
      const { jobs, total_count: total } = await read(
        `actions/runs/${id}/jobs?per_page=${PAGE}`
      );
      assert.ok(
        Array.isArray(jobs) && jobs.length === total,
        'The list of jobs is incomplete'
      );
      assert.ok(
        !jobs.some(
          (job) => job.status === 'in_progress' && name.test(job.name)
        ),
        'Another app is being signed now'
      );
    }
  }
}

export async function decide(env, text, { read = get, now = Date.now } = {}) {
  const request = requestFrom(env);
  const tree = assertApproval(text, request, now());
  await assertStillApproved(text, request, read);
  await assertSource(request, tree, read);
  await assertFirstUse(request, env, read);
  // GitHub may answer slowly, and only the time after that counts.
  assertApproval(text, request, now());
  return request;
}

/** From the checkout that this program itself is part of, which is main. */
export const approvalText = (request) =>
  readFileSync(
    join(import.meta.dirname, '../..', approvalPath(request)),
    'utf8'
  );

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...more] = process.argv.slice(2);
  assert.ok(more.length === 0 && ['check', 'alone'].includes(mode));
  if (mode === 'alone') await assertAlone(get);
  else await decide(process.env, approvalText(requestFrom(process.env)));
  console.log(`PASS ${mode}`);
}
