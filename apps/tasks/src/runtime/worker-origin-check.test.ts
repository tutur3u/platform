// @vitest-environment node
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../cloudflare/worker';

const suppliers = vi.hoisted(() => ({ fetch: vi.fn(), proxy: vi.fn() }));

// Keep Worker, bridge and registry routing real; isolate external services.
vi.mock('../proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../proxy')>()),
  proxy: suppliers.proxy,
}));
vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({
    fetch: () => {
      throw new Error('Unexpected SSR');
    },
  }),
}));

const env = {
  INTERNAL_WEB_API_ORIGIN: 'https://web.example.invalid',
  SUPABASE_SECRET_KEY: 'fictional-test-only',
  TUTURUUU_APP_COORDINATION_SECRET: 'fictional-test-only',
};
const ctx = { waitUntil: vi.fn() };

/** A signed-in write from another page to a route Tasks forwards to Web. */
const write = (origin: string, mode?: string) =>
  worker.fetch(
    new Request('https://tasks.tuturuuu.com/api/workspaces/invitations', {
      headers: {
        cookie: 'tuturuuu_app_session=fixture',
        origin,
        'sec-fetch-site': 'same-site',
      },
      method: 'POST',
    }),
    mode ? { ...env, TTR_ORIGIN_CHECK_TASKS: mode } : env,
    ctx
  );

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('fetch', suppliers.fetch);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  suppliers.proxy
    .mockReset()
    .mockImplementation(async () => NextResponse.next());
  suppliers.fetch
    .mockReset()
    .mockImplementation(async () => Response.json({ owner: 'web' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('writes to Tasks from other first-party pages', () => {
  it.each([
    'https://tuturuuu.com',
    'https://calendar.tuturuuu.com',
    'https://track.tuturuuu.com',
    'https://workspace.tuturuuu.com',
  ])('continues for %s when enforced', async (origin) => {
    const response = await write(origin, 'enforce');
    expect(await response.json()).toEqual({ owner: 'web' });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('refuses a page outside the list when enforced', async () => {
    const response = await write('https://forms.tuturuuu.com', 'enforce');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(suppliers.proxy).not.toHaveBeenCalled();
    expect(suppliers.fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, 'off', 'report'])(
    'continues for a page outside the list with the setting %s',
    async (mode) => {
      const response = await write('https://forms.tuturuuu.com', mode);
      expect(await response.json()).toEqual({ owner: 'web' });
    }
  );
});
