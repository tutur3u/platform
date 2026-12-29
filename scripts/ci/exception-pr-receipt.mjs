// Queue runs this from trusted tooling immediately before the admin merges
// the pinned head. Private reviewer records are maintained outside Git.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readLandingEvidence } from '../../packages/sdk/src/cli/git-guard-landing.mjs';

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
  api = readLandingEvidence,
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
  };
  checkHead();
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
    return { name, id: run.id, conclusion: run.conclusion };
  });
  assert(checks[0].id !== checks[1].id);
  checkHead();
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
  return {
    number,
    head,
    owner,
    reviewer,
    receipt,
    expiresAt,
    checks,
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
