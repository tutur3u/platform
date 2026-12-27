import { reviewedRun, verifyBranch } from './branch-ci.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  assertGitHubAncestor,
  githubApi,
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

export function admitPush(env, head, gh, wait, verify = requireAppReleaseCi) {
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
    if (wait) {
      for (const workflow of gates) {
        const run = latest(workflow);
        assert.ok(
          run && Number.isSafeInteger(run.id),
          'Missing main check ' + workflow
        );
        if (run.status !== 'completed') wait(run.id);
      }
    }
    for (const workflow of gates) {
      assert.ok(
        succeeded(latest(workflow)),
        workflow + ' must pass at ' + head
      );
    }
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
    assert.equal(source, mainHead, 'File-only builds require current main');
  } else {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const wait =
      process.argv[2] === '--wait' && process.env.GITHUB_EVENT_NAME === 'push'
        ? (id) =>
            execFileSync(
              'gh',
              ['run', 'watch', String(id), '--exit-status', '--interval', '30'],
              { stdio: 'ignore' }
            )
        : undefined;
    writeMainHeadOutput(admitPush(process.env, head, githubApi, wait));
  }
}
