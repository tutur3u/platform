import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appApiPath, mountedFetch } from './mounted-api';

const WS_ID = '42529372-c669-4833-bb32-2cab1f4ffd83';
const GROUP_ID = 'ba787a5e-4ac4-4e82-8209-1f5478701d9f';

function setAppBase(base: string | undefined) {
  const g = globalThis as Record<string, unknown>;
  if (base === undefined) {
    delete g[APP_BASE_GLOBAL];
  } else {
    g[APP_BASE_GLOBAL] = base;
  }
}

describe('contacts mounted-api', () => {
  afterEach(() => {
    setAppBase(undefined);
    vi.unstubAllGlobals();
  });

  it('prefixes Contacts-owned API routes under /contacts and leaves Web-owned routes root-relative', () => {
    setAppBase('/contacts');

    expect(appApiPath(`/api/v1/workspaces/${WS_ID}/products/options`)).toBe(
      `/contacts/api/v1/workspaces/${WS_ID}/products/options`
    );
    expect(
      appApiPath(
        `/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products`
      )
    ).toBe(
      `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products`
    );
    expect(
      appApiPath(`/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members`)
    ).toBe(
      `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members`
    );
    expect(appApiPath(`/api/v1/workspaces/${WS_ID}/users/feedbacks`)).toBe(
      `/contacts/api/v1/workspaces/${WS_ID}/users/feedbacks`
    );

    // Web-owned routes stay root-relative so the apex gateway routes them to Web.
    expect(appApiPath(`/api/v1/workspaces/${WS_ID}/settings`)).toBe(
      `/api/v1/workspaces/${WS_ID}/settings`
    );
    expect(appApiPath(`/api/v1/workspaces/${WS_ID}/settings/permissions`)).toBe(
      `/api/v1/workspaces/${WS_ID}/settings/permissions`
    );
    expect(appApiPath(`/api/v1/workspaces/${WS_ID}/calendar-settings`)).toBe(
      `/api/v1/workspaces/${WS_ID}/calendar-settings`
    );
  });

  it('preserves root-relative paths on the standalone contacts subdomain', async () => {
    setAppBase('');
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await mountedFetch(`/api/v1/workspaces/${WS_ID}/products/options`, {
      cache: 'no-store',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/workspaces/${WS_ID}/products/options`,
      { cache: 'no-store' }
    );
  });

  it('forwards mounted Contacts paths through global fetch', async () => {
    setAppBase('/contacts');
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await mountedFetch(
      `/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products`,
      { method: 'POST' }
    );

    expect(fetchMock).toHaveBeenCalledWith(
      `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products`,
      { method: 'POST' }
    );
  });
});
