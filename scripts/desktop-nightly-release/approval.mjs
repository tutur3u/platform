import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { budgetedRead } from './daily-slot.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  requirePinnedSource,
  freshReleaseRead,
} from '../desktop-stable/pinned-source.mjs';
import {
  ACTOR,
  REPOSITORY,
  WORKFLOW,
  requestFrom,
  approvalPath,
  isOfDay,
  assertApproval,
  titleOf,
} from './contract.mjs';
import { requirePolicy } from './engine-pin.mjs';
import { FindingsStop } from './findings.mjs';
import { checksumOf, earlierBuilds } from './news.mjs';
import { offersIn, readOffers, saveOffers } from './offers.mjs';
import { changesBetween, fetchHistory } from './shipped.mjs';
import { assertStanding, proveStanding, STANDING } from './standing.mjs';

const POLICY = 'scripts/desktop-nightly-release/policy.json';
const STOP = 'scripts/desktop-nightly-release/stop.json';
import { signingInputs } from './signing-inputs.mjs';

const root = join(import.meta.dirname, '../..');
const local = (path) => readFileSync(join(root, path), 'utf8');
const exists = (path) => existsSync(join(root, path));

/**
 * What lets this build be signed: the file in approvals/ that names it, or else
 * the rule in standing.json. A file always comes first, also a wrong one.
 */
export function admission(request, file = local, has = exists) {
  const path = approvalPath(request);
  const isByHand = has(path);
  const text = file(isByHand ? path : STANDING);
  const check = () =>
    isByHand ? assertApproval(text, request) : assertStanding(text);
  return { isByHand, path: isByHand ? path : STANDING, text, check };
}
export const signers = {
  'desktop-beta.yaml': ['sign-macos'],
  'desktop-dev-sign.yaml': ['sign'],
  'desktop-intel-beta.yaml': ['sign'],
  'desktop-nightly-release.yaml': ['sign', 'canary-sign'],
  'desktop-stable-one-off.yaml': ['sign'],
  'desktop-stable-promotion.yaml': ['sign'],
  'lumen-linux-release.yaml': ['sign'],
  'lumen-release.yaml': ['sign'],
  [WORKFLOW]: ['sign'],
};

/**
 * Signed builds that nobody got or that were taken back, with their run. Their
 * numbers stay used, but they have no file in history/, so the next build tells
 * their news.
 */
export const KEPT_BACK = new Map([
  ['26123101', 52952537288],
  // Its chat could not start.
  ['26123103', 52996610392],
  // It could fail to open again after being put in Applications.
  ['27010101', 53073196712],
]);

export function assertLock(text, job) {
  const block =
    '  ' +
    job +
    ':\n    concurrency:\n      group: desktop-developer-id\n      queue: max\n';
  assert.equal(text.split('\n' + block).length, 2, 'Certificate lock missing');
}

/** The number that a run has used, or null if it was never let in. */
function numberOf(run) {
  const [, number] =
    /^nightly-sign (\d{8}) [a-f0-9]{40}$/u.exec(run.display_title) ?? [];
  const isLetIn =
    number && run.actor?.login === ACTOR && isOfDay(number, run.created_at);
  return isLetIn ? number : null;
}

/**
 * Whether people may have the app of a run. Only the first try can sign. A later
 * one is refused, and then the run as a whole says "failure".
 */
