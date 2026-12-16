import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  githubApi,
  requireMainDispatchPin,
} from './independent-release-ci.mjs';
import { codeqlExecuted } from './meet-release-gates.mjs';
import { REPOSITORY, REQUIRED_WORKFLOWS } from './release-candidate-core.mjs';
import { EQUIVALENT_WORKFLOWS, runExecuted } from './release-relevant-ci.mjs';

const jobsRequired = {
  'cron-control-cloudflare.yaml': ['validate'],
  'main-fast-checks.yaml': ['Main Fast Checks'],
  'required-account-mfa-contract.yaml': ['contract'],
  'security-checks.yaml': ['Secret scan'],
  'turbo-unit-tests.yaml': [
    'Unit Tests (24)',
    'Run tests and collect coverage',
  ],
};
const positive = (id) => Number.isSafeInteger(id) && id > 0;
const success = (run) =>
  run.status === 'completed' && run.conclusion === 'success';

function inventory(gh, source) {
  const runs = [];
  const query = `branch=main&head_sha=${source}&per_page=100`;
  for (let page = 1; page <= 10; page++) {
    const response = gh([
      'api',
      `repos/${REPOSITORY}/actions/runs?${query}&page=${page}`,
    ]);
    assert.ok(Array.isArray(response.workflow_runs));
    runs.push(...response.workflow_runs);
    if (runs.length === response.total_count) break;
    assert.ok(
      response.workflow_runs.length === 100 &&
        runs.length < response.total_count &&
        page < 10,
      'Incomplete beta CI inventory'
    );
  }
  assert.equal(new Set(runs.map((run) => run.id)).size, runs.length);
  return REQUIRED_WORKFLOWS.map((file) => {
    const path = `.github/workflows/${file}`;
    const run = runs
      .filter(
        (item) =>
          [path, path + '@main', path + '@refs/heads/main'].includes(
            item.path
          ) &&
          item.repository?.full_name === REPOSITORY &&
          item.head_repository?.full_name === REPOSITORY &&
          item.head_branch === 'main' &&
          item.head_sha === source &&
          ['push', 'workflow_dispatch'].includes(item.event)
      )
      .sort((a, b) => b.id - a.id)[0];
    assert.ok(
      run && positive(run.id) && positive(run.run_attempt) && success(run),
      `Missing or unsuccessful exact main evidence for ${file}`
    );
    return { file, run };
  });
}

function verifyJobs(gh, { file, run }) {
  const payload = gh([
    'api',
    `repos/${REPOSITORY}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
  ]);
  const { jobs } = payload;
  assert.ok(
    Array.isArray(jobs) &&
      jobs.length > 0 &&
      jobs.length === payload.total_count &&
      jobs.every(
        (job) =>
          job.run_id === run.id &&
          job.run_attempt === run.run_attempt &&
          job.head_sha === run.head_sha &&
          job.status === 'completed'
      ),
    `Incomplete or mismatched ${file} attempt`
  );
  if (file === 'codeql.yml') {
    assert.ok(
      codeqlExecuted(run, payload),
      'CodeQL analysis or severity gate missing'
    );
    return;
  }
  const shared = EQUIVALENT_WORKFLOWS.includes(file);
  assert.ok(shared || jobsRequired[file], `Unknown beta check ${file}`);
  if (shared)
    assert.ok(runExecuted(file, payload), `Skipped ${file} validation`);
  const required = [...(jobsRequired[file] ?? [])];
  if (file === 'security-checks.yaml' && run.event === 'workflow_dispatch')
    required.push('Findings register');
  for (const name of required) {
    const matches = jobs.filter((job) => job.name === name);
    assert.ok(
      matches.length === 1 && success(matches[0]),
      `Missing or ambiguous ${file} job ${name}`
    );
  }
}

function fingerprint(evidence) {
  const attempts = evidence.map(({ file, run }) => [
    file,
    run.head_sha,
    run.id,
    run.run_attempt,
  ]);
  return createHash('sha256').update(JSON.stringify(attempts)).digest('hex');
}

// Initial admission runs without a protected environment. After approvals,
// builds and failed-job reruns, only the same successful attempts may publish.
export function qualifyBeta({ env, head, gh, recheck }) {
  const source = env.EXPECTED_SHA;
  assert.equal(head, source, 'Checkout differs from the approved SHA');
  const { mainHead } = requireMainDispatchPin(env, source, gh, { head });
  const evidence = inventory(gh, source);
  const digest = fingerprint(evidence);
  if (recheck) {
    assert.equal(digest, env.BETA_EVIDENCE, 'Beta CI attempts changed');
  } else {
    for (const entry of evidence) verifyJobs(gh, entry);
    assert.equal(fingerprint(inventory(gh, source)), digest, 'Beta CI changed');
  }
  const finalPin = requireMainDispatchPin(env, source, gh, {
    head,
    previousMainHead: mainHead,
  });
  return { digest, evidence, mainHead: finalPin.mainHead };
}

function qualifyCheckout(recheck) {
  return qualifyBeta({
    env: process.env,
    head: execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim(),
    gh: githubApi,
    recheck,
  });
}

export function recheckCurrentBeta() {
  return qualifyCheckout(true);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === '--recheck') {
    recheckCurrentBeta();
  } else {
    const { digest, evidence, mainHead } = qualifyCheckout(false);
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `evidence=${digest}\nmain_head=${mainHead}\n`
    );
    const lines = evidence.map(
      ({ file, run }) =>
        `- [${file}, attempt ${run.run_attempt}](https://github.com/${REPOSITORY}/actions/runs/${run.id}/attempts/${run.run_attempt})`
    );
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [`### Qualified main ${process.env.GITHUB_SHA}`, ...lines, ''].join('\n')
    );
  }
}
