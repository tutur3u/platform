import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { diskGate } from './resources-disk-gate';
import type { StorageReport } from './storage-analyze';
import { defaultStorageThresholds } from './storage-headroom';
import { pruneStorage } from './storage-prune';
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
    await mkdir(modules);
    await mkdir(bunDir);
    await writeFile(join(path, 'bun.lock'), '');
    await writeFile(
      bun,
      '#!/bin/sh\n[ "$*" = "install --frozen-lockfile" ] && [ ! -e node_modules ] && [ -z "${TTR_RESOURCES_IGNORE_DISK:-}" ] && printf "installed" > reinstalled\n',
      { mode: 0o700 }
    );
    const env = {
      ...process.env,
      HOME: root,
      PATH: `${bunDir}:${process.env.PATH}`,
      TTR_RESOURCES_MIN_FREE_GIB: '1000000000',
    };
    expect(await diskGate(path, env)).toMatchObject({
      admit: false,
      unknown: false,
    });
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
    });
    expect(result.steps).toMatchObject([{ status: 'done' }]);
    expect(existsSync(modules)).toBe(false);
    expect(await readFile(marker, 'utf8')).toBe('installed');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