function isFinished(run, read) {
  assert.ok(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  if (run.conclusion === 'success') return true;
  if (run.run_attempt === 1) return false;
  const first = read('actions/runs/' + run.id + '/attempts/1');
  assert.ok(
    first.id === run.id &&
      first.run_attempt === 1 &&
      first.status === 'completed',
    'The first try of a run is unknown'
  );
  return first.conclusion === 'success';
}

/**
 * A number works once, and the next one is higher. The files in history/ keep
 * every number that people may have. The runs that GitHub still lists add those
 * that failed, so a deleted run stops nothing. Once the offers are public, a
 * finished build that is not among them was never offered: its number stays used,
 * and the next build tells its news. Returns the runs before this one.
 */
export function assertRuns(
  request,
  env,
  read,
  earlier,
  { keptBack = KEPT_BACK, offers = null } = {}
) {
  const own = read('actions/runs/' + env.GITHUB_RUN_ID);
  assert.equal(String(own.id), env.GITHUB_RUN_ID);
  assert.equal(own.head_sha, env.GITHUB_SHA);
  assert.equal(own.path, '.github/workflows/' + WORKFLOW);
  assert.equal(own.repository.full_name, REPOSITORY);
  assert.equal(own.head_branch, 'main');
  assert.equal(own.event, 'workflow_dispatch');
  assert.equal(own.actor.login, ACTOR);
  assert.equal(own.triggering_actor.login, ACTOR);
  assert.equal(own.run_attempt, 1);
  assert.equal(own.display_title, titleOf(request));
  // The day of the start, so that a wait past midnight changes nothing.
  assert.ok(isOfDay(request.build, own.created_at), 'A number of another day');
  assert.ok(Number.isSafeInteger(own.run_number) && own.run_number > 0);
  for (const { number } of earlier) {
    assert.ok(number < Number(request.build), 'Build number already told');
    assert.ok(
      !keptBack.has(String(number)),
      'This build was kept or taken back'
    );
  }

  let count;
  const seen = new Map();
  for (let page = 1; page <= 20; page++) {
    const { workflow_runs: runs, total_count: total } = read(
      'actions/workflows/' + WORKFLOW + '/runs?per_page=100&page=' + page
    );
    count ??= total;
    assert.ok(count === total && count <= 2000, 'The list is incomplete');
    for (const run of runs) {
      assert.ok(Number.isSafeInteger(run.run_number) && run.run_number > 0);
      assert.ok(!seen.has(run.run_number), 'The list is incomplete');
      seen.set(run.run_number, run);
    }
    if (seen.size === count) break;
    assert.equal(runs.length, 100, 'The list is incomplete');
  }
  assert.equal(seen.size, count, 'The list is incomplete');
  assert.equal(seen.get(own.run_number)?.id, own.id, 'This run is not listed');

  const before = [];
  for (const run of seen.values()) {
    if (run.run_number === own.run_number) continue;
    if (run.head_branch !== 'main' || run.event !== 'workflow_dispatch')
      continue;
    const number = numberOf(run);
    if (!number) {
      assert.notEqual(run.conclusion, 'success', 'A run was wrongly let in');
      continue;
    }
    if (run.run_number > own.run_number) {
      assert.notEqual(number, request.build, 'Build number used twice');
      continue;
    }
    assert.ok(number < request.build, 'Build number already used, or lower');
    const signed = isFinished(run, read);
    before.push({ number, source: run.display_title.slice(-40), signed });
    if (!signed) continue;
    if (keptBack.has(number) && keptBack.get(number) === run.id) continue;
    const isOffered = offers?.releases.some(
      ({ build }) => build === Number(number)
    );
    const record = earlier.find((build) => build.number === Number(number));
    if (offers && (isOffered || !record)) continue;
    assert.ok(record, 'A finished build is missing in history');
    const { news } = JSON.parse(
      remote(read, approvalPath({ build: number }), run.head_sha)
    );
    assert.equal(checksumOf(record), news.sha256, 'History has other words');
  }
  return before;
}

function remote(read, path, ref) {
  const file = read('contents/' + path + '?ref=' + ref);
  assert.equal(file.type, 'file');
  assert.equal(file.encoding, 'base64');
  return Buffer.from(file.content, 'base64').toString('utf8');
}

export function worktreeBlob(path) {
  const bytes = readFileSync(join(import.meta.dirname, '../..', path));
  return createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
}

function gitTree(commit, paths) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const options = {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
    timeout: 60_000,
  };
  execFileSync(
    'git',
    [
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      '--depth=1',
      '--filter=blob:none',
      'origin',
      commit,
    ],
    options
  );
  const root = execFileSync(
    'git',
    ['rev-parse', commit + '^{tree}'],
    options
  ).trim();
  const listing = execFileSync(
    'git',
    ['ls-tree', '-r', '-z', commit, '--', ...paths],
    options
  );
  const blobs = new Map();
  for (const entry of listing.split('\0').filter(Boolean)) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/u.exec(entry);
    if (!match) throw new Error('Unexpected signing tree entry');
    blobs.set(match[2], match[1]);
  }
  return { sha: root, blobs };
}

const github = {
  read: (path) => freshReleaseRead(['api', 'repos/' + REPOSITORY + '/' + path]),
  prove: (request, read) =>
    requirePinnedSource({
      ...request,
      gh: ([, path]) => read(path.slice(('repos/' + REPOSITORY + '/').length)),
    }),
  treeAt: gitTree,
  blobAt: worktreeBlob,
  file: local,
  history: earlierBuilds,
  has: exists,
  offers: async () => {
    const text = await readOffers();
    saveOffers(text);
    return text === null ? null : offersIn(text);
  },
  changesSince(before, { source, dispatch }) {
    const workflow = local('.github/workflows/' + WORKFLOW);
    fetchHistory(dispatch, before.published, root);
    return changesBetween(
      { before: before.source, source, dispatch },
      { workflow, inputs: signingInputs(workflow) }
    );
  },
};

