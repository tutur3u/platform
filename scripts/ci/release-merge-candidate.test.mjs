import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  commitIdentity,
  loadCandidate,
  pushValidatedMain,
  syncProduction,
} from './release-merge-candidate.mjs';

const releaseName = 'release-please--branches--production';
const remoteBranch = `origin/${releaseName}`;
const script = fileURLToPath(
  new URL('./release-merge-candidate.mjs', import.meta.url)
);
const identity = {
  GIT_AUTHOR_NAME: 'Release Fixture',
  GIT_AUTHOR_EMAIL: 'release-fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Release Fixture',
  GIT_COMMITTER_EMAIL: 'release-fixture@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '0',
};

function gitRunner(cwd) {
  return (command, args) =>
    execFileSync(command, args, {
      cwd,
      env: { ...process.env, ...identity },
      encoding: 'utf8',
    }).trim();
}

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'release-merge-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, 'plan');
  const origin = join(root, 'origin.git');
  mkdirSync(workspace);
  const run = gitRunner(workspace);
  const git = (...args) => run('git', args);
  git('init', '-q', '-b', 'main');

  function commit(file) {
    writeFileSync(join(workspace, file), `${file}\n`);
    git('add', '--', file);
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  }

  const production = commit('base.txt');
  git('branch', 'production');
  git('branch', releaseName);
  const main = commit('main.txt');
  git('switch', '-q', releaseName);
  const release = commit('release.txt');
  git('switch', '-q', 'main');
  git('clone', '--quiet', '--bare', workspace, origin);
  git('remote', 'add', 'origin', origin);

  const output = join(root, 'step-output');
  function cli(mode, cwd, env) {
    execFileSync(process.execPath, [script, mode], {
      cwd,
      env: {
        ...process.env,
        ...identity,
        GITHUB_ACTIONS: 'true',
        RUNNER_TEMP: root,
        GITHUB_OUTPUT: output,
        MAIN_SHA: main,
        RELEASE_SHA: release,
        ...env,
      },
      encoding: 'utf8',
    });
  }

  cli('prepare', workspace, {});
  const values = Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('='))
  );
  const expected = { sha: values.sha, tree: values.tree, main, release };
  assert.deepEqual(values, expected);

  function clone(name) {
    const directory = join(root, name);
    git('clone', '--quiet', origin, directory);
    return directory;
  }

  return {
    expected,
    clone,
    cli,
    git,
    output,
    production,
    origin,
    run,
    bundle: join(root, 'release-candidate.bundle'),
  };
}

test('validation checks out the exact candidate and protected loading keeps the trusted checkout', (t) => {
  const f = fixture(t);
  const env = {
    CANDIDATE_SHA: f.expected.sha,
    CANDIDATE_TREE: f.expected.tree,
  };
  const validation = f.clone('validate');
  f.cli('validate-checkout', validation, env);
  const validationGit = gitRunner(validation);
  assert.equal(validationGit('git', ['rev-parse', 'HEAD']), f.expected.sha);
  assert.deepEqual(commitIdentity(validationGit, f.expected.sha), {
    sha: f.expected.sha,
    tree: f.expected.tree,
    parents: [f.expected.main, f.expected.release],
  });
  assert.ok(readFileSync(f.output, 'utf8').includes(`sha=${f.expected.sha}\n`));

  const promotion = f.clone('protected');
  f.cli('load', promotion, { ...env, MERGED_BRANCH: remoteBranch });
  const protectedGit = gitRunner(promotion);
  assert.equal(protectedGit('git', ['rev-parse', 'HEAD']), f.expected.main);
  assert.equal(
    protectedGit('git', ['rev-parse', `${f.expected.sha}^{tree}`]),
    f.expected.tree
  );
});

test('a mismatched validated candidate SHA refuses before the protected push', (t) => {
  const f = fixture(t);
  const run = gitRunner(f.clone('protected'));
  loadCandidate({ run, bundle: f.bundle, expected: f.expected });
  const pushes = [];
  assert.throws(
    () =>
      pushValidatedMain({
        run,
        push: (...args) => pushes.push(args),
        expected: f.expected,
        validated: { ...f.expected, sha: f.expected.main },
        remoteBranch,
      }),
    /Validated candidate SHA differs/u
  );
  assert.deepEqual(pushes, []);
});

test('main promotion accepts the validated tree and uses an exact fast-forward lease', (t) => {
  const f = fixture(t);
  const run = gitRunner(f.clone('protected'));
  loadCandidate({ run, bundle: f.bundle, expected: f.expected });
  const pushes = [];
  const push = (...args) => pushes.push(args);
  const input = {
    run,
    push,
    expected: f.expected,
    validated: f.expected,
    remoteBranch,
  };
  pushValidatedMain(input);
  assert.deepEqual(pushes, [
    [
      `--force-with-lease=refs/heads/main:${f.expected.main}`,
      `${f.expected.sha}:refs/heads/main`,
    ],
  ]);

  // The second parent is also an ancestor of the candidate. A plain
  // fast-forward check would allow it, but this candidate has a different base.
  f.git(
    `--git-dir=${f.origin}`,
    'update-ref',
    'refs/heads/main',
    f.expected.release
  );
  assert.throws(
    () => pushValidatedMain(input),
    /Main advanced; prepare and validate a new candidate/u
  );
  assert.equal(pushes.length, 1);
});

test('a forged candidate tree with the right parents and outputs refuses', (t) => {
  const f = fixture(t);
  const tree = f.git('rev-parse', 'HEAD^{tree}');
  const sha = f.git(
    'commit-tree',
    tree,
    '-p',
    f.expected.main,
    '-p',
    f.expected.release,
    '-m',
    'Wrong merge tree'
  );
  const wrong = { ...f.expected, sha, tree };
  const pushes = [];
  assert.throws(
    () =>
      pushValidatedMain({
        run: f.run,
        push: (...args) => pushes.push(args),
        expected: wrong,
        validated: wrong,
        remoteBranch,
      }),
    /Candidate tree differs from the clean merge/u
  );
  assert.deepEqual(pushes, []);
});

test('production rechecks the gated main SHA and requires a fast-forward', (t) => {
  const f = fixture(t);
  const run = gitRunner(f.clone('protected'));
  const pushes = [];
  const push = (...args) => pushes.push(args);
  loadCandidate({ run, bundle: f.bundle, expected: f.expected });
  syncProduction({
    run,
    push,
    target: f.expected.sha,
    checkedMain: f.expected.main,
    dryRun: true,
  });
  assert.deepEqual(pushes, []);
  syncProduction({ run, push, target: f.expected.main, dryRun: false });
  assert.deepEqual(pushes, [
    [
      `--force-with-lease=refs/heads/production:${f.production}`,
      `${f.expected.main}:refs/heads/production`,
    ],
  ]);
  assert.throws(
    () => syncProduction({ run, push, target: f.production }),
    /Main changed after the release check/u
  );
  f.git(
    `--git-dir=${f.origin}`,
    'update-ref',
    'refs/heads/production',
    f.expected.release
  );
  assert.throws(
    () => syncProduction({ run, push, target: f.expected.main }),
    /merge-base --is-ancestor/u
  );
  assert.equal(pushes.length, 1);
});
