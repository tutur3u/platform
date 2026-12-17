import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { createAppBaseResolver } from '@tuturuuu/start-bridge/start/app-base';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';
import { appApiPatterns } from './api-patterns.bridge.gen';
import { endpoints } from './api-registry.bridge.gen';
import { centralFirst } from './central-first';

const accounts = '/api/v1/infrastructure/internal-accounts';
const employees = `${accounts}/employees`;
const web = 'https://web.example.com';
const resolver = createAppBaseResolver(appApiPatterns, centralFirst);
const handle = createBridgeHandler({
  mounts: { app: 'infrastructure', rootHosts: [], ...config.mounts },
  endpoints,
  centralFirst,
  centralApiOrigin: () => web,
  assets: () => undefined,
  start: { fetch: () => new Response(null, { status: 404 }) },
  // Exercise dispatch after the session and API guards admit a request.
  proxy: async () => NextResponse.next(),
});

afterEach(() => vi.unstubAllGlobals());

const origins = [
  'https://infrastructure.tuturuuu.com',
  'https://tuturuuu.com/admin',
];

describe.each(origins)('Admin API ownership at %s', (base) => {
  it.each([
    ['GET', employees],
    ['POST', employees],
    ['GET', `${employees}/example`],
    ['POST', `${employees}/example/restore`],
    ['GET', '/api/workspaces/invitations'],
    ['GET', '/api/v1/workspaces/example/settings/permissions'],
    ['GET', '/api/v1/workspaces/example/users/feedbacks'],
    ['GET', '/api/v1/rate-limit-appeals'],
    ['GET', '/api/v1/workspaces'],
  ] as const)('forwards %s %s to Web', async (method, path) => {
    const upstream = vi.fn(async (req: Request) => new Response(req.url));
    vi.stubGlobal('fetch', upstream);
    const response = await handle(
      new Request(`${base}${path}?page=2`, {
        method,
        headers: { origin: new URL(base).origin },
      }),
      {},
      { waitUntil: vi.fn() }
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(`${web}${path}?page=2`);
    expect(upstream.mock.calls[0]?.[0].method).toBe(method);
    expect(resolver.owns(path)).toBe(false);
  });

  it('keeps user account edits local', async () => {
    const path = `${accounts}/00000000-0000-4000-8000-000000000001`;
    expect(resolver.owns(path)).toBe(true);
    vi.stubGlobal('fetch', vi.fn());
    const response = await handle(
      new Request(`${base}${path}`, { method: 'OPTIONS' }),
      {},
      { waitUntil: vi.fn() }
    );
    expect(response.headers.get('Allow')).toContain('PATCH');
  });
});
