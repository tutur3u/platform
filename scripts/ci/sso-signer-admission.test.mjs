import assert from 'node:assert/strict';
import test from 'node:test';
import { admitSigner } from './sso-signer-admission.mjs';

const SOURCE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);

/** GitHub's answers for a protected environment and a commit on `main`. */
function world(edit = () => {}) {
  const state = {
    environment: {
      name: 'sso-signer-production',
      can_admins_bypass: false,
      deployment_branch_policy: {
        custom_branch_policies: true,
        protected_branches: false,
      },
      protection_rules: [
        { type: 'branch_policy' },
        { type: 'required_reviewers', reviewers: [{ type: 'User' }] },
      ],
    },
    branches: [{ name: 'main', type: 'branch' }],
    compare: {
      status: 'ahead',
      ahead_by: 1,
      behind_by: 0,
      total_commits: 1,
      base_commit: { sha: SOURCE },
      merge_base_commit: { sha: SOURCE },
      commits: [],
    },
    checks: () => {},
  };
  edit(state);
  const asked = [];
  const gh = ([, path]) => {
    asked.push(path);
    if (path.endsWith('/deployment-branch-policies'))
      return { branch_policies: state.branches };
    if (path.includes('/environments/')) {
      if (!state.environment) throw new Error('HTTP 404 with a private detail');
      return state.environment;
    }
    if (path.endsWith('/git/ref/heads/main'))
      return { ref: 'refs/heads/main', object: { sha: HEAD } };
    assert.ok(path.includes(`/compare/${SOURCE}...${HEAD}`), path);
    return state.compare;
  };
  const releaseCi = (input) => {
    asked.push('checks');
    assert.equal(input.appDir, 'apps/sso-signer');
    assert.equal(input.source, SOURCE);
    state.checks();
  };
  return { asked, gh, releaseCi };
}
const run = (edit = {}) => ({
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_RUN_ATTEMPT: '1',
  SOURCE_SHA: SOURCE,
  ...edit,
});
const red = (state) => {
  state.checks = () => assert.fail('a check is red');
};

test('a green commit on main is admitted for every action', () => {
  for (const action of ['build', 'publish', 'read', 'running', 'stopped']) {
    const github = world();
    admitSigner(action, run(), github);
    assert.equal(
      github.asked.includes('checks'),
      ['publish', 'running'].includes(action),
      action
    );
  }
});

test('no action is admitted from another branch, event or repository', () => {
  for (const action of ['build', 'publish', 'read', 'running', 'stopped'])
    for (const edit of [
      { GITHUB_REF: 'refs/heads/production' },
      { GITHUB_REF: 'refs/tags/release/sso-signer/aaaaaaaaaaaa' },
      { GITHUB_EVENT_NAME: 'push' },
      { GITHUB_REPOSITORY: 'someone/platform' },
    ])
      assert.throws(() => admitSigner(action, run(edit), world()), {
        code: 'ERR_ASSERTION',
      });
  assert.throws(() => admitSigner('start', run(), world()), /Unknown action/u);
});

test('a publish and a start need a green commit on main and a first attempt', () => {
  for (const action of ['publish', 'running']) {
    for (const [edit, rule] of [
      [{ SOURCE_SHA: '' }, /full commit/u],
      [{ SOURCE_SHA: SOURCE.slice(0, 12) }, /full commit/u],
      [{ GITHUB_RUN_ATTEMPT: '2' }, /repeated run/u],
    ])
      assert.throws(() => admitSigner(action, run(edit), world()), rule);
    assert.throws(
      () => admitSigner(action, run(), world(red)),
      /check is red/u
    );
    assert.throws(
      () =>
        admitSigner(
          action,
          run(),
          world((state) => {
            state.compare.status = 'diverged';
            state.compare.behind_by = 1;
          })
        ),
      /not on main/u
    );
  }
});

test('the environment must admit only main, with a reviewer and no bypass', () => {
  for (const [rule, edit] of [
    [/cannot be read/u, (state) => delete state.environment],
    [
      /custom branch policy/u,
      (state) => (state.environment.deployment_branch_policy = null),
    ],
    [/only the main/u, (state) => (state.branches = [])],
    [
      /only the main/u,
      (state) => state.branches.push({ name: 'release/*', type: 'tag' }),
    ],
    [/only the main/u, (state) => (state.branches[0].name = '*')],
    [/only the main/u, (state) => (state.branches[0].type = 'tag')],
    [/reviewer/u, (state) => state.environment.protection_rules.pop()],
    [
      /reviewer/u,
      (state) => (state.environment.protection_rules[1].reviewers = []),
    ],
    [/bypass/u, (state) => (state.environment.can_admins_bypass = true)],
    [/bypass/u, (state) => delete state.environment.can_admins_bypass],
  ])
    for (const action of ['publish', 'read', 'running'])
      assert.throws(
        () => admitSigner(action, run(), world(edit)),
        (error) => rule.test(error.message) && !/private/u.test(error.message)
      );
});

test('a stop waits for no check, setting, commit or first attempt', () => {
  const github = world((state) => {
    red(state);
    state.branches = [];
    state.environment.protection_rules = [];
  });
  admitSigner(
    'stopped',
    run({ SOURCE_SHA: '', GITHUB_RUN_ATTEMPT: '3' }),
    github
  );
  assert.deepEqual(github.asked, [
    'repos/tutur3u/platform/environments/sso-signer-production',
  ]);
  // A missing environment would be created without protection.
  assert.throws(
    () =>
      admitSigner(
        'stopped',
        run(),
        world((state) => delete state.environment)
      ),
    /cannot be read/u
  );
});
