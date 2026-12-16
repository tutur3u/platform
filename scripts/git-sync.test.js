const test = require('node:test');
const assert = require('node:assert/strict');

const { parseArgs, runGitSync } = require('./git-sync.js');

const MAIN_SHA = 'a'.repeat(40);
const PRODUCTION_SHA = 'c'.repeat(40);
const FEATURE_SHA = 'd'.repeat(40);

const sink = { write() {} };
const TEST_WORKTREE_PATH = '/tmp/tuturuuu-git-sync-test';

function runFakeGitSync(git, options = {}) {
  return runGitSync({
    execFile: git.execFile,
    makeTempDir: () => TEST_WORKTREE_PATH,
    removeDir() {},
    stderr: sink,
    stdout: sink,
    tempRoot: '/tmp',
    ...options,
  });
}

function createFakeGit({
  ancestors = [],
  currentBranch = 'feature/work',
  refs = {},
  status = '',
} = {}) {
  let current = currentBranch;
  const calls = [];
  const ancestorSet = new Set(ancestors.map(([base, tip]) => `${base}:${tip}`));
  const gitRefs = {
    'refs/heads/feature/work': FEATURE_SHA,
    'refs/heads/main': MAIN_SHA,
    'refs/heads/production': PRODUCTION_SHA,
    'refs/remotes/origin/main': MAIN_SHA,
    'refs/remotes/origin/production': PRODUCTION_SHA,
    ...refs,
  };

  function localRef(branch) {
    return `refs/heads/${branch}`;
  }

  function remoteRef(remote, branch) {
    return `refs/remotes/${remote}/${branch}`;
  }

  function resolveRef(ref) {
    if (ref === 'HEAD') {
      return gitRefs[localRef(current)];
    }

    if (/^[0-9a-f]{40}$/.test(ref)) {
      return ref;
    }

    if (ref.startsWith('origin/')) {
      return gitRefs[remoteRef('origin', ref.slice('origin/'.length))];
    }

    return gitRefs[localRef(ref)] ?? gitRefs[ref];
  }

  function canFastForward(fromSha, toSha) {
    return fromSha === toSha || ancestorSet.has(`${fromSha}:${toSha}`);
  }

  function canAlreadyContain(localSha, remoteSha) {
    return (
      localSha === remoteSha || ancestorSet.has(`${remoteSha}:${localSha}`)
    );
  }

  function execFile(command, args) {
    assert.equal(command, 'git');
    calls.push(args);

    if (args[0] === 'branch' && args[1] === '--show-current') {
      return `${current}\n`;
    }

    if (args[0] === 'status' && args[1] === '--porcelain=v1') {
      return status;
    }

    if (args[0] === 'fetch') {
      return '';
    }

    if (args[0] === 'worktree' && args[1] === 'add') {
      assert.deepEqual(args.slice(0, 4), [
        'worktree',
        'add',
        '--detach',
        TEST_WORKTREE_PATH,
      ]);
      if (!resolveRef(args[4])) {
        throw new Error(`missing worktree base ${args[4]}`);
      }
      return '';
    }

    if (args[0] === 'worktree' && args[1] === 'remove') {
      assert.deepEqual(args, [
        'worktree',
        'remove',
        '--force',
        TEST_WORKTREE_PATH,
      ]);
      return '';
    }

    if (args[0] === 'show-ref' && args[1] === '--verify') {
      if (!gitRefs[args[3]]) {
        throw new Error(`missing ref ${args[3]}`);
      }
      return '';
    }

    if (args[0] === 'branch' && args[1] === '--track') {
      const branch = args[2];
      const remoteBranch = args[3];
      gitRefs[localRef(branch)] = resolveRef(remoteBranch);
      return '';
    }

    if (args[0] === 'branch' && args[1] === '--force') {
      const branch = args[2];
      const targetSha = resolveRef(args[3]);
      if (!targetSha) {
        throw new Error(`missing revision ${args[3]}`);
      }
      if (branch === current && gitRefs[localRef(branch)] !== targetSha) {
        throw new Error(`cannot force update checked out branch ${branch}`);
      }
      gitRefs[localRef(branch)] = targetSha;
      return '';
    }

    if (args[0] === 'checkout') {
      const branch = args[1];
      if (!gitRefs[localRef(branch)]) {
        throw new Error(`missing branch ${branch}`);
      }
      current = branch;
      return '';
    }

    if (args[0] === 'pull' && args[1] === '--ff-only') {
      const remote = args[2];
      const branch = args[3];
      const localSha = gitRefs[localRef(branch)];
      const remoteSha = gitRefs[remoteRef(remote, branch)];
      if (!localSha || !remoteSha) {
        throw new Error(`missing ${branch}`);
      }
      if (canFastForward(localSha, remoteSha)) {
        gitRefs[localRef(branch)] = remoteSha;
        return '';
      }
      if (canAlreadyContain(localSha, remoteSha)) {
        return '';
      }
      throw new Error(`${branch} cannot pull ${remote}/${branch}`);
    }

    if (args[0] === 'rev-parse') {
      const sha = resolveRef(args[1]);
      if (!sha) {
        throw new Error(`missing revision ${args[1]}`);
      }
      return `${sha}\n`;
    }

    if (args[0] === 'push') {
      const remote = args[1];
      const branch = args[2];
      gitRefs[remoteRef(remote, branch)] = gitRefs[localRef(branch)];
      return '';
    }

    if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      const baseSha = resolveRef(args[2]);
      const tipSha = resolveRef(args[3]);
      if (canFastForward(baseSha, tipSha)) {
        return '';
      }
      throw new Error(`${args[2]} is not an ancestor of ${args[3]}`);
    }

    if (args[0] === 'merge' && args[1] === '--ff-only') {
      const currentSha = resolveRef('HEAD');
      const targetSha = resolveRef(args[2]);
      if (!canFastForward(currentSha, targetSha)) {
        throw new Error(`cannot fast-forward to ${args[2]}`);
      }
      gitRefs[localRef(current)] = targetSha;
      return '';
    }

    throw new Error(`unexpected git command: ${args.join(' ')}`);
  }

  return {
    calls,
    execFile,
    get currentBranch() {
      return current;
    },
    refs: gitRefs,
  };
}

