import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/build-info', () => {
  it('returns public Parley build metadata with appName, commit, commitHash and builtAt', async () => {
    const sha = 'a'.repeat(40);
    const builtAt = '2026-12-16T10:00:00.000Z';
    vi.stubEnv('PLATFORM_BUILD_COMMIT_HASH', sha);
    vi.stubEnv('PLATFORM_BUILD_BUILT_AT', builtAt);

    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store, max-age=0');
    const body = await response.json();
    expect(body).toMatchObject({
      appName: 'parley',
      commit: sha,
      commitHash: sha,
      builtAt,
    });
  });
});
