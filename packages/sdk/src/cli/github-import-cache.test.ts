import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { fetchGithubIssues } from './github-import-source';

it('reuses fresh cache pages and replaces expired pages', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'ttr-github-import-cache-'));
  const response = (number: number) =>
    JSON.stringify({
      data: {
        repository: {
          issues: {
            nodes: [{ number }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    });
  const runGh = vi
    .fn()
    .mockResolvedValueOnce(response(1))
    .mockResolvedValueOnce(response(2));
  const options = {
    cacheDir,
    runGh,
    repo: 'example/project',
    state: 'all',
  } as const;

  try {
    await expect(fetchGithubIssues(options)).resolves.toEqual([{ number: 1 }]);
    await expect(fetchGithubIssues(options)).resolves.toEqual([{ number: 1 }]);
    expect(runGh).toHaveBeenCalledTimes(1);
    const [page] = await readdir(cacheDir);
    await utimes(join(cacheDir, page!), 0, 0);
    await expect(fetchGithubIssues(options)).resolves.toEqual([{ number: 2 }]);
    expect(runGh).toHaveBeenCalledTimes(2);
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
});
