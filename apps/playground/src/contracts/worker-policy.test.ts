import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { PRIVATE_ROBOTS_HEADER } from '@tuturuuu/utils/seo';
import { afterEach, describe, expect, it, vi } from 'vitest';
import appConfig from '../../start-bridge.config';
import { centralFirst } from '../start-bridge/central-first';

const HOST = 'https://playground.tuturuuu.com';
const WEB_ORIGIN = 'https://central.invalid';
const FRAMABLE = '/api/v1/workspaces/ws/external-projects/assets/a/webgl';

async function secured(pathname: string) {
  const response = await appConfig.wrapResponse?.(new Response('fixture'), {
    request: new Request(`${HOST}${pathname}`),
    env: {},
    framablePaths: appConfig.framablePaths,
    seoPolicy: null,
  });
  if (!response) throw new Error('Playground has no response policy');
  return response.headers;
}

function fixture() {
  const start = vi.fn(async () => new Response('page'));
  const web = vi.fn(async (_request: Request) => new Response('web'));
  vi.stubGlobal('fetch', web);
  const ctx = { waitUntil: vi.fn() };
  const handle = createBridgeHandler<Record<string, never>, typeof ctx>({
    mounts: {
      app: 'playground',
      rootHosts: ['playground.tuturuuu.com'],
      mountHosts: ['tuturuuu.com'],
      basePath: '/playground',
      ...appConfig.mounts,
    },
    apiOrigin: appConfig.apiOrigin,
    start: { fetch: start },
    proxy: async () => NextResponse.next(),
    endpoints: [
      {
        pattern: '/api/build-info',
        module: { GET: async () => new Response('local') },
      },
    ],
    centralFirst,
    assets: () => undefined,
    centralApiOrigin: () => WEB_ORIGIN,
  });
  const send = (path: string, origin = HOST) =>
    handle(new Request(`${origin}${path}`), {}, ctx);
  return { send, start, web };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('playground Worker policy contract', () => {
  it.each([
    '/',
    '/tool-calling',
    '/api/ai/object-generation',
    '/api/ai/tool-calling',
    '/api/build-info',
    '/api/v1/workspaces/ws/anything',
  ])('denies framing and indexing of %s', async (pathname) => {
    const headers = await secured(pathname);
    expect(headers.get('Content-Security-Policy')).toBe(
      "frame-ancestors 'none'"
    );
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('X-Robots-Tag')).toBe(PRIVATE_ROBOTS_HEADER);
  });

  it('adds no app-specific framable exceptions beyond the platform list', async () => {
    expect(appConfig.framablePaths).toBeUndefined();
    const headers = await secured(FRAMABLE);
    expect(headers.has('X-Frame-Options')).toBe(false);
    expect(headers.get('X-Robots-Tag')).toBe(PRIVATE_ROBOTS_HEADER);
  });

  it('serves local routes itself', async () => {
    const { send, start, web } = fixture();
    const response = await send('/api/build-info');
    expect(await response.text()).toBe('local');
    expect(web).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('proxies unmatched /api paths to web', async () => {
    const { send, start, web } = fixture();
    const response = await send('/api/v1/unknown?ref=a');
    expect(await response.text()).toBe('web');
    expect(web.mock.calls.map(([request]) => request.url)).toEqual([
      `${WEB_ORIGIN}/api/v1/unknown?ref=a`,
    ]);
    expect(start).not.toHaveBeenCalled();
  });

  it('serves loopback addresses only in the running dev server', async () => {
    const { send, start } = fixture();
    const local = ['http://127.0.0.1:3000', 'http://localhost:3000'];
    for (const origin of local)
      expect((await send('/', origin)).status).toBe(404);
    expect(start).not.toHaveBeenCalled();
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const origin of local)
      expect((await send('/', origin)).status).toBe(200);
    expect((await send('/', 'http://foreign.example')).status).toBe(404);
  });

  it('defaults the proxied web origin to production tuturuuu.com', () => {
    const worker = readFileSync(
      join(__dirname, '../../cloudflare/worker.ts'),
      'utf8'
    );
    expect(worker).toContain(
      "env.INTERNAL_WEB_API_ORIGIN ?? 'https://tuturuuu.com'"
    );
  });
});
