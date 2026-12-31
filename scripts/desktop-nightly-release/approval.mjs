import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assertApproval,
  titleOf,
} from './contract.mjs';
import { requirePolicy } from './engine-pin.mjs';
import { approvedBuilds } from './news.mjs';

const POLICY = 'scripts/desktop-nightly-release/policy.json';
const local = (path) =>
  readFileSync(join(import.meta.dirname, '../..', path), 'utf8');
export const approvalText = (request) => local(approvalPath(request));
export const signers = {
  'desktop-beta.yaml': ['sign-macos'],
  'desktop-dev-sign.yaml': ['sign'],
  'desktop-intel-beta.yaml': ['sign'],
  'desktop-nightly-release.yaml': ['sign', 'canary-sign'],
  'desktop-stable-one-off.yaml': ['sign'],
  'lumen-linux-release.yaml': ['sign'],
  'lumen-release.yaml': ['sign'],
  [WORKFLOW]: ['sign'],
};

export function assertLock(text, job) {
  const block =
    '  ' +
    job +
    ':\n    concurrency:\n      group: desktop-developer-id\n      queue: max\n';
  assert.equal(text.split('\n' + block).length, 2, 'Certificate lock missing');
}

export function assertRuns(request, env, read, builds) {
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
  let count;
  const seen = new Set();
  assert.ok(Number.isSafeInteger(own.run_number) && own.run_number > 0);
  for (let page = 1; page <= 20; page++) {
    const { workflow_runs: runs, total_count: total } = read(
      'actions/workflows/' + WORKFLOW + '/runs?per_page=100&page=' + page
    );
    count ??= total;
    assert.ok(count === total && count >= own.run_number && count <= 2000);
    for (const row of runs) {
      assert.ok(
        Number.isSafeInteger(row.run_number) &&
          row.run_number > 0 &&
          row.run_number <= count &&
          !seen.has(row.run_number)
      );
      seen.add(row.run_number);
      if (row.run_number === own.run_number) {
        assert.equal(row.id, own.id);
        continue;
      }
      if (row.head_branch !== 'main' || row.event !== 'workflow_dispatch')
        continue;
      const previous = /^nightly-sign (\d{8}) ([a-f0-9]{40})$/u.exec(
        row.display_title
      );
      if (!previous) {
        assert.notEqual(row.conclusion, 'success');
        continue;
      }
      if (row.run_number > own.run_number) {
        assert.notEqual(previous[1], request.build);
        continue;
      }
      assert.ok(
        previous[1] < request.build,
        'Build number already used or lower'
      );
      if (row.conclusion === 'success') {
        const record = builds.find((b) => b.number === Number(previous[1]));
        assert.ok(record, 'Missing Nightly history');
        const path =
          'scripts/desktop-nightly-release/approvals/' + previous[1] + '.json';
        assert.deepEqual(
          record,
          JSON.parse(remote(read, path, row.head_sha)).news
        );
      }
    }
    if (seen.size === count) break;
    assert.equal(runs.length, 100);
  }
  assert.equal(seen.size, count);
}

function remote(read, path, ref) {
  const file = read('contents/' + path + '?ref=' + ref);
  assert.equal(file.type, 'file');
  assert.equal(file.encoding, 'base64');
  return Buffer.from(file.content, 'base64').toString('utf8');
}

const github = {
  read: (path) => freshReleaseRead(['api', 'repos/' + REPOSITORY + '/' + path]),
  prove: requirePinnedSource,
  file: local,
  history: approvedBuilds,
};

/** Runs again in every job, so a wait for the certificate cannot outlast it. */
export function decide(env, { read, prove, file, history } = github) {
  const policy = file(POLICY);
  requirePolicy(policy);
  const request = requestFrom(env);
  const text = file(approvalPath(request));
  const tree = assertApproval(text, request);
  const dispatch = env.GITHUB_SHA;
  const source = request.source;
  const proof = prove({ app: 'desktop', source, dispatch });
  assert.ok(proof.ok && proof.source === source && proof.dispatch === dispatch);
  const workflow = '.github/workflows/' + WORKFLOW;
  assert.equal(
    remote(read, workflow, source),
    file(workflow),
    'Workflow differs from source'
  );
  const commit = read('git/commits/' + source);
  assert.equal(commit.sha, source);
  assert.equal(commit.tree.sha, tree);
  assertRuns(request, env, read, history(request));
  for (const [name, jobs] of Object.entries(signers)) {
    const path = '.github/workflows/' + name;
    const contents = file(path);
    assert.equal(remote(read, path, 'main'), contents);
    for (const job of jobs) assertLock(contents, job);
  }
  assert.equal(remote(read, POLICY, 'main'), policy);
  assert.equal(remote(read, approvalPath(request), 'main'), text);
  assertApproval(text, request);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    decide(process.env);
  } catch {
    console.error(
      'Nightly approval, policy, history or required checks did not pass'
    );
    process.exitCode = 1;
  }
}
