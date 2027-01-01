import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appApiPatterns } from './api-patterns.bridge.gen';
import { centralFirst } from './central-first';

const WEB = 'https://web.example';

function send(path: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => new Response(request.url))
  );
  const handle = createBridgeHandler({
    mounts: { app: 'ai', rootHosts: ['ai.tuturuuu.com'] },
    endpoints: appApiPatterns.map((pattern) => ({
      pattern,
      module: { GET: async () => new Response('local') },
    })),
    centralFirst,
    centralApiOrigin: () => WEB,
    assets: () => ({ fetch: async () => new Response('asset') }),
    start: { fetch: async () => new Response('page') },
    proxy: async () => NextResponse.next(),
  });
  return handle(
    new Request(`https://ai.tuturuuu.com${path}`),
    {},
    { waitUntil: vi.fn() }
  ).then((response) => response.text());
}

afterEach(() => vi.unstubAllGlobals());

describe('AI Studio API ownership', () => {
  it.each([
    '/api/workspaces/invitations',
    '/api/v1/workspaces/acme/settings/permissions',
    '/api/v1/workspaces/acme/users/feedbacks',
    '/api/v1/users/me/profile',
  ])('sends %s to Web', async (path) => {
    expect(await send(`${path}?q=1`)).toBe(`${WEB}${path}?q=1`);
  });

  it.each(['/api/workspaces/acme', '/api/v1/workspaces/acme/ai/credits'])(
    'answers %s itself',
    async (path) => {
      expect(await send(path)).toBe('local');
    }
  );
});
