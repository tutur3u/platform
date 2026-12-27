import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { succeeded } from '../../../scripts/ci/independent-release-ci.mjs';
import { runExecuted } from '../../../scripts/ci/release-relevant-ci.mjs';

const repo = 'tutur3u/platform';
const api = 'repos/' + repo + '/actions';
const digest = (value) => createHash('sha256').update(value).digest('hex');

// A repository administrator pins the reviewed ref and full main revision.
// A branch name alone never grants admission.
export function reviewedRun(payload, head, workflow, binding) {
  return payload.workflow_runs
    .filter(
      (run) =>
        run.head_sha === head &&
        run.event === 'workflow_dispatch' &&
        run.path === '.github/workflows/' + workflow &&
        run.repository?.full_name === repo &&
        run.head_repository?.full_name === repo &&
        run.head_branch &&
        run.head_branch !== 'main' &&
        binding === head + ':' + run.head_branch
    )
    .sort(
      (a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt
    )[0];
}

const baselineDigest =
  '324539799eaa6efb78a9136318ac3af12fdf993f9dae9db19d4a2fb962d6d2ff';

export function baselineIds(approved, expectedDigest) {
  let ids;
  try {
    ids = JSON.parse(approved);
  } catch {
    throw new Error('Invalid register baseline');
  }
  assert.ok(
    Array.isArray(ids) &&
      ids.length === 8 &&
      new Set(ids).size === 8 &&
      ids.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/u.test(id)),
    'Invalid register baseline'
  );
  assert.ok(
    digest(JSON.stringify(ids.sort())) === expectedDigest,
    'Unexpected register baseline'
  );
  return ids;
}

export function knownRegister(register, head, ids) {
  assert.equal(register.format, 'tuturuuu-security-register/v1');
  assert.equal(register.sha, head);
  for (const source of [
    'bun-audit',
    'gitleaks',
    'code-scanning',
    'risk-acceptances',
  ])
    assert.ok(
      register.coverage.some(
        (row) => row.source === source && row.status === 'scanned'
      )
    );
  assert.ok(Array.isArray(register.blockers) && register.blockers.length > 0);
  assert.ok(
    register.blockers.every(
      (id) => typeof id === 'string' && ids.includes(digest(id))
    ),
    'Unapproved release blocker'
  );
}

function readRegister(run, gh) {
  const list = gh([
    'api',
    api +
      '/runs/' +
      run.id +
      '/artifacts?name=security-findings-register&per_page=2',
  ]);
  assert.equal(list.total_count, 1);
  const [artifact] = list.artifacts;
  assert.equal(artifact.name, 'security-findings-register');
  assert.equal(artifact.expired, false);
  assert.equal(artifact.workflow_run.id, run.id);
  assert.equal(artifact.workflow_run.head_sha, run.head_sha);
  assert.ok(Number.isSafeInteger(artifact.id));
  const opts = {
    timeout: 20000,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
  };
  const zip = execFileSync(
    'gh',
    ['api', api + '/artifacts/' + artifact.id + '/zip'],
    { ...opts, env: { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN } }
  );
  assert.equal('sha256:' + digest(zip), artifact.digest);
  return JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        `import io,sys,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert z.namelist()==['security-register.json']
    assert z.infolist()[0].file_size < 8*1024*1024
    sys.stdout.buffer.write(z.read('security-register.json'))`,
      ],
      { ...opts, input: zip, env: { PATH: process.env.PATH } }
    )
  );
}

export function verifyBranch(workflow, run, gh, approved, read = readRegister) {
  assert.ok(
    Number.isSafeInteger(run.id) &&
      run.id > 0 &&
      Number.isSafeInteger(run.run_attempt) &&
      run.run_attempt > 0
  );
  assert.equal(run.status, 'completed');
  const { jobs, total_count } = gh([
    'api',
    api +
      '/runs/' +
      run.id +
      '/attempts/' +
      run.run_attempt +
      '/jobs?per_page=100',
  ]);
  assert.equal(jobs.length, total_count);
  assert.ok(jobs.every((job) => job.status === 'completed'));
  if (workflow !== 'security-checks.yaml') {
    assert.ok(succeeded(run) && runExecuted(workflow, { jobs }));
    if (workflow === 'turbo-unit-tests.yaml')
      assert.ok(
        jobs.some(
          (job) =>
            job.name === 'Run tests and collect coverage' &&
            job.conclusion === 'success'
        )
      );
    return;
  }
  // These two jobs do not run on manual dispatch. Never waive a failed job.
  const optional = ['Dependency review', 'Definer execution policy'];
  const required = [
    'Resolve security scope',
    'Workflow trust boundaries',
    'Dependency audit',
    'Secret scan',
    'codeql / Resolve CodeQL scope',
    'codeql / Analyze (python)',
    'codeql / Analyze (actions)',
    'codeql / Analyze (javascript-typescript)',
  ];
  for (const name of required)
    assert.ok(
      jobs.some((job) => job.name === name && job.conclusion === 'success')
    );
  const registers = jobs.filter((job) => job.name === 'Findings register');
  assert.equal(registers.length, 1);
  const [job] = registers;
  assert.ok(
    jobs.every(
      (j) =>
        j === job ||
        j.conclusion === 'success' ||
        (optional.includes(j.name) && j.conclusion === 'skipped')
    )
  );
  if (succeeded(run)) return assert.equal(job.conclusion, 'success');
  assert.equal(run.conclusion, 'failure');
  assert.equal(run.run_attempt, 1);
  assert.equal(job.conclusion, 'failure');
  assert.deepEqual(
    job.steps.filter((s) => s.conclusion === 'failure').map((s) => s.name),
    ['Build findings register']
  );
  assert.ok(
    job.steps.some(
      (s) =>
        s.name === 'Keep redacted findings register' &&
        s.conclusion === 'success'
    )
  );
  knownRegister(
    read(run, gh),
    run.head_sha,
    baselineIds(approved, baselineDigest)
  );
}
