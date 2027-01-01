// Usage: one-off.mjs admit | approve | recheck LIMIT | finish
//        one-off.mjs run LIMIT -- PROGRAM WORDS...
// Decides whether one dispatched run may build, sign and try Stable 1.1.1. It
// holds for this one version and ends by itself. It reads neither the approvals
// nor the switches of the regular releases, and it allows no publishing.
//
// `approve` reads the approval from its protected environment and hands the
// text on. Every later job has to name the same SHA-256, so the text cannot
// change on the way. It is no secret. The jobs `confirm`, `permit` and `receipt`
// read it from the environment once more, so taking it away stops the run at the
// next of them. Whoever wants to stop it at once cancels the run.
//
// There are three limits: `make` for everything up to the sealed files, `try`
// for the checks of these files and `close` for the receipt. `run` ends its
// program at the limit, and `finish` also wants every earlier job to be green.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertPassed,
  LIMITS,
  RELEASE,
  requestFrom,
  SUCCESSOR,
} from './contract.mjs';
import { fixesNow } from './fixes.mjs';

const REPOSITORY = 'tutur3u/platform';
const WORKFLOW = 'desktop-stable-one-off.yaml';
const RECHECK_WORKFLOW = 'desktop-stable-recheck.yaml';
const ACTOR = 'vhpx';
const ENVIRONMENTS = ['desktop-stable-approval', 'desktop-stable-check'];
const HASH = /^[a-f0-9]{64}$/u;
const CLAIM = /^[a-z0-9][a-z0-9-]{6,62}[a-z0-9]$/u;
const NAME = /^\S(?:.{0,98}\S)?$/u;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function timeOf(text) {
  assert.match(text ?? '', TIME, 'Invalid time');
  const time = new Date(text);
  assert.ok(!Number.isNaN(time.getTime()), 'Invalid time');
  // Such as 30 February, which would count as a day in March.
  assert.equal(time.toISOString(), text.replace('Z', '.000Z'), 'Invalid time');
  return time.getTime();
}

/** What the one-off approval of this request has to say, but for who and when. */
const wanted = (request) => ({
  schema: 1,
  kind: 'one-off',
  app: 'com.tuturuuu.desktop',
  architecture: 'arm64',
  ...RELEASE,
  successor: SUCCESSOR,
  source_sha: request.source,
  tools_sha: request.tools,
  fixes: fixesNow(),
  claim_id: request.claim,
  sign: true,
  publish: false,
});

/** Two different people said yes to exactly these two commits. */
export function assertReviews(reviews, request) {
  assert.ok(Array.isArray(reviews), 'The reviews are missing');
  assert.equal(reviews.length, 2, 'Two reviews are required');
  for (const { reviewer, ...review } of reviews) {
    assert.match(reviewer ?? '', NAME, 'A review has no reviewer');
    assert.deepEqual(
      review,
      {
        source_sha: request.source,
        tools_sha: request.tools,
        result: 'yes',
      },
      'A review is for something else'
    );
  }
  const names = reviews.map(({ reviewer }) => reviewer.toLowerCase());
  assert.notEqual(names[0], names[1], 'Two different reviewers are required');
}

/**
 * The exact text is approved, so another space is another approval. Returns when
 * the part `limit` of the run ends.
 */
export function assertApproval(text, request, limit, now = Date.now()) {
  assert.ok(Object.hasOwn(LIMITS, limit ?? ''), 'Unknown limit');
  assert.match(request.approval, HASH, 'Invalid approval');
  assert.equal(sha256(text ?? ''), request.approval, 'Another approval');
  assert.ok(!text.includes('\n'), 'The approval has to be one line');
  const { reviews, valid_from: from, until, ...rest } = JSON.parse(text);
  assert.deepEqual(rest, wanted(request), 'The approval is for something else');
  assert.deepEqual(
    Object.keys(until ?? {}),
    Object.keys(LIMITS),
    'The limits are missing'
  );
  assertReviews(reviews, request);
  const times = [from, ...Object.values(until)].map(timeOf);
  assert.ok(
    times.every((time, index) => index === 0 || times[index - 1] <= time),
    'The limits are in another order'
  );
  const end = Math.min(timeOf(until[limit]), timeOf(LIMITS[limit]));
  assert.ok(timeOf(from) <= now, 'The approval does not hold yet');
  assert.ok(now < end, 'The approval has ended');
  return end;
}

export const titleOf = ({ version, build, claim, source }) =>
  ['stable-one-off', version, build, claim, source].join(' ');

const TITLE = /^stable-(?:one-off|recheck) (\d+\.\d+\.\d+) [1-9]\d* \S/u;
/**
 * The green repetition of a 1.1.1 that nobody got: its app could fail to open
 * again after being put in Applications. So this one run doesn't count as made.
 * `assertRecord` refuses its files, which were signed with another patch.
 */
export const WITHDRAWN = 53020780020;
/**
 * A green run made the version in its title. One that made another version says
 * nothing about this one. A title that cannot be read counts as this version.
 */
function assertNotMade({ id, conclusion, display_title: title }, version) {
  if (id === WITHDRAWN) return;
  const [, made = version] = TITLE.exec(title ?? '') ?? [];
  assert.ok(
    conclusion !== 'success' || made !== version,
    'This version was made already'
  );
}

/**
 * This run is the first one with its claim, and no other one made this version.
 * The numbers of the runs have no gaps, so one that is missing was deleted, and
 * nobody can say what it did.
 */
