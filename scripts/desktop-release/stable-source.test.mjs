import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkpoint } from './stable-checkpoint.mjs';
import { packSource, unpackSource } from './stable-source.mjs';

const {
  STABLE_PRIVATE_REPO: repo,
  STABLE_PUBLIC_REPO: workspace,
  STABLE_CHECKPOINT_DIR: dir,
} = process.env;
test(
  'restore the checkpoint from public objects without private parents',
  { skip: !repo || !workspace || !dir },
  () => {
    const { target } = checkpoint(dir);
    const git = (cwd, ...args) =>
      execFileSync('/usr/bin/git', ['-C', cwd, ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      }).trim();
    const base = git(workspace, 'rev-parse', 'HEAD');
    for (const id of [target.sha, target.reviewedSource])
      assert.throws(() => git(workspace, 'cat-file', '-e', id));
    const temp = mkdtempSync(join(tmpdir(), 'snapshot-'));
    try {
      const pack = join(temp, 'source.pack'),
        dest = join(temp, 'source');
      packSource(repo, target, base, pack);
      assert.throws(() =>
        packSource(repo, { ...target, tree: base }, base, join(temp, 'invalid'))
      );
      assert.throws(() =>
        unpackSource(workspace, dest, target, target.sha, pack)
      );
      unpackSource(workspace, dest, target, base, pack);
      assert.equal(git(dest, 'rev-parse', 'HEAD'), target.sha);
      assert.equal(git(dest, 'status', '--porcelain'), '');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
);
