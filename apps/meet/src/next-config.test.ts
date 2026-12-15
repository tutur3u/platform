import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next-intl/plugin', () => ({
  default: () => (config: unknown) => config,
}));

afterEach(() => vi.unstubAllEnvs());

it('keeps denied legacy Meet AI out of rewrites and retains other Web API paths', async () => {
  vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'https://web.example');
  const { default: config } = await import('../next.config');
  const rewrites = await config.rewrites?.();
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error('Expected phased Meet API rewrites');
  }

  for (const { source } of [
    ...rewrites.beforeFiles,
    ...rewrites.afterFiles,
    ...rewrites.fallback,
  ]) {
    const match = getPathMatch(source);
    expect(match('/api/ai/meetings')).toBe(false);
    expect(match('/api/ai/meetings/summary')).toBe(false);
    expect(match('/api/ai/meetings/transcription')).toBe(false);
  }

  const [fallback] = rewrites.fallback;
  const match = getPathMatch(fallback.source);
  for (const path of [
    '/api',
    '/api/ai/chat',
    '/api/ai/meetings-other/summary',
    '/api/v1/workspaces/personal/settings/configs',
  ]) {
    const params = match(path);
    if (!params) throw new Error(`Missing Meet API fallback for ${path}`);
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: true,
      destination: fallback.destination,
      params,
      query: { page: '2' },
    });
    expect(parsedDestination).toMatchObject({
      hostname: 'web.example',
      pathname: path,
      query: { page: '2' },
    });
  }
});
