// Queue runs this from trusted tooling immediately before the admin merges
// the pinned head. Private reviewer records are maintained outside Git.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readLandingEvidence } from '../../packages/sdk/src/cli/git-guard-landing.mjs';

// Keep the CLI environment minimal. Interactive hints on stderr invalidate
// machine reads just like stale-cache notices and authentication errors.
export function receiptRead(path, run = spawnSync, source = process.env) {
  const env = {};
  for (const key of [
    'PATH',
    'HOME',
    'GH_CONFIG_DIR',
    'XDG_CONFIG_HOME',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'TMPDIR',
  ]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return readLandingEvidence(path, (cmd, args, options) =>
    run(cmd, args, { ...options, env })
  );
}

function readReview(number, head) {
  const { homedir, uid } = userInfo();
  const dir = join(homedir, '.tuturuuu', 'landing', 'pr-approvals');
  const file = join(dir, number + '-' + head + '.json');
  const folder = lstatSync(dir);
  const info = lstatSync(file);
  assert(
    folder.isDirectory() &&
      info.isFile() &&
      info.nlink === 1 &&
      [folder, info].every((s) => s.uid === uid && (s.mode & 0o077) === 0)
  );
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function exceptionReceipt(
  number,
  head,
  api = receiptRead,
  review = readReview
) {
  assert(
    Number.isSafeInteger(number) &&
      number > 0 &&
      typeof head === 'string' &&
      /^[a-f0-9]{40}$/u.test(head)
  );
  const checkHead = () => {
    const pr = api('pulls/' + number);
    assert(
      pr?.number === number &&
        pr.state === 'open' &&
        pr.draft === false &&
        pr.base?.ref === 'main' &&
        pr.head?.sha === head
    );
    const comparison = api('compare/main...' + head + '?per_page=1');
    assert(
      comparison?.behind_by === 0 &&
        comparison.status === 'ahead' &&
        comparison.ahead_by > 0 &&
        /^[a-f0-9]{40}$/u.test(comparison.base_commit?.sha ?? '') &&
        comparison.base_commit.sha === pr.base.sha
    );
    return comparison.base_commit.sha;
  };
  const started = Date.now();
  const base = checkHead();
  const checks = ['Test', 'Types'].map((label) => {
    const name = 'Queue verdict: ' + label;
    const page = api(
      'commits/' +
        head +
        '/check-runs?filter=latest&per_page=100&check_name=' +
        encodeURIComponent(name)
    );
    assert(
      page?.total_count === 1 &&
        Array.isArray(page.check_runs) &&
        page.check_runs.length === 1
    );
    const [run] = page.check_runs;
    assert(
      run?.name === name &&
        run.head_sha === head &&
        run.app?.id === 15368 &&
        run.status === 'completed' &&
        run.conclusion === 'success' &&
        Number.isSafeInteger(run.id) &&
        run.id > 0
    );
    const match =
      /^https:\/\/github\.com\/tutur3u\/platform\/actions\/runs\/([1-9]\d*)\/job\/([1-9]\d*)$/u.exec(
        run.details_url
      );
    assert(match && match[2] === String(run.id));
    const workflow = api('actions/runs/' + match[1]);
    const file = label === 'Test' ? 'turbo-unit-tests.yaml' : 'type-check.yaml';
    assert(
      workflow?.id === Number(match[1]) &&
        workflow.repository?.full_name === 'tutur3u/platform' &&
        workflow.event === 'pull_request' &&
        workflow.head_sha === head &&
        workflow.path === '.github/workflows/' + file &&
        workflow.status === 'completed' &&
        workflow.conclusion === 'success' &&
        Number.isSafeInteger(workflow.check_suite_id) &&
        workflow.check_suite_id === run.check_suite?.id
    );
    return {
      name,
      id: run.id,
      workflow: workflow.id,
      conclusion: run.conclusion,
    };
  });
  assert(
    checks[0].id !== checks[1].id && checks[0].workflow !== checks[1].workflow
  );
  assert.equal(checkHead(), base);
  const r = review(number, head);
  assert(
    r?.number === number &&
      r.head === head &&
      r.approved === true &&
      Array.isArray(r.holds) &&
      r.holds.length === 0
  );
  const { owner, reviewer, receipt, expiresAt } = r;
  assert(
    [owner, reviewer, receipt, expiresAt].every(
      (v) => typeof v === 'string' && v.trim()
    ) &&
      owner.trim().toLowerCase() !== reviewer.trim().toLowerCase() &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(expiresAt) &&
      Date.parse(expiresAt) > Date.now()
  );
  const deadline = Math.min(started + 120000, Date.parse(expiresAt));
  assert(Date.now() < deadline);
  return {
    number,
    head,
    owner,
    reviewer,
    receipt,
    expiresAt: new Date(deadline).toISOString(),
    checks,
    base,
    checkedAt: new Date().toISOString(),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    assert(process.argv.length === 4 && /^[1-9]\d*$/u.test(process.argv[2]));
    console.log(
      JSON.stringify(exceptionReceipt(Number(process.argv[2]), process.argv[3]))
    );
  } catch {
    console.error(
      'No merge receipt. Verify the open main PR, head, both successful checks and independent review.'
    );
    process.exitCode = 1;
  }
}