function requireFirstParentAdvance(read, head, previous) {
  let next = head;
  for (let page = 0; page < 2; page++) {
    const commits = read('commits?sha=' + next + '&per_page=100');
    assert.equal(commits[0]?.sha, next, 'Unreadable main ancestry');
    const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
    while (bySha.has(next)) {
      const entry = bySha.get(next);
      bySha.delete(next);
      next = entry.parents?.[0]?.sha;
      if (next === previous) return;
      assert.match(
        next ?? '',
        /^[a-f0-9]{40}$/u,
        'Main first-parent history was rewritten'
      );
    }
  }
  throw new Error('Main first-parent advance could not be proved');
}

/** Runs again in every job, so a wait for the certificate cannot outlast it. */
export async function decide(env, readers = github) {
  const { read: readGitHub, prove, file, history, treeAt, blobAt } = readers;
  const { has, offers: offersNow, changesSince, mark } = readers;
  const budget = budgetedRead(readGitHub);
  const { read } = budget;
  const policy = file(POLICY);
  requirePolicy(policy);
  const request = requestFrom(env);
  const {
    isByHand,
    path: allowed,
    text,
    check,
  } = admission(request, file, has);
  const tree = check();
  const dispatch = env.GITHUB_SHA;
  const source = request.source;
  const proof = prove({ app: 'desktop', source, dispatch }, read);
  assert.ok(proof.ok && proof.source === source && proof.dispatch === dispatch);
  const workflow = '.github/workflows/' + WORKFLOW;
  const paths = [workflow, ...signingInputs(file(workflow))];
  const reviewed = treeAt(source, paths);
  const main =
    proof.mainHead === source ? reviewed : treeAt(proof.mainHead, paths);
  if (isByHand)
    assert.equal(reviewed.sha, tree, 'Reviewed signing tree differs');
  for (const path of paths) {
    const blob = blobAt(path);
    assert.match(blob, /^[a-f0-9]{40}$/u);
    assert.equal(
      reviewed.blobs.get(path),
      blob,
      'Reviewed signing input differs'
    );
    assert.equal(main.blobs.get(path), blob, 'Live signing input differs');
  }
  const offers = await offersNow();
  // A run was let in before now, so nothing later counts as told.
  const { news = { at: new Date().toISOString() } } = JSON.parse(text);
  const told = history(news, request.build);
  const runs = assertRuns(request, env, read, told, { offers });
  if (!isByHand)
    await proveStanding(
      { request, dispatch, runs, offers },
      { read: budgetedRead(readGitHub).read, changesSince, mark }
    );
  const readMain = () => {
    const head = read('git/ref/heads/main').object?.sha;
    assert.match(head ?? '', /^[a-f0-9]{40}$/u, 'Unreadable main ref');
    return head;
  };
  let currentMain = readMain();
  let vetted = proof.mainHead;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (currentMain !== vetted) {
      requireFirstParentAdvance(read, currentMain, vetted);
      const latest = treeAt(currentMain, paths);
      for (const path of paths)
        assert.equal(
          latest.blobs.get(path),
          reviewed.blobs.get(path),
          'Live signing input differs'
        );
      vetted = currentMain;
    }
    for (const [name, jobs] of Object.entries(signers)) {
      const path = '.github/workflows/' + name;
      const contents = file(path);
      assert.equal(remote(read, path, currentMain), contents);
      for (const job of jobs) assertLock(contents, job);
    }
    assert.equal(remote(read, allowed, currentMain), text);
    check();
    assert.deepEqual(
      JSON.parse(remote(read, STOP, currentMain)),
      { stop: false },
      'Nightly release is stopped'
    );
    currentMain = readMain();
    if (currentMain === vetted) return { requests: budget.used };
  }
  throw new Error('Main kept advancing during signing admission');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await decide(process.env);
  } catch (error) {
    // Another error could hold an address.
    console.error(
      error instanceof FindingsStop
        ? error.message
        : 'Nightly approval, policy, history or required checks did not pass'
    );
    process.exitCode = 1;
  }
}
