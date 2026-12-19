import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  decideTrust,
  gitRunner,
  releaseTagTrust,
} from './release-tag-trust.mjs';

let root;
let origin;
let work;
let onMain;
let offMain;

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commit(cwd, message) {
  git(cwd, 'commit', '--allow-empty', '-q', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

// The uppercase lookalike below is only a lookalike when the 12-hex prefix
// has a letter: an all-digit prefix uppercases to itself, the real tag. The
// SHA depends on the commit time, so reword the commit until it has one.
function commitWithLetterPrefix(cwd, message) {
  let sha = commit(cwd, message);
  for (let n = 1; !/[a-f]/u.test(sha.slice(0, 12)); n++) {
    git(
      cwd,
      'commit',
      '--amend',
      '--allow-empty',
      '-q',
      '-m',
      `${message} ${n}`
    );
    sha = git(cwd, 'rev-parse', 'HEAD');
  }
  return sha;
}

function clone(sha) {
  // The build job checks out only the source commit, without tags or main.
  const dir = mkdtempSync(path.join(root, 'job-'));
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', sha);
  git(dir, 'checkout', '-q', '--detach', sha);
  return dir;
}

const tagRef = (app, sha) => `refs/tags/release/${app}/${sha.slice(0, 12)}`;

before(() => {
  root = mkdtempSync(path.join(tmpdir(), 'release-tag-trust-'));
  origin = path.join(root, 'origin.git');
  work = path.join(root, 'work');
  git(root, 'init', '-q', '--bare', origin);
  git(root, 'init', '-q', '-b', 'main', work);
  git(work, 'config', 'user.email', 'ci@example.invalid');
  git(work, 'config', 'user.name', 'ci');
  git(work, 'config', 'uploadpack.allowFilter', 'true');
  git(work, 'remote', 'add', 'origin', origin);
  onMain = commitWithLetterPrefix(work, 'base');
  commit(work, 'head');
  git(work, 'checkout', '-q', '-b', 'side', onMain);
  offMain = commit(work, 'off main');
  git(work, 'checkout', '-q', 'main');
  git(work, 'tag', 'release/git/' + onMain.slice(0, 12), onMain);
  git(
    work,
    'tag',
    '-a',
    '-m',
    'annotated',
    'release/learn/' + onMain.slice(0, 12),
    onMain
  );
  git(work, 'tag', 'release/git/' + offMain.slice(0, 12), offMain);
  // A tag whose name claims onMain but points at the off-main commit.
  git(work, 'tag', 'release/nova/' + onMain.slice(0, 12), offMain);
  git(work, 'push', '-q', 'origin', 'main', 'side', '--tags');
  git(origin, 'config', 'uploadpack.allowFilter', 'true');
});

after(() => rmSync(root, { recursive: true, force: true }));

const dispatch = (app, ref, sha, cwd = clone(sha)) =>
  releaseTagTrust({
    app,
    ref,
    sha,
    event: 'workflow_dispatch',
    git: gitRunner(cwd),
  });

test('a dispatched lightweight release tag on main is trusted', () => {
  assert.deepEqual(dispatch('git', tagRef('git', onMain), onMain), {
    trusted: true,
    reason: `release/git/${onMain.slice(0, 12)} verified on origin/main`,
  });
});

test('an annotated release tag peels to its commit', () => {
  assert.equal(
    dispatch('learn', tagRef('learn', onMain), onMain).trusted,
    true
  );
});

test('a branch ref is not a release tag and is not trusted by this check', () => {
  const refuse = () => {
    throw new Error('git must not run for a branch ref');
  };
  for (const ref of [
    'refs/heads/main',
    'refs/pull/1/merge',
    'refs/tags/v1.0.0',
  ]) {
    assert.deepEqual(
      releaseTagTrust({
        app: 'git',
        ref,
        sha: onMain,
        event: 'push',
        git: refuse,
      }),
      { trusted: false, reason: 'not a release tag' }
    );
  }
});

test('a release tag for another app is refused', () => {
  assert.throws(
    () => dispatch('infrastructure', tagRef('git', onMain), onMain),
    /names git, not infrastructure/
  );
});

test('a release tag outside workflow_dispatch is refused', () => {
  for (const event of ['push', 'pull_request', 'workflow_call', 'schedule']) {
    assert.throws(
      () =>
        releaseTagTrust({
          app: 'git',
          ref: tagRef('git', onMain),
          sha: onMain,
          event,
          git: gitRunner(clone(onMain)),
        }),
      /only on workflow_dispatch/
    );
  }
});

test('lookalike release tags are refused', () => {
  const sha12 = onMain.slice(0, 12);
  assert.notEqual(sha12.toUpperCase(), sha12, 'fixture prefix needs a letter');
  for (const ref of [
    `refs/tags/release/git/${onMain.slice(0, 13)}`,
    `refs/tags/release/git/${sha12.toUpperCase()}`,
    `refs/tags/release/git/${sha12}/extra`,
    `refs/tags/release/git-x/${sha12}`,
    `refs/tags/release/Git/${sha12}`,
    `refs/tags/release//${sha12}`,
    `refs/tags/release/git/${sha12}^{}`,
  ]) {
    assert.throws(
      () => dispatch('git', ref, onMain),
      /malformed|names|not git/,
      ref
    );
  }
});

test('a tag prefix that does not match GITHUB_SHA is refused', () => {
  const ref = `refs/tags/release/git/${offMain.slice(0, 12)}`;
  assert.throws(() => dispatch('git', ref, onMain), /does not match/);
});

test('a tag whose name claims the SHA but points elsewhere is refused', () => {
  assert.throws(
    () => dispatch('nova', tagRef('nova', onMain), onMain),
    /peels to [a-f0-9]{40}, not/
  );
});

test('a tag that does not exist on origin is refused', () => {
  assert.throws(
    () => dispatch('mind', tagRef('mind', onMain), onMain),
    /cannot fetch/
  );
});

test('a release tag on a commit that is not on main is refused', () => {
  assert.throws(
    () => dispatch('git', tagRef('git', offMain), offMain),
    /is not an ancestor of origin\/main/
  );
});

test('a missing origin/main refuses the release tag', () => {
  const dir = clone(onMain);
  // Answer every fetch and peel except reading main.
  const real = gitRunner(dir);
  const noMain = (args) => {
    if (args.includes('+refs/heads/main:refs/remotes/origin/main')) {
      throw new Error("couldn't find remote ref refs/heads/main");
    }
    return real(args);
  };
  assert.throws(
    () =>
      releaseTagTrust({
        app: 'git',
        ref: tagRef('git', onMain),
        sha: onMain,
        event: 'workflow_dispatch',
        git: noMain,
      }),
    /cannot read origin\/main/
  );
});

test('an invalid app or GITHUB_SHA is refused before git runs', () => {
  const refuse = () => {
    throw new Error('git must not run');
  };
  const ref = tagRef('git', onMain);
  for (const app of ['', 'Git', '-git', 'git/x', undefined]) {
    assert.throws(
      () =>
        releaseTagTrust({
          app,
          ref,
          sha: onMain,
          event: 'workflow_dispatch',
          git: refuse,
        }),
      /invalid app/
    );
  }
  assert.throws(
    () =>
      releaseTagTrust({
        app: 'git',
        ref,
        sha: onMain.slice(0, 39),
        event: 'workflow_dispatch',
        git: refuse,
      }),
    /invalid GITHUB_SHA/
  );
});

test('the branch rule and the tag check combine', () => {
  const env = (over) => ({
    BRANCH_TRUSTED: 'false',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: onMain,
    GITHUB_EVENT_NAME: 'push',
    ...over,
  });
  assert.equal(
    decideTrust(env({ BRANCH_TRUSTED: 'true' }), 'git', gitRunner(work))
      .trusted,
    true
  );
  assert.equal(decideTrust(env({}), 'git', gitRunner(work)).trusted, false);
  assert.equal(
    decideTrust(
      env({
        GITHUB_REF: tagRef('git', onMain),
        GITHUB_EVENT_NAME: 'workflow_dispatch',
      }),
      'git',
      gitRunner(clone(onMain))
    ).trusted,
    true
  );
  assert.throws(() =>
    decideTrust(
      env({
        GITHUB_REF: tagRef('git', offMain),
        GITHUB_SHA: offMain,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
      }),
      'git',
      gitRunner(clone(offMain))
    )
  );
});

test('a release tag in any letter case is refused, not skipped', () => {
  const refuse = () => {
    throw new Error('git must not run for a malformed tag');
  };
  const sha12 = onMain.slice(0, 12);
  for (const ref of [
    `refs/tags/Release/roadmap/${sha12}`,
    `refs/tags/RELEASE/roadmap/${sha12}`,
    `refs/TAGS/release/roadmap/${sha12}`,
    `REFS/tags/release/roadmap/${sha12}`,
    'refs/tags/Release/roadmap/anything',
  ]) {
    assert.throws(
      () =>
        releaseTagTrust({
          app: 'roadmap',
          ref,
          sha: onMain,
          event: 'workflow_dispatch',
          git: refuse,
        }),
      /malformed release tag/,
      ref
    );
  }
});

test('the CLI writes TRUSTED for later steps and fails closed on a bad tag', () => {
  const dir = mkdtempSync(path.join(root, 'cli-'));
  const envFile = path.join(dir, 'env');
  const outFile = path.join(dir, 'out');
  writeFileSync(envFile, '');
  writeFileSync(outFile, '');
  const script = fileURLToPath(
    new URL('./release-tag-trust.mjs', import.meta.url)
  );
  const run = (env, cwd = dir) =>
    spawnSync(process.execPath, [script, 'git'], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_ENV: envFile,
        GITHUB_OUTPUT: outFile,
        GITHUB_SHA: onMain,
        ...env,
      },
    });

  const branch = run({
    BRANCH_TRUSTED: 'true',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
  });
  assert.equal(branch.status, 0, branch.stderr);
  assert.equal(readFileSync(envFile, 'utf8'), 'TRUSTED=true\n');
  assert.equal(readFileSync(outFile, 'utf8'), 'trusted=true\n');

  const tag = run(
    {
      GITHUB_REF: tagRef('git', onMain),
      GITHUB_EVENT_NAME: 'workflow_dispatch',
    },
    clone(onMain)
  );
  assert.equal(tag.status, 0, tag.stderr);
  assert.match(readFileSync(envFile, 'utf8'), /TRUSTED=true\nTRUSTED=true\n$/u);

  writeFileSync(envFile, '');
  const off = run(
    {
      GITHUB_REF: tagRef('git', offMain),
      GITHUB_SHA: offMain,
      GITHUB_EVENT_NAME: 'workflow_dispatch',
    },
    clone(offMain)
  );
  assert.equal(off.status, 1);
  assert.match(off.stderr, /::error::.*not an ancestor of origin\/main/u);
  assert.equal(
    readFileSync(envFile, 'utf8'),
    '',
    'a refused tag writes no TRUSTED'
  );
});
