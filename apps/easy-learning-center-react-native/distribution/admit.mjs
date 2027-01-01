import { reviewedRun, verifyBranch } from './branch-ci.mjs';
import { steady, steadyApi } from './steady.mjs';
import { lockReader, requireSameSigningInputs } from './train.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  assertGitHubAncestor,
  latestRun,
  readObservedMainHeads,
  requireAppReleaseCi,
  succeeded,
  writeMainHeadOutput,
} from '../../../scripts/ci/independent-release-ci.mjs';
import { testEvidence } from '../../../scripts/ci/queue-test-proof.mjs';
import { admitWorkflowRelease } from '../../../scripts/ci/workflow-release-admission.mjs';

const appDir = 'apps/easy-learning-center-react-native';
const repository = 'tutur3u/platform';
const testGate = 'turbo-unit-tests.yaml';
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  testGate,
];

// Leave time for exact-source evidence and ancestry checks in the 60-minute job.
const defaultWaitMinutes = 45;

/** Reads the minutes after --wait. A workflow with a longer job names its own. */
export function waitMinutes(value) {
  if (value === undefined) return defaultWaitMinutes;
  assert.match(value, /^[1-9]\d{0,2}$/u, 'Invalid wait in minutes');
  return Number(value);
}

export function waitForRun(id, timeout, exec = execFileSync, pause) {
  const deadline = Date.now() + timeout;
  const watch = () => {
    const left = deadline - Date.now();
    if (left <= 0) return;
    try {
      exec('gh', ['run', 'watch', String(id), '--interval', '60'], {
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: left,
        killSignal: 'SIGKILL',
      });
    } catch (error) {
      if (error.code !== 'ETIMEDOUT') throw error;
    }
  };
  steady(watch, { pause });
}

/**
 * Whether the merge queue passed every test of this commit while main's own
 * first Test run is unfinished. queue-test-proof.mjs decides what counts.
 */
function queueTested(run, gh) {
  const read = (path) => gh(['api', `repos/${repository}/${path}`]);
  const own = read(
    `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
  );
  return succeeded(testEvidence(run, own, read).run);
}

// Inspect every gate before waiting so a terminal failure takes precedence.
// A watch is only a wake-up. Re-read the latest attempts before admission.
function checkMain(latest, head, wait, minutes, gh) {
  const deadline = Date.now() + minutes * 60 * 1000;
  const pending = () =>
    gates
      .map((workflow) => {
        const run = latest(workflow);
        assert.ok(
          run && Number.isSafeInteger(run.id) && run.id > 0,
          'Missing main check ' + workflow
        );
        if (succeeded(run)) return null;
        if (
          workflow === testGate &&
          run.status !== 'completed' &&
          queueTested(run, gh)
        )
          return null;
        assert.ok(
          wait &&
            [
              'queued',
              'in_progress',
              'waiting',
              'pending',
              'requested',
            ].includes(run.status) &&
            run.conclusion == null,
          workflow + ' must pass at ' + head
        );
        return run.id;
      })
      .filter(Boolean);
  const runs = pending();
  if (!runs.length) return true;
  for (const id of runs) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    wait(id, remaining);
  }
  return pending().length === 0;
}

export function reportAdmission(
  main,
  log = console.log,
  write = writeMainHeadOutput
) {
  if (main === null) log('EASY_ADMISSION_WAITING');
  else write(main);
}

export function admitPush(
  env,
  head,
  gh,
  wait,
  verify = requireAppReleaseCi,
  minutes = defaultWaitMinutes
) {
  assert.ok(
    env.GITHUB_EVENT_NAME === 'push' ||
      env.GITHUB_EVENT_NAME === 'schedule' ||
      (env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
        env.EASY_OFFLINE_DEMO === 'true')
  );
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.match(head, /^[a-f0-9]{40}$/u);
  assert.equal(head, env.GITHUB_SHA);
  assert.equal(head, env.SOURCE_SHA);
  const runs = (workflow) =>
    gh([
      'api',
      'repos/' +
        repository +
        '/actions/workflows/' +
        workflow +
        '/runs?head_sha=' +
        head +
        '&per_page=100',
    ]);
  const latest = (workflow) => latestRun(runs(workflow), head);
  const binding = env.EASY_REVIEWED_BRANCH;
  if (binding) {
    assert.match(binding, /^[a-f0-9]{40}:[^-].*$/u);
    const name = binding.slice(41);
    assert.ok(name !== 'main' && name !== 'HEAD' && !name.includes(':'));
    execFileSync('git', ['check-ref-format', 'refs/heads/' + name], {
      stdio: 'ignore',
    });
  }
  const branch =
    env.EASY_OFFLINE_DEMO === 'true' && binding?.startsWith(head + ':');
  if (branch) {
    for (const workflow of gates) {
      const run = reviewedRun(runs(workflow), head, workflow, binding);
      assert.ok(run, 'Missing reviewed check ' + workflow);
      verifyBranch(workflow, run, gh, env.EASY_REGISTER_BASELINE);
      const current = reviewedRun(runs(workflow), head, workflow, binding);
      assert.equal(current?.id, run.id);
      assert.equal(current.run_attempt, run.run_attempt);
      assert.equal(current.conclusion, run.conclusion);
    }
  } else {
    if (!checkMain(latest, head, wait, minutes, gh)) return null;
    const evidence = verify({ appDir, source: head, gh });
    for (const workflow of gates)
      assert.equal(evidence[workflow]?.source, head);
  }
  const ref = gh(['api', 'repos/' + repository + '/git/ref/heads/main']);
  assert.equal(ref.ref, 'refs/heads/main');
  const main = ref.object.sha;
  for (const sha of [head, ...readObservedMainHeads(env)])
    assertGitHubAncestor(sha, main, gh);
  return main;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    process.env.EASY_OFFLINE_DEMO !== 'true'
  ) {
    const { source, mainHead } = admitWorkflowRelease({
      appDir,
      requireExplicitSource: true,
    });
    requireSameSigningInputs(source, mainHead, {
      readLock: await lockReader(source),
    });
  } else {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const wait = process.argv[2] === '--wait' ? waitForRun : undefined;
    const minutes = waitMinutes(process.argv[3]);
    reportAdmission(
      admitPush(process.env, head, steadyApi, wait, undefined, minutes)
    );
  }
}