export async function assertClaim(
  request,
  env,
  read,
  { workflow = WORKFLOW, title = titleOf(request) } = {}
) {
  assert.match(request.claim, CLAIM, 'Invalid claim');
  const own = await read(`actions/runs/${env.GITHUB_RUN_ID}`);
  for (const [found, expected] of [
    [String(own.id), env.GITHUB_RUN_ID],
    [own.path, `.github/workflows/${workflow}`],
    [own.event, 'workflow_dispatch'],
    [own.head_branch, 'main'],
    [own.head_sha, env.GITHUB_SHA],
    [own.run_attempt, 1],
    [own.actor?.login, ACTOR],
    [own.triggering_actor?.login, ACTOR],
    [own.display_title, title],
  ])
    assert.equal(found, expected, 'This run may not release');
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${workflow}/runs?per_page=100`
  );
  assert.ok(Array.isArray(runs), 'The list of runs is incomplete');
  assert.equal(runs.length, count, 'The list of runs is incomplete');
  const numbers = runs.map((run) => run.run_number).sort((a, b) => a - b);
  assert.ok(
    numbers.every((number, index) => number === index + 1),
    'A run is missing in the list'
  );
  const listed = runs.find((run) => run.id === own.id);
  assert.ok(listed, 'This run is not in the list');
  assert.equal(listed.run_number, own.run_number, 'This run has two numbers');
  for (const run of runs) {
    if (run.id === own.id) continue;
    assert.equal(run.status, 'completed', 'Another run is not finished');
    assertNotMade(run, request.version);
    assert.ok(
      !String(run.display_title).split(' ').includes(request.claim),
      'Another run had this claim'
    );
  }
}

/**
 * The run that signed stays red for good, also when a repetition of its checks
 * passed. So that has to be looked at too, or the version could be made twice.
 */
async function assertNoRecheck({ version }, read) {
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${RECHECK_WORKFLOW}/runs?per_page=100`
  );
  assert.ok(Array.isArray(runs), 'The list of runs is incomplete');
  assert.equal(runs.length, count, 'The list of runs is incomplete');
  for (const run of runs) {
    assert.equal(run.status, 'completed', 'A repetition is not finished');
    assertNotMade(run, version);
  }
}

/** GitHub makes a missing environment without any rule, so look first. */
export async function assertEnvironments(read) {
  for (const name of ENVIRONMENTS) {
    const found = await read(`environments/${name}`);
    assert.equal(found.name, name);
    assert.equal(
      found.deployment_branch_policy?.custom_branch_policies,
      true,
      `${name} must be limited to main`
    );
    const { branch_policies: rules } = await read(
      `environments/${name}/deployment-branch-policies`
    );
    assert.deepEqual(
      rules?.map((rule) => [rule.name, rule.type]),
      [['main', 'branch']],
      `${name} must be limited to main`
    );
  }
}

export async function get(path) {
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

/** Each word on the command line with the limit that it has to keep. */
const MODES = { admit: 'make', approve: 'make', finish: 'close' };

export async function decide(
  mode,
  env,
  { limit = MODES[mode], read = get, now = Date.now } = {}
) {
  assert.ok([...Object.keys(MODES), 'recheck'].includes(mode), 'Unknown word');
  assert.ok(Object.hasOwn(LIMITS, limit ?? ''), 'Unknown limit');
  const request = requestFrom({ ...env, RELEASE_PART: 'release' });
  assert.match(request.approval, HASH, 'Invalid approval');
  const look = () => {
    assert.ok(now() < timeOf(LIMITS[limit]), 'The time for this is over');
    if (mode !== 'admit')
      assertApproval(env.RELEASE_ONE_OFF, request, limit, now());
  };
  look();
  if (mode === 'finish') assertPassed(env.JOB_RESULTS);
  await assertEnvironments(read);
  await assertClaim(request, env, read);
  await assertNoRecheck(request, read);
  // GitHub may answer slowly, and only the time after that counts.
  look();
  return request;
}

/** Ends the program and all that it started, once the time is over. */
export function runUntil(end, [program, ...words], env, now = Date.now) {
  return new Promise((resolve, reject) => {
    assert.ok(program, 'There is nothing to run');
    assert.ok(now() < end, 'The time for this is over');
    // In a group of its own, so that nothing of it goes on alone.
    const child = spawn(program, words, {
      detached: true,
      env,
      stdio: 'inherit',
    });
    let isLate = false;
    const stop = () => {
      isLate = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It has just ended by itself.
      }
    };
    const timer = setTimeout(stop, end - now());
    // Somebody cancels the run.
    const signals = ['SIGINT', 'SIGTERM'];
    for (const signal of signals) process.on(signal, stop);
    const finish = (settle) => {
      clearTimeout(timer);
      for (const signal of signals) process.off(signal, stop);
      settle();
    };
    child.on('error', (error) => finish(() => reject(error)));
    child.on('close', (code) =>
      finish(() => {
        if (isLate || now() >= end)
          reject(new Error('The time for this is over'));
        else if (code !== 0) reject(new Error('The program failed'));
        else resolve();
      })
    );
  });
}

async function runLimited([limit, separator, ...command], env) {
  assert.equal(separator, '--', 'Unknown word');
  const request = requestFrom({ ...env, RELEASE_PART: 'release' });
  const { RELEASE_ONE_OFF: text, GH_TOKEN: _token, ...rest } = env;
  await runUntil(assertApproval(text, request, limit), command, rest);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'run') await runLimited(rest, process.env);
  else {
    const [limit, ...more] = mode === 'recheck' ? rest : [MODES[mode], ...rest];
    assert.equal(more.length, 0, 'Unknown word');
    await decide(mode, process.env, { limit });
    if (mode === 'approve')
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `text=${process.env.RELEASE_ONE_OFF}\n`
      );
    console.log(`PASS ${mode}`);
  }
}
