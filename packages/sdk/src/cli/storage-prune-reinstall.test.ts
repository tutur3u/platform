import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { diskGate } from './resources-disk-gate';
import type { StorageReport } from './storage-analyze';
import { defaultStorageThresholds, GiB } from './storage-headroom';
import { type Exec, pruneStorage, realExec } from './storage-prune';
import { createRepoFixture } from './storage-test-fixtures';
import { classifyWorktrees } from './storage-worktrees';

it('reinstalls a fenced checkout below the admission floor without a public override', async () => {
  const { repo, root, worktree } = await createRepoFixture();
  try {
    const { path } = await worktree('stale');
    const modules = join(path, 'node_modules');
    const bunDir = join(root, 'bin');
    const bun = join(bunDir, 'bun');
    const marker = join(path, 'reinstalled');
    await mkdir(modules, { mode: 0o700 });
    await mkdir(bunDir);
    await writeFile(join(path, 'bun.lock'), '');
    await writeFile(
      bun,
      '#!/bin/sh\n[ "$*" = "install --frozen-lockfile" ] && [ ! -e node_modules ] && [ -z "${TTR_RESOURCES_IGNORE_DISK:-}" ] && printf "installed" > reinstalled\n',
      { mode: 0o700 }
    );
    const env = {
      HOME: root,
      PATH: bunDir,
    };
    expect(
      await diskGate(path, env, async () => ({
        freeBytes: 40 * GiB,
        totalBytes: 100 * GiB,
        inodeFreePercent: 90,
      }))
    ).toMatchObject({
      admit: false,
      unknown: false,
      reason: expect.stringContaining('below 50.0 GiB'),
    });
    // Redirect the install executable at the process boundary. A Bun-hosted
    // CLI selects process.execPath directly, so PATH alone cannot stub it.
    const exec = vi.fn<Exec>((argv, cwd, env) =>
      realExec([bun, ...argv.slice(1)], cwd, env)
    );
    const report: StorageReport = {
      version: 1,
      generatedAt: new Date().toISOString(),
      platform: process.platform,
      method: 'allocated-dedup',
      thresholds: defaultStorageThresholds,
      volumes: [],
      items: [
        {
          category: 'node-modules-stale',
          path: modules,
          worktree: path,
          uniqueBytes: 1024,
          label: 'stale dependencies',
          allocatedBytes: 1024,
          files: 1,
          truncated: false,
          risk: 'moderate',
        },
      ],
      worktrees: classifyWorktrees({
        repo,
        holds: [],
        cwds: [],
        currentDir: '/',
      }),
      nodeModules: [],
      docker: null,
      tmpOlderThanDays: 3,
      warnings: [],
    };
    const result = pruneStorage({
      report,
      apply: true,
      categories: ['node-modules-stale'],
      paths: [path],
      names: [],
      maxRemoveBytes: 4096,
      olderThanDays: 3,
      holds: () => [],
      cwds: () => [],
      openFiles: () => 'none',
      prs: () => null,
      env,
      exec,
    });
    expect(
      result.steps.map(({ status, reason }) => ({ status, reason }))
    ).toEqual([{ status: 'done', reason: undefined }]);
    expect(existsSync(modules)).toBe(false);
    expect(await readFile(marker, 'utf8')).toBe('installed');
    expect(exec).toHaveBeenCalledExactlyOnceWith(
      [
        process.versions.bun ? process.execPath : bun,
        'install',
        '--frozen-lockfile',
      ],
      path,
      { TTR_RESOURCES_IGNORE_DISK: undefined }
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
