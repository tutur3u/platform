// Runs the real selection step against a throwaway repository. The planner and
// the selector are replaced; only the step's own git decision is under test.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const step = readWorkflow('app-builds-affected.yaml').jobs.affected.steps.find(
  ({ id }) => id === 'selection'
);

function select(t, changed, { env = {}, event, removed = [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-builds-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (args, input) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', input }).trim();
  const git = (...args) => run(args);
  let version = 0;
  // Written straight to the index: a Mac keeps `apps` and `Apps` in one folder.
  const commit = (files) => {
    version += 1;
    for (const file of files) {
      const blob = run(['hash-object', '-w', '--stdin'], `${version}\n`);
      git('update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
    }
    git('commit', '--quiet', '--no-verify', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'App Builds Test');
  git('config', 'commit.gpgsign', 'false');
  const base = commit(['apps/web/a.ts', 'packages/ui/b.ts', 'README.md']);
  git('update-ref', 'refs/remotes/origin/main', base);
  for (const file of removed) git('rm', '--quiet', '-r', '--', file);
  commit(changed);
  const bin = path.join(root, '.git', 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'node'),
    '#!/bin/sh\ncase "$1" in *select-programming-apps.mjs) echo "changed=$CODE_CHANGED";; *) echo "{}";; esac\n',
    { mode: 0o755 }
  );
  return spawnSync('bash', ['-c', step.run], {
    cwd: root,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      EVENT_NAME: event,
      BASE_REF: 'main',
      QUEUE_BASE_SHA: base,
      GITHUB_SHA: 'HEAD',
      ...env,
    },
  });
}

for (const event of ['pull_request', 'merge_group']) {
  test(`${event}: git path settings do not change the code decision`, (t) => {
    for (const env of [
      {},
      { GIT_LITERAL_PATHSPECS: '1' },
      { GIT_GLOB_PATHSPECS: '1' },
      { GIT_NOGLOB_PATHSPECS: '1' },
      { GIT_ICASE_PATHSPECS: '1' },
    ])
      for (const [file, changed] of [
        ['apps/web/a.ts', true],
        ['packages/ui/src/deep/c.ts', true],
        ['README.md', false],
        ['Apps/notes.md', false],
      ]) {
        const result = select(t, [file], { env, event });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout.trim(), `changed=${changed}`, file);
      }
  });
}

test('a checkout without app and package files fails', (t) => {
  const result = select(t, ['README.md'], {
    event: 'pull_request',
    removed: ['apps', 'packages'],
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /lists no app or package files/);
});
