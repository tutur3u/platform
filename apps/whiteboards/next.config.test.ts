import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next-intl/plugin', () => ({
  default: () => (config: unknown) => config,
}));

afterEach(() => vi.unstubAllEnvs());

it('dispatches colliding Web API paths before the dynamic board page', async () => {
  vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'https://web.example');
  const { default: config } = await import('./next.config');
  const rewrites = await config.rewrites?.();
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error('Expected phased Whiteboards API rewrites');
  }

  const earlyRewrites = rewrites.beforeFiles.map(({ source, destination }) => ({
    destination,
    match: getPathMatch(source),
  }));
  const query = { q: ['first', 'second'] };
  for (const path of [
    '/api/ai/chat',
    '/api/ai/chatgpt',
    '/api/ai/executions',
    '/api/ai/generate',
    '/api/ai/mind',
    '/api/auth/callback',
    '/api/auth/dev-login',
    '/api/auth/dev-session',
    '/api/auth/generate-app-tokens',
    '/api/auth/me',
    '/api/cli/sessions',
    '/api/cron/process-immediate-notifications',
    '/api/cron/process-notification-batches',
    '/api/cron/process-post-email-queue',
    '/api/cron/process-report-automation',
    '/api/cron/process-topic-announcement-queue',
    '/api/email/unsubscribe',
    '/api/invite/ExampleCode',
    '/api/notifications/send-immediate',
    '/api/reports/upload-url',
    '/api/time-tracking/export',
    '/api/trpc/user.list,user.details',
    '/api/users/search',
  ]) {
    const rewrite = earlyRewrites.find(({ match }) => match(path));
    const params = rewrite?.match(path);
    if (!rewrite || !params) {
      throw new Error(`Missing early Whiteboards rewrite for ${path}`);
    }
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: true,
      destination: rewrite.destination,
      params,
      query,
    });
    expect(parsedDestination).toMatchObject({
      hostname: 'web.example',
      pathname: path,
      query,
    });
  }

  for (const path of [
    '/api/auth/logout',
    '/api/auth/refresh-app-session',
    '/api/auth/verify-app-token',
    '/api/build-info',
    '/api/workspaces/acme',
    '/api/v1/workspaces/acme/ai/credits',
    '/api/v1/workspaces/acme/avatar',
    '/api/v1/workspaces/acme/avatar/upload-url',
    '/api/ai/chat/channel',
    '/api/auth/other',
    '/api/invite/ExampleCode/extra',
    '/en/acme/board',
  ]) {
    expect(
      earlyRewrites.some(({ match }) => match(path)),
      path
    ).toBe(false);
  }
  expect(rewrites.fallback).toEqual([
    { source: '/api/:path*', destination: 'https://web.example/api/:path*' },
  ]);
});
