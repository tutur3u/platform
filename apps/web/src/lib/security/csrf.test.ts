// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  guardWebApiCsrf,
  WEB_CSRF_EXEMPTIONS,
  WEB_CSRF_TRUSTED_ORIGINS,
} from './csrf';

const SESSION_COOKIE = 'sb-abc-auth-token=value';

function request(
  path: string,
  headers: Record<string, string>,
  method = 'POST'
) {
  return new NextRequest(`https://tuturuuu.com${path}`, { headers, method });
}

const siblingPost = () =>
  request('/api/v1/workspaces/ws/tasks', {
    cookie: SESSION_COOKIE,
    origin: 'https://meet.tuturuuu.com',
    'sec-fetch-site': 'same-site',
  });

describe('guardWebApiCsrf', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    warn.mockRestore();
  });

  it('is off unless TTR_CSRF_MODE says otherwise', () => {
    vi.stubEnv('TTR_CSRF_MODE', '');

    expect(
      guardWebApiCsrf(siblingPost(), {
        configuredOrigin: 'https://tuturuuu.com',
      })
    ).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('reports but never blocks in report mode', () => {
    vi.stubEnv('TTR_CSRF_MODE', 'report');

    expect(
      guardWebApiCsrf(siblingPost(), {
        configuredOrigin: 'https://tuturuuu.com',
      })
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith('CSRF check failed', {
      method: 'POST',
      mode: 'report',
      origin: 'https://meet.tuturuuu.com',
      reason: 'same-site',
      route: '/api/v1/workspaces/ws/tasks',
      secFetchSite: 'same-site',
    });
  });

  it('logs a repeated failure for the same route, reason and origin once a minute', () => {
    const repeated = () =>
      request('/api/v1/workspaces/ws/repeat', {
        cookie: SESSION_COOKIE,
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      guardWebApiCsrf(repeated(), {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'report',
      });
    }

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('rejects with 403 CSRF_REJECTED in enforce mode', async () => {
    const response = guardWebApiCsrf(siblingPost(), {
      configuredOrigin: 'https://tuturuuu.com',
      mode: 'enforce',
    });

    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({
      code: 'CSRF_REJECTED',
      error: 'Cross-origin request rejected',
    });
  });

  it('accepts the configured public origin when the request arrives on another host', () => {
    const proxied = new NextRequest(
      'https://platform.vercel.example/api/v1/workspaces/ws/tasks',
      {
        headers: { cookie: SESSION_COOKIE, origin: 'https://tuturuuu.com' },
        method: 'POST',
      }
    );

    expect(
      guardWebApiCsrf(proxied, {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();
  });

  it('passes same-origin, bearer-only and cookie-less mutations in enforce mode', () => {
    const cases: Record<string, string>[] = [
      { cookie: SESSION_COOKIE, 'sec-fetch-site': 'same-origin' },
      { authorization: 'Bearer token', 'sec-fetch-site': 'cross-site' },
      {
        authorization: 'Bearer token',
        cookie: SESSION_COOKIE,
        'sec-fetch-site': 'same-origin',
      },
      { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    ];

    for (const headers of cases) {
      expect(
        guardWebApiCsrf(request('/api/v1/things', headers), {
          configuredOrigin: 'https://tuturuuu.com',
          mode: 'enforce',
        })
      ).toBeNull();
    }
  });

  it('does not let a bearer string exempt a cross-origin cookie mutation', () => {
    for (const headers of [
      {
        authorization: 'Bearer junk',
        cookie: SESSION_COOKIE,
        origin: 'https://evil.tuturuuu.com',
        'sec-fetch-site': 'same-site',
      },
      {
        authorization: 'Bearer junk',
        cookie: SESSION_COOKIE,
        origin: 'https://evil.tuturuuu.com',
      },
    ] as Record<string, string>[]) {
      const response = guardWebApiCsrf(
        request('/api/v1/auth/accounts/switch', headers),
        { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
      );
      expect(response?.status).toBe(403);
    }
  });

  it.each([
    '/api/auth/logout',
    '/api/auth/logout/',
    '/api/v1/auth/accounts/logout',
    '/api/v1/auth/accounts/logout-all//',
  ])('holds %s to same-origin even without a session cookie', (path) => {
    for (const headers of [
      { 'sec-fetch-site': 'cross-site' },
      { origin: 'https://evil.example' },
    ] as Record<string, string>[]) {
      expect(
        guardWebApiCsrf(request(path, headers), {
          configuredOrigin: 'https://tuturuuu.com',
          mode: 'enforce',
        })?.status
      ).toBe(403);
    }
    expect(
      guardWebApiCsrf(request(path, { 'sec-fetch-site': 'same-origin' }), {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();
    expect(
      guardWebApiCsrf(
        request(path, {
          authorization: 'Bearer token',
          'sec-fetch-site': 'cross-site',
        }),
        { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
      )
    ).toBeNull();
  });

  it('leaves other cookie-less cross-site mutations admitted', () => {
    expect(
      guardWebApiCsrf(
        request('/api/v1/things', { 'sec-fetch-site': 'cross-site' }),
        { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
      )
    ).toBeNull();
  });

  it('exempts signed provider webhooks only', () => {
    const headers = { cookie: SESSION_COOKIE, 'sec-fetch-site': 'cross-site' };

    expect(
      guardWebApiCsrf(request('/api/v1/webhooks/sepay/secret', headers), {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })
    ).toBeNull();
    expect(
      guardWebApiCsrf(request('/api/v1/webhooksx', headers), {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })?.status
    ).toBe(403);
    expect(WEB_CSRF_EXEMPTIONS.every((entry) => entry.reason.length > 0)).toBe(
      true
    );
  });

  it('trusts the workspace and Drive subdomains and the shared origin without Fetch Metadata', () => {
    const forwarded = (origin: string) =>
      request('/api/v1/workspaces/ws/tasks', {
        cookie: SESSION_COOKIE,
        origin,
      });

    expect(WEB_CSRF_TRUSTED_ORIGINS).toEqual([
      'https://workspace.tuturuuu.com',
      'https://drive.tuturuuu.com',
    ]);
    for (const origin of [
      'https://workspace.tuturuuu.com',
      'https://drive.tuturuuu.com',
      'https://tuturuuu.com',
    ]) {
      expect(
        guardWebApiCsrf(forwarded(origin), {
          configuredOrigin: 'https://tuturuuu.com',
          mode: 'enforce',
        })
      ).toBeNull();
    }
  });

  it.each(['same-site', 'same-origin', undefined])(
    'allows forwarded Meet origin only on the native activity route with %s metadata',
    (site) => {
      const headers = {
        cookie: SESSION_COOKIE,
        origin: 'https://meet.tuturuuu.com',
        ...(site ? { 'sec-fetch-site': site } : {}),
      };
      expect(
        guardWebApiCsrf(request('/api/v1/integrations/upskii/meet', headers), {
          configuredOrigin: 'https://tuturuuu.com',
          mode: 'enforce',
        })
      ).toBeNull();
      if (site !== 'same-origin')
        expect(
          guardWebApiCsrf(
            request('/api/v1/integrations/upskii/link', headers),
            {
              configuredOrigin: 'https://tuturuuu.com',
              mode: 'enforce',
            }
          )?.status
        ).toBe(403);
    }
  );

  it('still rejects lookalike and sibling origins in enforce mode', () => {
    for (const origin of [
      'https://workspace.tuturuuu.com.evil.example',
      'http://workspace.tuturuuu.com',
      'https://workspace.tuturuuu.com:8443',
      'https://other.tuturuuu.com',
      'https://drive.tuturuuu.com.evil.example',
      'http://drive.tuturuuu.com',
      'https://drives.tuturuuu.com',
    ]) {
      expect(
        guardWebApiCsrf(
          request('/api/v1/workspaces/ws/tasks', {
            cookie: SESSION_COOKIE,
            origin,
          }),
          { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
        )?.status
      ).toBe(403);
    }
  });

  it('accepts the exact Drive origin with same-site metadata', () => {
    expect(
      guardWebApiCsrf(
        request('/api/v1/workspaces/ws/storage/objects', {
          cookie: SESSION_COOKIE,
          origin: 'https://drive.tuturuuu.com',
          'sec-fetch-site': 'same-site',
        }),
        { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
      )
    ).toBeNull();
    for (const origin of [
      'https://drive.tuturuuu.com:443',
      'https://user@drive.tuturuuu.com',
      'null',
    ])
      expect(
        guardWebApiCsrf(
          request('/api/v1/workspaces/ws/storage/objects', {
            cookie: SESSION_COOKIE,
            origin,
            'sec-fetch-site': 'same-site',
          }),
          { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
        )?.status
      ).toBe(403);
  });

  it('accepts an exact trusted workspace origin with same-site metadata', () => {
    expect(
      guardWebApiCsrf(
        request('/api/v1/workspaces/ws/tasks', {
          cookie: SESSION_COOKIE,
          origin: 'https://workspace.tuturuuu.com',
          'sec-fetch-site': 'same-site',
        }),
        { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
      )
    ).toBeNull();
  });
  it.each([
    undefined,
    'null',
    'https://other.tuturuuu.com',
    'https://workspace.tuturuuu.com.evil.example',
    'http://workspace.tuturuuu.com',
    'https://workspace.tuturuuu.com:8443',
    'https://workspace.tuturuuu.com/path',
    'https://user@workspace.tuturuuu.com',
    'https://workspace.tuturuuu.com https://evil.example',
  ])(
    'rejects untrusted same-site Origin %s even with a bearer and cookie',
    (origin) => {
      expect(
        guardWebApiCsrf(
          request('/api/v1/things', {
            cookie: SESSION_COOKIE,
            authorization: 'Bearer synthetic-junk',
            'sec-fetch-site': 'same-site',
            ...(origin === undefined ? {} : { origin }),
          }),
          { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
        )?.status
      ).toBe(403);
    }
  );

  it.each(['cross-site', 'none', 'unexpected'])(
    'does not let a trusted Origin override %s metadata',
    (site) => {
      expect(
        guardWebApiCsrf(
          request('/api/v1/things', {
            cookie: SESSION_COOKIE,
            origin: 'https://workspace.tuturuuu.com',
            'sec-fetch-site': site,
          }),
          { configuredOrigin: 'https://tuturuuu.com', mode: 'enforce' }
        )?.status
      ).toBe(403);
    }
  );

  it('admits the desktop account actions on their own paths only', () => {
    const action = {
      cookie: SESSION_COOKIE,
      'x-tuturuuu-account-action': '1',
    };
    const guard = (path: string, headers: Record<string, string>) =>
      guardWebApiCsrf(request(path, headers), {
        configuredOrigin: 'https://tuturuuu.com',
        mode: 'enforce',
      })?.status ?? 200;

    for (const path of [
      '/api/auth/logout',
      '/api/v1/auth/mfa/totp/complete',
    ]) {
      expect(guard(path, action)).toBe(200);
      expect(guard(path, { ...action, origin: 'https://evil.example' })).toBe(
        403
      );
      expect(guard(path, { ...action, 'sec-fetch-site': 'cross-site' })).toBe(
        403
      );
      expect(guard(path, { cookie: SESSION_COOKIE })).toBe(403);
      expect(guard(`${path}/more`, action)).toBe(403);
    }
    expect(guard('/api/v1/workspaces/ws/tasks', action)).toBe(403);
  });

  it('requires exact trusted proof for cookie-less logout from a satellite', () => {
    for (const path of [
      '/api/auth/logout',
      '/api/v1/auth/accounts/logout',
      '/api/v1/auth/accounts/logout-all',
    ]) {
      for (const origin of [
        'https://workspace.tuturuuu.com',
        'https://other.tuturuuu.com',
      ]) {
        const response = guardWebApiCsrf(
          request(path, { origin, 'sec-fetch-site': 'same-site' }),
          {
            configuredOrigin: 'https://tuturuuu.com',
            mode: 'enforce',
          }
        );
        expect(response?.status ?? 200).toBe(
          origin === 'https://workspace.tuturuuu.com' ? 200 : 403
        );
      }
    }
  });
});
