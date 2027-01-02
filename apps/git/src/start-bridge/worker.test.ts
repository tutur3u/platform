import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({
  loadModule: vi.fn(),
  start: vi.fn(),
  proxy: vi.fn(),
}));
vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({ fetch: runtime.start }),
}));
vi.mock('@tuturuuu/start-bridge/function-proxy', () => ({
  createFunctionProxy: () => runtime.proxy,
}));
vi.mock('../proxy', () => ({
  proxy: runtime.proxy,
  config: { matcher: ['/(.*)'] },
}));

import worker from '../../cloudflare/worker';

const ctx = { waitUntil: vi.fn() };
const ASSETS = { fetch: async () => new Response('asset') };
const complete = {
  ASSETS,
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.invalid',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'fixture-publishable',
  SUPABASE_SECRET_KEY: 'fixture-secret',
  TUTURUUU_APP_COORDINATION_SECRET: 'fixture-coordination',
  ENCRYPTION_MASTER_KEY: 'fixture-encryption',
};
const { SUPABASE_SECRET_KEY: _removed, ...missingSecret } = complete;
const PRODUCTION = 'https://git.tuturuuu.com/tutur3u/platform';
const LOCAL = 'http://localhost:3000/tutur3u/platform';

async function expectRefused(url: string, env: typeof missingSecret) {
  const response = await worker.fetch(new Request(url), env, ctx);
  expect(response.status).toBe(500);
  expect(await response.text()).toBe('Internal Server Error');
  expect(runtime.loadModule).not.toHaveBeenCalled();
  expect(runtime.proxy).not.toHaveBeenCalled();
  expect(runtime.start).not.toHaveBeenCalled();
}

beforeEach(() => {
  runtime.loadModule.mockReset().mockResolvedValue({ endpoints: [] });
  runtime.proxy.mockReset().mockImplementation(() => NextResponse.next());
  runtime.start
    .mockReset()
    .mockImplementation(
      async (request: Request) =>
        new Response(`start:${new URL(request.url).pathname}`)
    );
  vi.stubGlobal('__gitTestRsc', { loadModule: runtime.loadModule });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Git Worker startup check', () => {
  it('serves a production request with every binding present', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const response = await worker.fetch(new Request(PRODUCTION), complete, ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('start:/tutur3u/platform');
  });

  it('refuses a missing secret in production before loading routes', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expectRefused(PRODUCTION, missingSecret);
  });

  it('refuses NODE_ENV=development outside the dev server', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await expectRefused(PRODUCTION, missingSecret);
    await expectRefused(LOCAL, missingSecret);
    await expectRefused(PRODUCTION, complete);
  });

  it('lets a local address past the check in the dev server', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    const response = await worker.fetch(new Request(LOCAL), missingSecret, ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('start:/tutur3u/platform');
    expect(runtime.loadModule).toHaveBeenCalledWith('rsc', 'bridge-api');
  });
});
