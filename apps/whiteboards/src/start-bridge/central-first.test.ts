// @vitest-environment node
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { appApiPatterns } from './api-patterns.bridge.gen';
import { centralFirst } from './central-first';

const WEB = 'https://web.example';
const HOST = 'https://whiteboards.tuturuuu.com';

function fixture() {
  const start = vi.fn(async () => new Response('page'));
  const web = vi.fn(async (request: Request) => new Response(request.url));
  vi.stubGlobal('fetch', web);
  const handle = createBridgeHandler({
    mounts: { app: 'whiteboards', rootHosts: [], ...config.mounts },
    endpoints: appApiPatterns.map((pattern) => ({
      pattern,
      module: { GET: async () => new Response('local') },
    })),
    centralFirst,
    centralApiOrigin: () => WEB,
    assets: () => undefined,
    start: { fetch: start },
    proxy: async () => NextResponse.next(),
  });
  const send = (path: string, origin = HOST) =>
    handle(new Request(`${origin}${path}`), {}, { waitUntil: vi.fn() });
  return { send, start, web };
}

afterEach(() => vi.unstubAllGlobals());

describe('Whiteboards API ownership', () => {
  // Each path has the shape of the board page, /[locale]/[wsId]/[boardId].
  it.each([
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
    '/api/workspaces/invitations',
    '/api/v1/workspaces/acme/settings/permissions',
    '/api/v1/workspaces/acme/users/feedbacks',
    '/api/v1/workspaces/acme/whiteboards',
  ])('sends %s to Web, not to a page', async (path) => {
    const { send, start, web } = fixture();
    const response = await send(`${path}?q=first&q=second`);
    expect(await response.text()).toBe(`${WEB}${path}?q=first&q=second`);
    expect(web).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    '/api/auth/logout',
    '/api/auth/refresh-app-session',
    '/api/auth/verify-app-token',
    '/api/build-info',
    '/api/workspaces/acme',
    '/api/v1/workspaces/acme/ai/credits',
    '/api/v1/workspaces/acme/avatar',
    '/api/v1/workspaces/acme/avatar/upload-url',
  ])('answers %s itself', async (path) => {
    const { send, start, web } = fixture();
    expect(await (await send(path)).text()).toBe('local');
    expect(web).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('serves loopback addresses only in the running dev server', async () => {
    const { send, start } = fixture();
    const local = ['http://127.0.0.1:7837', 'http://localhost:7837'];
    for (const origin of local)
      expect((await send('/en/acme/board', origin)).status).toBe(404);
    expect(start).not.toHaveBeenCalled();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const origin of local)
      expect((await send('/en/acme/board', origin)).status).toBe(200);
    const foreign = await send('/en/acme/board', 'http://foreign.example');
    expect(foreign.status).toBe(404);
  });
});
