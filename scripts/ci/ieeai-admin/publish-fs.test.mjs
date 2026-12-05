import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GIT_ENV } from './publish-ancestry-guard.mjs';
import {
  createOutDir,
  newPathOutside,
  pinToolchain,
  protectedRoots,
  readBoundedFile,
  TRUSTED_PATH,
  trustedGit,
  verifyOutDir,
  verifyToolchain,
} from './publish-paths.mjs';
import { hashTree } from './strict-publish.mjs';

function fixture(t) {
  const root = realpathSync(
    mkdtempSync(join(process.env.GUARD_TMP ?? tmpdir(), 'publisher-fs-'))
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const digest = (value) => createHash('sha256').update(value).digest('hex');

function git(dir, ...args) {
  return execFileSync(trustedGit(), ['-C', dir, ...args], {
    env: {
      ...GIT_ENV,
      PATH: TRUSTED_PATH,
      GIT_AUTHOR_NAME: 'fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

function init(dir) {
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  return dir;
}

test('bounded reads accept exact-size bytes and refuse oversized, directory and symlink inputs', (t) => {
  const root = fixture(t);
  const file = join(root, 'readback');
  const link = join(root, 'link');
  writeFileSync(file, 'data');
  symlinkSync(file, link);
  assert.equal(readBoundedFile(file, 4, 'SERVING_UNKNOWN').toString(), 'data');
  assert.throws(() => readBoundedFile(file, 3, 'SERVING_UNKNOWN'), {
    code: 'SERVING_UNKNOWN',
  });
  for (const path of [root, link]) {
    assert.throws(() => readBoundedFile(path, 4, 'SERVING_UNKNOWN'), {
      code: 'SERVING_UNKNOWN',
    });
  }
});

test('a toolchain pin refuses a replacement symlink even when its target has the pinned bytes', (t) => {
  const root = fixture(t);
  const file = join(root, 'tool');
  const original = join(root, 'original');
  writeFileSync(file, 'executable fixture', { mode: 0o700 });
  const pin = pinToolchain(file, [], 'fixture');
  assert.equal(pin.sha256, digest('executable fixture'));
  verifyToolchain(pin);
  renameSync(file, original);
  symlinkSync(original, file);
  assert.throws(() => verifyToolchain(pin), { code: 'TOOLCHAIN_CHANGED' });
});

test('output tree hashing binds regular file bytes and refuses a symlink entry', (t) => {
  const root = fixture(t);
  const out = join(root, 'output');
  const subdir = join(out, 'nested');
  mkdirSync(subdir, { recursive: true });
  writeFileSync(join(out, 'a'), 'first');
  const second = join(subdir, 'b');
  writeFileSync(second, 'second');
  assert.deepEqual(hashTree(out).files, [
    { path: 'a', sha256: digest('first'), bytes: 5 },
    { path: 'nested/b', sha256: digest('second'), bytes: 6 },
  ]);
  symlinkSync(second, join(out, 'link'));
  assert.throws(() => hashTree(out), { code: 'BUILD_FAILED' });
  const link = join(root, 'linked-output');
  symlinkSync(out, link);
  assert.throws(() => hashTree(link), { code: 'OUTPUT_CHANGED' });
});

test('the verified output directory must stay private to the invoking user', (t) => {
  const root = fixture(t);
  const destination = newPathOutside(join(root, 'out'), [], 'out');
  const out = createOutDir(destination, []);
  verifyOutDir(out, []);
  chmodSync(out.path, 0o777);
  assert.throws(() => verifyOutDir(out, []), { code: 'OUTPUT_CHANGED' });
});

test('the Git and common directory ancestor walks protect distinct enclosing repositories', (t) => {
  const root = fixture(t);
  const commonOwner = init(join(root, 'common-owner'));
  const gitOwner = init(join(root, 'git-owner'));
  const original = init(join(commonOwner, 'repository'));
  git(original, 'commit', '--allow-empty', '-qm', 'fixture');
  const candidate = join(root, 'linked-checkout');
  git(original, 'worktree', 'add', '-q', '--detach', candidate);
  const gitDir = join(gitOwner, 'linked-metadata');
  const oldGitDir = git(candidate, 'rev-parse', '--absolute-git-dir');
  const commonDir = join(original, '.git');
  renameSync(oldGitDir, gitDir);
  writeFileSync(join(gitDir, 'commondir'), commonDir + '\n');
  writeFileSync(join(candidate, '.git'), 'gitdir: ' + gitDir + '\n');
  assert.equal(git(candidate, 'rev-parse', '--absolute-git-dir'), gitDir);
  assert.equal(
    git(candidate, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    commonDir
  );
  const roots = protectedRoots(candidate, trustedGit());
  for (const owner of [gitOwner, commonOwner]) {
    assert.throws(
      () => newPathOutside(join(owner, 'receipt'), roots, 'receipt'),
      {
        code: 'OUTPUT_INVALID',
      }
    );
  }
});

test('an empty enclosing .git entry under a real repository refuses ambiguous discovery', (t) => {
  const root = fixture(t);
  const real = init(join(root, 'real'));
  const shadow = join(real, 'shadow');
  mkdirSync(shadow);
  const child = init(join(shadow, 'child'));
  mkdirSync(join(shadow, '.git'));
  assert.equal(git(shadow, 'rev-parse', '--show-toplevel'), real);
  assert.throws(() => protectedRoots(child, trustedGit()), {
    code: 'OUTPUT_INVALID',
    detail: 'cannot resolve the checkout and its Git directories',
  });
});
