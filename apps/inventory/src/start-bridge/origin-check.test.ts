import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInventoryHandler } from './handler';

vi.mock('@tuturuuu/start-bridge/function-proxy', () => ({
  createFunctionProxy: () => async () => NextResponse.next(),
}));
vi.mock('../proxy', () => ({ proxy: async () => NextResponse.next() }));

const save = vi.fn(async () => Response.json({ saved: true }));
const handle = createInventoryHandler({
  start: { fetch: async () => new Response('Not Found', { status: 404 }) },
  endpoints: [{ pattern: '/api/v1/example', module: { POST: save } }],
  publicAssets: new Set(),
});

/** A signed-in write from another page to Inventory's own host. */
const write = (origin: string, mode?: string) => {
  const env = {
    ASSETS: { fetch: async () => new Response('asset') },
    INTERNAL_WEB_API_ORIGIN: 'https://web.fixture.invalid',
    ...(mode ? { TTR_ORIGIN_CHECK_INVENTORY: mode } : {}),
  };
  return handle(
    new Request('https://inventory.tuturuuu.com/api/v1/example', {
      headers: {
        cookie: 'tuturuuu_app_session=fixture',
        origin,
        'sec-fetch-site': 'same-site',
      },
      method: 'POST',
    }),
    env,
    { waitUntil: () => {} }
  );
};

beforeEach(() => {
  save.mockClear();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('writes to Inventory from other first-party pages', () => {
  it('continues for Storefront when enforced', async () => {
    const response = await write('https://storefront.tuturuuu.com', 'enforce');
    expect(await response.json()).toEqual({ saved: true });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('refuses a page outside the list when enforced', async () => {
    const response = await write('https://forms.tuturuuu.com', 'enforce');
    expect(response.status).toBe(403);
    expect(save).not.toHaveBeenCalled();
  });

  it('continues for a page outside the list without the setting', async () => {
    const response = await write('https://forms.tuturuuu.com');
    expect(await response.json()).toEqual({ saved: true });
  });
});
