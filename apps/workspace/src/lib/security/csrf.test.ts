// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { endpoints } from '../../start-bridge/api-registry.bridge.gen';
import { guardWorkspaceApiCsrf } from './csrf';

describe('workspace API CSRF guard', () => {
  it('allows safe methods and rejects cross-site cookie mutations when enforced', () => {
    const safe = new NextRequest('https://tuturuuu.com/api/v1/workspaces', {
      method: 'GET',
      headers: {
        cookie: 'tuturuuu_app_session=token',
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(
      guardWorkspaceApiCsrf(safe, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();

    const crossSite = new NextRequest(
      'https://tuturuuu.com/api/v1/workspaces',
      {
        method: 'POST',
        headers: {
          cookie: 'tuturuuu_app_session=token',
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
      }
    );
    const blocked = guardWorkspaceApiCsrf(crossSite, {
      configuredOrigin: 'https://tuturuuu.com',
      mode: 'enforce',
    });
    expect(blocked?.status).toBe(403);
  });

  it('allows same-origin apex mount and trusted workspace subdomain origins', () => {
    const apex = new NextRequest('https://tuturuuu.com/api/v1/workspaces', {
      method: 'POST',
      headers: {
        cookie: 'tuturuuu_app_session=token',
        origin: 'https://tuturuuu.com',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(
      guardWorkspaceApiCsrf(apex, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();

    const subdomain = new NextRequest(
      'https://workspace.tuturuuu.com/api/v1/workspaces',
      {
        method: 'POST',
        headers: {
          cookie: 'tuturuuu_app_session=token',
          origin: 'https://workspace.tuturuuu.com',
          'sec-fetch-site': 'same-site',
        },
      }
    );
    expect(
      guardWorkspaceApiCsrf(subdomain, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();
  });

  it('requires origin proof on cookie-bearing bearer mutations and logout endpoints', () => {
    const bearerWithCookie = new NextRequest(
      'https://tuturuuu.com/api/v1/workspaces',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer fake-token',
          cookie: 'tuturuuu_app_session=token',
          'sec-fetch-site': 'cross-site',
        },
      }
    );
    expect(
      guardWorkspaceApiCsrf(bearerWithCookie, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })?.status
    ).toBe(403);

    const logoutWithoutCookie = new NextRequest(
      'https://tuturuuu.com/api/auth/logout',
      {
        method: 'POST',
        headers: {
          'sec-fetch-site': 'cross-site',
        },
      }
    );
    expect(
      guardWorkspaceApiCsrf(logoutWithoutCookie, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })?.status
    ).toBe(403);
  });

  it('owns only the public build-info endpoint under /api/*', () => {
    const apiPatterns = endpoints
      .map((entry) => entry.pattern)
      .filter((pattern) => pattern.startsWith('/api/'));
    expect(apiPatterns).toEqual(['/api/build-info']);
  });
});
