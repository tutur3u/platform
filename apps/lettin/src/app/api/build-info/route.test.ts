// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('lettin /api/build-info', () => {
  it('returns the public lettin build identity with no-store caching', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toContain('no-store');

    const body = (await response.json()) as {
      appName?: string;
      builtAt?: string;
      commit?: string;
      commitHash?: string;
      shortCommitHash?: string;
    };
    expect(body.appName).toBe('lettin');
    expect(typeof body.commit).toBe('string');
    expect(body.commit).toBe(body.commitHash);
    expect(typeof body.commitHash).toBe('string');
    expect(typeof body.shortCommitHash).toBe('string');
    expect(typeof body.builtAt).toBe('string');
  });
});
