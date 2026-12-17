import assert from 'node:assert/strict';
import test from 'node:test';
import {
  admitWorkflowRelease,
  runningReleaseGates,
} from './workflow-release-admission.mjs';

const SOURCE = 'a'.repeat(40);
const GATES = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];

function run(id, status, sha = SOURCE) {
  return {
    id,
    run_number: id,
    run_attempt: 1,
    head_sha: sha,
    head_branch: 'main',
    event: 'push',
    status,
    conclusion: status === 'completed' ? 'success' : null,
    repository: { full_name: 'tutur3u/platform' },
    head_repository: { full_name: 'tutur3u/platform' },
  };
}

// Every gate passed at SOURCE except the ones listed in `running`, whose
// latest attempt is still `in_progress`. Jobs are reported empty, so the
// passed gates cannot satisfy admission on their own either.
function fakeGh({ running = [], unreadable = false } = {}) {
  return (args) => {
    const endpoint = args[1] ?? '';
    if (endpoint === 'repos/tutur3u/platform/git/ref/heads/main')
      return { ref: 'refs/heads/main', object: { sha: SOURCE } };
    for (const [index, workflow] of GATES.entries()) {
      if (
        endpoint.startsWith(
          `repos/tutur3u/platform/actions/workflows/${workflow}/runs?`
        )
      ) {
        if (unreadable && !endpoint.includes('status=success'))
          throw new Error('listing unavailable');
        if (!endpoint.includes(`head_sha=${SOURCE}`))
          return { workflow_runs: [] };
        return {
          workflow_runs: [
            run(
              100 + index,
              running.includes(workflow) ? 'in_progress' : 'completed'
            ),
          ],
        };
      }
    }
    if (/\/actions\/runs\/\d+\/attempts\/\d+\/jobs/u.test(endpoint))
      return { jobs: [] };
    throw new Error(`Unexpected gh endpoint: ${endpoint}`);
  };
}

const git = (args) => {
  if (args[0] === 'rev-parse') return `${SOURCE}\n`;
  if (args[0] === 'ls-tree') return 'apps/mobile\n';
  if (args[0] === 'show') return '{"name":"mobile"}';
  throw new Error(`Unexpected git call: ${args.join(' ')}`);
};

const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: SOURCE,
  SOURCE_SHA: SOURCE,
};

test('runningReleaseGates names the release gates still running at the source', () => {
  assert.deepEqual(
    runningReleaseGates(
      SOURCE,
      fakeGh({ running: ['turbo-unit-tests.yaml', 'type-check.yaml'] })
    ),
    ['TypeScript Type Check', 'Test']
  );
  assert.deepEqual(runningReleaseGates(SOURCE, fakeGh()), []);
});

test('a dispatch that races its gates says which ones are still running', () => {
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/mobile',
        env,
        gh: fakeGh({ running: ['turbo-unit-tests.yaml'] }),
        git,
      }),
    (error) => {
      assert.match(
        error.message,
        new RegExp(
          `^Release CI is still running at ${SOURCE}: Test\\. Dispatch again after it passes\\.`,
          'u'
        )
      );
      return true;
    }
  );
});

test('a dispatch with no running gates keeps the original refusal', () => {
  assert.throws(
    () =>
      admitWorkflowRelease({ appDir: 'apps/mobile', env, gh: fakeGh(), git }),
    (error) => {
      assert.doesNotMatch(error.message, /still running/u);
      return true;
    }
  );
});

test('an unreadable gate listing keeps the original refusal', () => {
  assert.throws(
    () =>
      admitWorkflowRelease({
        appDir: 'apps/mobile',
        env,
        gh: fakeGh({ running: ['turbo-unit-tests.yaml'], unreadable: true }),
        git,
      }),
    (error) => {
      assert.doesNotMatch(error.message, /still running/u);
      return true;
    }
  );
});
