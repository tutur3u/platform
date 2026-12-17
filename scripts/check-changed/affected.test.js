const test = require('node:test');
const assert = require('node:assert/strict');

const {
  turboDryArgs,
  workspacesFromDry,
  selectAffectedWorkspaces,
} = require('./affected.js');

const sha = 'a'.repeat(40);
const workspaces = [
  { workspace: 'packages/types', name: '@tuturuuu/types' },
  { workspace: 'packages/utils', name: '@tuturuuu/utils' },
  { workspace: 'apps/web', name: '@tuturuuu/web' },
  { workspace: 'packages/upstream', name: '@tuturuuu/upstream' },
];

function dry(packages, tasks) {
  return { packages, tasks };
}

test('dry selection stays dry and build-free', () => {
  const args = turboDryArgs(sha);
  assert.equal(args.includes('build'), false);
  assert.ok(args.includes('--concurrency=2'));
  assert.ok(args.includes(`--filter=...[${sha}]`));
  assert.deepEqual(args.slice(0, 4), [
    'run',
    'type-check',
    'test',
    '--dry=json',
  ]);
});

test('dry graph keeps scoped type-check and test packages and drops build prerequisites', () => {
  const selected = workspacesFromDry(
    dry(
      [
        '@tuturuuu/types',
        '@tuturuuu/utils',
        '@tuturuuu/web',
        '@tuturuuu/upstream',
      ],
      [
        {
          task: 'build',
          package: '@tuturuuu/upstream',
          directory: 'packages/upstream',
          resolvedTaskDefinition: { dependsOn: ['^build'] },
        },
        {
          task: 'type-check',
          package: '@tuturuuu/types',
          directory: 'packages/types',
          resolvedTaskDefinition: { dependsOn: ['^build', '^type-check'] },
        },
        {
          task: 'type-check',
          package: '@tuturuuu/utils',
          directory: 'packages/utils',
        },
        {
          task: 'test',
          package: '@tuturuuu/web',
          directory: 'apps/web',
          dependencies: [
            '@tuturuuu/utils#type-check',
            '@tuturuuu/upstream#build',
          ],
        },
      ]
    ),
    workspaces
  );
  assert.deepEqual(selected, ['apps/web', 'packages/types', 'packages/utils']);
});

test('packages outside the filter scope are not selected from prerequisite tasks', () => {
  const selected = workspacesFromDry(
    dry(
      ['@tuturuuu/web'],
      [
        {
          task: 'type-check',
          package: '@tuturuuu/upstream',
          directory: 'packages/upstream',
        },
        {
          task: 'type-check',
          package: '@tuturuuu/web',
          directory: 'apps/web',
          dependencies: [
            '@tuturuuu/upstream#type-check',
            '@tuturuuu/upstream#build',
          ],
        },
      ]
    ),
    workspaces
  );
  assert.deepEqual(selected, ['apps/web']);
});

test('a dry graph without a package scope fails closed', () => {
  assert.equal(workspacesFromDry({ tasks: [] }, workspaces), null);
});

test('planning uses the local cache rules of the run, whatever the shell sets', () => {
  const calls = [];
  const failed = selectAffectedWorkspaces({
    root: '/tmp/missing-turbo-root',
    mergeBase: sha,
    env: {
      TURBO_TOKEN: 'present',
      TURBO_TEAM: 'present',
      TURBO_CACHE: 'remote:rw',
      PATH: process.env.PATH,
    },
    workspaces,
    spawn: (_command, args, options) => {
      calls.push({ args, env: options.env });
      return { status: 1, stdout: '', stderr: 'nope' };
    },
  });
  assert.equal(failed.ok, false);
  const [{ args, env }] = calls;
  assert.ok(args.includes('--dry=json'));
  // A remote-only shell may not read the local cache, as in the run itself.
  assert.ok(args.includes('--cache=local:'));
  assert.equal(env.TURBO_CONCURRENCY, '2');
  assert.equal(env.TURBO_TOKEN, undefined);

  const invalid = selectAffectedWorkspaces({
    root: '/tmp/missing-turbo-root',
    mergeBase: 'not a sha',
    workspaces,
    spawn: () => assert.fail('must not spawn'),
  });
  assert.equal(invalid.ok, false);
});
