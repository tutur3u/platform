import { selection } from './source.mjs';
import {
  freshReleaseRead,
  requirePinnedSource,
} from '../../../scripts/ci/pinned-source.mjs';
import { reviewedRun, verifyBranch } from './branch-ci.mjs';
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
import { admitWorkflowRelease } from '../../../scripts/ci/workflow-release-admission.mjs';

const appDir = 'apps/easy-learning-center-react-native';
const repository = 'tutur3u/platform';
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];

// Leave time for exact-source evidence and ancestry checks in the 60-minute job.
const waitBudget = 45 * 60 * 1000;

export function waitForRun(id, timeout) {
  try {
    execFileSync('gh', ['run', 'watch', String(id), '--interval', '30'], {
      stdio: 'ignore',
      timeout,
      killSignal: 'SIGKILL',
    });
  } catch (error) {
    if (error.code !== 'ETIMEDOUT') throw error;
  }
}

// Inspect every gate before waiting so a terminal failure takes precedence.
// A watch is only a wake-up. Re-read the latest attempts before admission.
function checkMain(latest, head, wait) {
  const deadline = Date.now() + waitBudget;
  const pending = () =>
    gates
      .map((workflow) => {
        const run = latest(workflow);
        assert.ok(
          run && Number.isSafeInteger(run.id) && run.id > 0,
          'Missing main check ' + workflow
        );
        if (succeeded(run)) return null;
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
  checkout,
  gh,
  wait,
  verify = requireAppReleaseCi,
  pin = requirePinnedSource
) {
  assert.ok(
    env.GITHUB_EVENT_NAME === 'push' ||
      env.GITHUB_EVENT_NAME === 'schedule' ||
      (env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
        env.EASY_OFFLINE_DEMO === 'true')
  );
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  const input = selection(env, checkout);
  const head = input.source;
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
    if (!checkMain(latest, head, wait)) return null;
    const evidence = verify({ appDir, source: head, gh });
    for (const workflow of gates)
      assert.equal(evidence[workflow]?.source, head);
  }
  const pinned = pin({ ...input, gh });
  assert.equal(pinned.source, head);
  assert.equal(pinned.dispatch, checkout);
  const ref = gh(['api', 'repos/' + repository + '/git/ref/heads/main']);
  assert.equal(ref.ref, 'refs/heads/main');
  const main = ref.object.sha;
  for (const sha of [head, pinned.mainHead, ...readObservedMainHeads(env)])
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
    assert.ok(!process.env.EASY_SOURCE_SHA);
    const { source, mainHead } = admitWorkflowRelease({
      appDir,
      requireExplicitSource: true,
    });
    assert.equal(source, mainHead, 'File-only builds require current main');
  } else {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const wait = process.argv[2] === '--wait' ? waitForRun : undefined;
    const main = admitPush(process.env, head, freshReleaseRead, wait);
    if (main && process.env.GITHUB_JOB === 'sign-ios') {
      // A source checkout must never substitute code that sees a signing key.
      execFileSync('git', [
        'diff',
        '--exit-code',
        '--quiet',
        head,
        process.env.SOURCE_SHA,
        '--',
        '.github/actions/select-xcode-ios-sdk',
        appDir + '/distribution',
      ]);
    }
    reportAdmission(main);
  }
}
