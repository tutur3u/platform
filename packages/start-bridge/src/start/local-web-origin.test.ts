import { NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssetsBinding } from '../core/assets';
import { createBridgeHandler } from './handler';

type Env = { ASSETS: AssetsBinding; INTERNAL_WEB_API_ORIGIN?: string };

const LOCAL_WEB = 'http://localhost:7803';
const FIXED_WEB = 'https://web.tutur3u.com';

async function forwardedTo(env: Partial<Env>) {
  const fetch = vi.fn(async (_request: Request) => new Response('upstream'));
  vi.stubGlobal('fetch', fetch);
  const handle = createBridgeHandler<
    Env,
    { waitUntil(work: Promise<unknown>): void }
  >({
    mounts: {
      app: 'sheets',
      rootHosts: ['sheets.tuturuuu.com'],
      mountHosts: ['tuturuuu.com'],
      basePath: '/sheets',
    },
    proxy: async () => NextResponse.next(),
    start: { fetch: async () => new Response('page') },
    assets: (bindings) => bindings.ASSETS,
    centralApiOrigin: () => 'https://tuturuuu.com',
    webApiOrigin: () => FIXED_WEB,
  });
  await handle(
    new Request('http://localhost:7819/api/v1/workspaces'),
    { ASSETS: { fetch: async () => new Response('asset') }, ...env },
    { waitUntil: vi.fn() }
  );
  return new URL(fetch.mock.calls[0]?.[0].url ?? '').origin;
}

afterEach(() => vi.unstubAllGlobals());

describe('the Web origin of an app with a fixed deployment origin', () => {
  it('is the local Web app in the dev server', async () => {
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    expect(await forwardedTo({ INTERNAL_WEB_API_ORIGIN: LOCAL_WEB })).toBe(
      LOCAL_WEB
    );
    expect(await forwardedTo({})).toBe(FIXED_WEB);
  });

  it.each([undefined, false])(
    'stays the fixed one when the dev constant is %s',
    async (constant) => {
      if (constant !== undefined)
        vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', constant);
      expect(await forwardedTo({ INTERNAL_WEB_API_ORIGIN: LOCAL_WEB })).toBe(
        FIXED_WEB
      );
    }
  );
});
