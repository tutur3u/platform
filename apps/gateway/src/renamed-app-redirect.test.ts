import { describe, expect, it, vi } from 'vitest';
import { getAppBasePath } from '../../../packages/utils/src/app-mounts';
import { RESERVED_WORKSPACE_HANDLES } from '../../../packages/utils/src/workspace-handle';
import { handleSubdomainRedirect } from './subdomain-redirect';

const navigation = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };

function setup({ listed = true, bound = true } = {}) {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(`rewise ${new URL(request.url).pathname}`, { status: 200 })
  );
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: listed ? 'apps,rewise' : 'apps',
      ...(bound ? { APP_REWISE: { fetch } } : {}),
    },
  };
}

describe('renamed Rewise host', () => {
  it.each([
    ['/', 'https://tuturuuu.com/mira'],
    ['/personal/c/chat-1?ref=x', 'https://tuturuuu.com/mira'],
    ['/en/personal/new', 'https://tuturuuu.com/mira'],
    ['/vi/personal/tools/t-1', 'https://tuturuuu.com/vi/mira'],
  ])('sends the page %s to Mira', async (path, location) => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request(`https://rewise.tuturuuu.com${path}`, {
        headers: navigation,
      }),
      env
    );

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(location);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('strict-transport-security')).toBe(
      'max-age=63072000'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['/api/v1/workspaces/ws/ai/credits', navigation],
    ['/verify-token?token=t', navigation],
    ['/vi/auth/callback', navigation],
    ['/personal/new', { accept: 'application/json' }],
  ])('hands %s to the bound Rewise Worker', async (path, headers) => {
    const { env, fetch } = setup();
    const response = await handleSubdomainRedirect(
      new Request(`https://rewise.tuturuuu.com${path}`, { headers }),
      env
    );

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('answers 410 for machine paths once the Rewise Worker is retired', async () => {
    const { env } = setup({ bound: false });
    const api = await handleSubdomainRedirect(
      new Request('https://rewise.tuturuuu.com/api/v1/chats', {
        method: 'POST',
      }),
      env
    );
    const page = await handleSubdomainRedirect(
      new Request('https://rewise.tuturuuu.com/personal', {
        headers: navigation,
      }),
      env
    );

    expect(api.status).toBe(410);
    expect(api.headers.get('cache-control')).toBe('no-store');
    expect(api.headers.get('strict-transport-security')).toBe(
      'max-age=63072000'
    );
    expect(page.status).toBe(301);
    expect(page.headers.get('location')).toBe('https://tuturuuu.com/mira');
  });

  it('serves the Rewise Worker unchanged until rewise is listed', async () => {
    const { env, fetch } = setup({ listed: false });
    const response = await handleSubdomainRedirect(
      new Request('https://rewise.tuturuuu.com/personal', {
        headers: navigation,
      }),
      env
    );

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('answers 404 for an unlisted, unbound Rewise host', async () => {
    const { env } = setup({ listed: false, bound: false });
    const response = await handleSubdomainRedirect(
      new Request('https://rewise.tuturuuu.com/personal', {
        headers: navigation,
      }),
      env
    );

    expect(response.status).toBe(404);
  });

  it('uses the normal fallback for another app with an unavailable binding', async () => {
    const response = await handleSubdomainRedirect(
      new Request('https://tasks.tuturuuu.com/personal', {
        headers: navigation,
      }),
      { SUBDOMAIN_REDIRECT_APPS: 'tasks' }
    );

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/tasks/personal'
    );
  });

  it('has no shared-origin mount, and its handle stays reserved', () => {
    expect(getAppBasePath('rewise')).toBeNull();
    expect(RESERVED_WORKSPACE_HANDLES).toContain('rewise');
  });
});