function touchesProduction(git) {
  return git.calls.some((args) =>
    args.some((arg) => String(arg).includes('production'))
  );
}

test('parseArgs supports branch scoping and local-only mode', () => {
  assert.deepEqual(parseArgs(['--only-branch', 'main', '--no-push']), {
    currentBranch: false,
    help: false,
    push: false,
    selectedBranches: ['main'],
  });
});

test('parseArgs de-duplicates comma-separated branch scopes', () => {
  assert.deepEqual(parseArgs(['--only-branch=main,main']), {
    currentBranch: false,
    help: false,
    push: true,
    selectedBranches: ['main'],
  });
});

test('parseArgs supports current branch source mode', () => {
  assert.deepEqual(parseArgs(['--current-branch', '-c', '--no-push']), {
    currentBranch: true,
    help: false,
    push: false,
    selectedBranches: ['main'],
  });
});

test('parseArgs rejects unknown branch scopes', () => {
  assert.throws(
    () => parseArgs(['--only-branch', 'preview']),
    /Unsupported branch "preview"/
  );
});

for (const branch of ['production', 'staging']) {
  test(`parseArgs rejects the retired ${branch} branch`, () => {
    assert.throws(
      () => parseArgs(['--only-branch', branch]),
      new RegExp(`Branch "${branch}" is retired`)
    );
    assert.throws(
      () => parseArgs([`--only-branch=main,${branch}`]),
      new RegExp(`Branch "${branch}" is retired`)
    );
  });

  test(`runGitSync rejects the retired ${branch} branch before any git call`, () => {
    const git = createFakeGit();

    assert.throws(
      () => runFakeGitSync(git, { selectedBranches: [branch] }),
      new RegExp(`Branch "${branch}" is retired`)
    );
    assert.deepEqual(git.calls, []);
  });
}

test('parseArgs rejects empty branch scopes', () => {
  assert.throws(
    () => parseArgs(['--only-branch=,']),
    /Missing value after --only-branch/
  );
});

test('runGitSync refreshes and pushes main only', () => {
  const git = createFakeGit();

  const result = runFakeGitSync(git);

  assert.equal(result.mainSha, MAIN_SHA);
  assert.deepEqual(result.selectedBranches, ['main']);
  assert.deepEqual(result.pushedBranches, ['main']);
  assert.equal(git.currentBranch, 'feature/work');
  assert.equal(git.refs['refs/heads/main'], MAIN_SHA);
  assert.equal(git.refs['refs/remotes/origin/main'], MAIN_SHA);
  assert.equal(git.refs['refs/heads/production'], PRODUCTION_SHA);
  assert.equal(git.refs['refs/remotes/origin/production'], PRODUCTION_SHA);
  assert.equal(touchesProduction(git), false);
  assert.deepEqual(
    git.calls.filter((args) => args[0] === 'push'),
    [['push', 'origin', 'main']]
  );
  assert.deepEqual(
    git.calls.filter((args) => args[0] === 'worktree'),
    [
      ['worktree', 'add', '--detach', TEST_WORKTREE_PATH, 'origin/main'],
      ['worktree', 'remove', '--force', TEST_WORKTREE_PATH],
    ]
  );
});

