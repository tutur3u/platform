import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next-intl/plugin', () => ({
  default: () => (config: unknown) => config,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  ['https://web.internal.example/', 'https://web.internal.example'],
  ['https://cms-preview.vercel.app', 'https://tuturuuu.com'],
])(
  'routes chat early with CMS origin selection for %s',
  async (candidate, web) => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_URL', 'cms-preview.vercel.app');
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', candidate);
    vi.stubEnv('NEXT_PUBLIC_WEB_APP_URL', 'https://cms-preview.vercel.app');
    vi.stubEnv('WEB_APP_URL', 'https://cms-preview.vercel.app');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://cms-preview.vercel.app');

    const { default: config } = await import('./next.config');
    const rewrites = await config.rewrites?.();
    if (!rewrites || Array.isArray(rewrites)) {
      throw new Error('Expected phased CMS API rewrites');
    }

    const earlyMatch = (path: string) =>
      rewrites.beforeFiles.find(({ source }) => getPathMatch(source)(path));
    expect(earlyMatch('/api/ai/chat')).toEqual({
      source: '/api/ai/chat',
      destination: `${web}/api/ai/chat`,
    });
    expect(earlyMatch('/api/auth/refresh-app-session')).toBeUndefined();
    expect(earlyMatch('/api/ai/chatgpt')).toBeUndefined();
    expect(rewrites.fallback).toEqual([
      { source: '/api/:path*', destination: `${web}/api/:path*` },
    ]);
  }
);