test('runGitSync works when the retired branches are absent', () => {
  const git = createFakeGit({
    refs: {
      'refs/heads/production': undefined,
      'refs/heads/staging': undefined,
      'refs/remotes/origin/production': undefined,
      'refs/remotes/origin/staging': undefined,
    },
  });

  const result = runFakeGitSync(git);

  assert.deepEqual(result.pushedBranches, ['main']);
  assert.equal(
    git.calls.some((args) =>
      args.some((arg) => /production|staging/.test(String(arg)))
    ),
    false
  );
});

test('runGitSync fast-forwards a stale local main to origin/main', () => {
  const git = createFakeGit({
    ancestors: [[FEATURE_SHA, MAIN_SHA]],
    refs: { 'refs/heads/main': FEATURE_SHA },
  });

  const result = runFakeGitSync(git, { push: false });

  assert.equal(result.mainSha, MAIN_SHA);
  assert.deepEqual(result.pushedBranches, []);
  assert.equal(git.refs['refs/heads/main'], MAIN_SHA);
  assert.equal(
    git.calls.some((args) => args[0] === 'push'),
    false
  );
});

test('runGitSync leaves a dirty current worktree alone', () => {
  const git = createFakeGit({ status: ' M package.json\n?? tmp-file\n' });

  const result = runFakeGitSync(git);

  assert.equal(result.mainSha, MAIN_SHA);
  assert.equal(
    git.calls.some((args) => args[0] === 'status'),
    false
  );
  assert.equal(git.currentBranch, 'feature/work');
});

test('runGitSync can fast-forward main to the current branch head', () => {
  const git = createFakeGit({ ancestors: [[MAIN_SHA, FEATURE_SHA]] });

  const result = runFakeGitSync(git, {
    currentBranch: true,
  });

  assert.equal(result.mainSha, FEATURE_SHA);
  assert.equal(result.sourceBranch, 'feature/work');
  assert.equal(result.sourceSha, FEATURE_SHA);
  assert.deepEqual(result.selectedBranches, ['main']);
  assert.deepEqual(result.pushedBranches, ['main']);
  assert.equal(git.currentBranch, 'feature/work');
  assert.equal(git.refs['refs/heads/main'], FEATURE_SHA);
  assert.equal(git.refs['refs/remotes/origin/main'], FEATURE_SHA);
  assert.equal(touchesProduction(git), false);
  assert.deepEqual(
    git.calls.filter((args) => args[0] === 'push'),
    [['push', 'origin', 'main']]
  );
  assert.deepEqual(
    git.calls.filter((args) => args[0] === 'worktree'),
    [
      ['worktree', 'add', '--detach', TEST_WORKTREE_PATH, FEATURE_SHA],
      ['worktree', 'remove', '--force', TEST_WORKTREE_PATH],
    ]
  );
});

test('runGitSync can fast-forward main to the current branch head locally', () => {
  const git = createFakeGit({ ancestors: [[MAIN_SHA, FEATURE_SHA]] });

  const result = runFakeGitSync(git, {
    currentBranch: true,
    push: false,
  });

  assert.deepEqual(result.pushedBranches, []);
  assert.equal(git.refs['refs/heads/main'], FEATURE_SHA);
  assert.equal(git.refs['refs/remotes/origin/main'], MAIN_SHA);
  assert.equal(
    git.calls.some((args) => args[0] === 'push'),
    false
  );
});

test('runGitSync rejects current branch mode from detached HEAD', () => {
  const git = createFakeGit({ currentBranch: '' });

  assert.throws(
    () => runFakeGitSync(git, { currentBranch: true }),
    /Cannot use --current-branch from detached HEAD/
  );
  assert.equal(
    git.calls.some((args) => args[0] === 'worktree'),
    false
  );
});

test('runGitSync refuses to move main when the current head does not contain it', () => {
  const git = createFakeGit({ ancestors: [] });

  assert.throws(
    () => runFakeGitSync(git, { currentBranch: true }),
    /main cannot fast-forward to feature\/work/
  );
  assert.equal(git.currentBranch, 'feature/work');
  assert.equal(git.refs['refs/heads/main'], MAIN_SHA);
  assert.equal(
    git.calls.some((args) => args[0] === 'push'),
    false
  );
});

test('runGitSync creates a missing local main from its origin tracking ref', () => {
  const git = createFakeGit({
    ancestors: [[MAIN_SHA, FEATURE_SHA]],
    refs: { 'refs/heads/main': undefined },
  });

  runFakeGitSync(git, { currentBranch: true, push: false });

  assert.deepEqual(
    git.calls.filter((args) => args[0] === 'branch' && args[1] === '--track'),
    [['branch', '--track', 'main', 'origin/main']]
  );
  assert.equal(git.refs['refs/heads/main'], FEATURE_SHA);
});
