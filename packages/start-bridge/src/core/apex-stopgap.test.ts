import { describe, expect, it } from 'vitest';
import {
  APEX_STOPGAP_HOST,
  apexStopgapRedirect,
  hasCentralSessionCookie,
} from './apex-stopgap';

const LEARN_CONFIG = {
  basePath: '/learn',
  destinationOrigin: 'https://learn.tuturuuu.com',
  mode: 'session-only' as const,
  publicAssets: new Set(['/robots.txt', '/sitemap.xml', '/custom-static']),
};

const SESSION_HEADERS = {
  cookie: 'sb-nzamlzqfdwaaxdefwraj-auth-token.0=base64-fixture-token',
};

describe('hasCentralSessionCookie', () => {
  it('detects every central session cookie form with a non-empty value', () => {
    const names = [
      '__Host-ttr_session',
      'sb-nzamlzqfdwaaxdefwraj-auth-token',
      'sb-nzamlzqfdwaaxdefwraj-auth-token.0',
      '__Secure-sb-nzamlzqfdwaaxdefwraj-auth-token.1',
      '__Host-sb-nzamlzqfdwaaxdefwraj-auth-token',
      'tuturuuu_web_app_session',
      'tuturuuu_web_app_session_refresh',
      'tuturuuu_app_session',
      'tuturuuu_app_session_refresh',
      '__Host-tuturuuu_web_app_session',
      '__Secure-tuturuuu_app_session.0',
    ];
    for (const name of names) {
      expect(hasCentralSessionCookie(`NEXT_LOCALE=vi; ${name}=value`)).toBe(
        true
      );
    }
  });

  it('ignores absent, empty, locale and logout-fence cookies', () => {
    expect(hasCentralSessionCookie(null)).toBe(false);
    expect(hasCentralSessionCookie('')).toBe(false);
    expect(
      hasCentralSessionCookie(
        'NEXT_LOCALE=vi; __Host-tuturuuu_app_signed_out=1; theme=dark'
      )
    ).toBe(false);
    expect(
      hasCentralSessionCookie(
        'sb-nzamlzqfdwaaxdefwraj-auth-token=; __Host-ttr_session='
      )
    ).toBe(false);
  });
});

describe('apexStopgapRedirect', () => {
  it('redirects GET and HEAD page requests on tuturuuu.com/<app> preserving path, locale and repeated query', async () => {
    for (const method of ['GET', 'HEAD'] as const) {
      const response = apexStopgapRedirect(
        new Request(
          'https://tuturuuu.com/learn/vi/dashboard?x=1&x=2&empty=&q=a%2Fb',
          { method, headers: SESSION_HEADERS }
        ),
        LEARN_CONFIG
      );
      expect(response).not.toBeNull();
      expect(response?.status).toBe(302);
      expect(response?.headers.get('location')).toBe(
        'https://learn.tuturuuu.com/vi/dashboard?x=1&x=2&empty=&q=a%2Fb'
      );
      expect(response?.headers.get('cache-control')).toBe('no-store');
      expect(response?.headers.get('x-robots-tag')).toBe('noindex');
      expect(response?.headers.get('vary')).toBe('Cookie');
      expect(await response?.text()).toBe('');
    }
  });

  it('normalizes bare mount and trailing slash mount to legacy root', () => {
    for (const raw of [
      'https://tuturuuu.com/learn',
      'https://tuturuuu.com/learn/',
      'https://tuturuuu.com/learn?tab=overview&tab=active',
    ]) {
      const response = apexStopgapRedirect(
        new Request(raw, { headers: SESSION_HEADERS }),
        LEARN_CONFIG
      );
      const expected = raw.includes('?')
        ? 'https://learn.tuturuuu.com/?tab=overview&tab=active'
        : 'https://learn.tuturuuu.com/';
      expect(response?.status).toBe(302);
      expect(response?.headers.get('location')).toBe(expected);
    }
  });

  it('leaves signed-out requests untouched in session-only mode and redirects all in all mode', () => {
    const signedOut = new Request('https://tuturuuu.com/learn/dashboard');
    expect(apexStopgapRedirect(signedOut, LEARN_CONFIG)).toBeNull();

    const localeOnly = new Request('https://tuturuuu.com/learn', {
      headers: { cookie: 'NEXT_LOCALE=vi' },
    });
    expect(apexStopgapRedirect(localeOnly, LEARN_CONFIG)).toBeNull();

    const allMode = apexStopgapRedirect(signedOut, {
      ...LEARN_CONFIG,
      mode: 'all',
    });
    expect(allMode?.status).toBe(302);
    expect(allMode?.headers.get('location')).toBe(
      'https://learn.tuturuuu.com/dashboard'
    );
    expect(allMode?.headers.get('cache-control')).toBe('no-store');
    expect(allMode?.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('acts only on host tuturuuu.com and exact basePath segment boundaries', () => {
    expect(APEX_STOPGAP_HOST).toBe('tuturuuu.com');
    const ignored = [
      'https://learn.tuturuuu.com/dashboard',
      'https://learn.tutur3u.com/dashboard',
      'https://tuturuuu.com:8443/learn/dashboard',
      'https://evil.example/learn/dashboard',
      'https://tuturuuu.com/',
      'https://tuturuuu.com/learning',
      'https://tuturuuu.com/learn-extra/dashboard',
      'https://tuturuuu.com/lms/learn',
      'https://tuturuuu.com/lms/learn/dashboard',
    ];
    for (const url of ignored) {
      expect(
        apexStopgapRedirect(
          new Request(url, { headers: SESSION_HEADERS }),
          LEARN_CONFIG
        ),
        url
      ).toBeNull();
    }
  });

  it('never redirects non-GET/HEAD or WebSocket upgrades', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(
        apexStopgapRedirect(
          new Request('https://tuturuuu.com/learn/dashboard', {
            method,
            headers: SESSION_HEADERS,
          }),
          LEARN_CONFIG
        ),
        method
      ).toBeNull();
    }
    expect(
      apexStopgapRedirect(
        new Request('https://tuturuuu.com/learn/dashboard', {
          headers: { ...SESSION_HEADERS, upgrade: 'websocket' },
        }),
        LEARN_CONFIG
      )
    ).toBeNull();
  });

  it('never redirects APIs, assets, static files, verify-token, CSP report or health probes', () => {
    const excluded = [
      'https://tuturuuu.com/learn/api',
      'https://tuturuuu.com/learn/api/build-info',
      'https://tuturuuu.com/learn/api/csp-report',
      'https://tuturuuu.com/learn/api/auth/logout',
      'https://tuturuuu.com/learn/api/v1/tulearn/bootstrap',
      'https://tuturuuu.com/learn/assets/index-1234abcd.js',
      'https://tuturuuu.com/learn/assets/layout-1234abcd.css',
      'https://tuturuuu.com/learn/_serverFn/fn123',
      'https://tuturuuu.com/learn/_next/static/chunk.js',
      'https://tuturuuu.com/learn/.well-known/security.txt',
      'https://tuturuuu.com/learn/monitoring/health',
      'https://tuturuuu.com/learn/verify-token',
      'https://tuturuuu.com/learn/verify-token?nextUrl=%2Fdashboard',
      'https://tuturuuu.com/learn/en/verify-token?nextUrl=%2Fdashboard',
      'https://tuturuuu.com/learn/vi/verify-token',
      'https://tuturuuu.com/learn/%76erify-token',
      'https://tuturuuu.com/learn/en/%76erify-token',
      'https://tuturuuu.com/learn/%61pi/build-info',
      'https://tuturuuu.com/learn/%61ssets/app.js',
      'https://tuturuuu.com/learn/favicon.ico',
      'https://tuturuuu.com/learn/robots.txt',
      'https://tuturuuu.com/learn/sitemap.xml',
      'https://tuturuuu.com/learn/site.webmanifest',
      'https://tuturuuu.com/learn/media/hero.png',
      'https://tuturuuu.com/learn/custom-static',
      'https://tuturuuu.com/learn?ttr-health=0',
      'https://tuturuuu.com/learn/dashboard?ttr-health=2',
      'https://tuturuuu.com/learn/health',
      'https://tuturuuu.com/learn/healthz',
      'https://tuturuuu.com/learn/readyz',
    ];
    for (const url of excluded) {
      expect(
        apexStopgapRedirect(
          new Request(url, { headers: SESSION_HEADERS }),
          LEARN_CONFIG
        ),
        url
      ).toBeNull();
    }
  });

  it('pins destination origin against //host, backslash and encoded-slash inputs', () => {
    const cases: Array<[string, string]> = [
      [
        'https://tuturuuu.com/learn//evil.example/p?x=1&x=2',
        'https://learn.tuturuuu.com/evil.example/p?x=1&x=2',
      ],
      [
        'https://tuturuuu.com/learn///evil.example',
        'https://learn.tuturuuu.com/evil.example',
      ],
      [
        'https://tuturuuu.com/learn/\\evil.example/p',
        'https://learn.tuturuuu.com/evil.example/p',
      ],
      [
        'https://tuturuuu.com/learn/%5cevil.example',
        'https://learn.tuturuuu.com/%5cevil.example',
      ],
      [
        'https://tuturuuu.com/learn/%5C%5Cevil.example/p',
        'https://learn.tuturuuu.com/%5C%5Cevil.example/p',
      ],
      [
        'https://tuturuuu.com/learn/a%2Fb?tag=1&tag=2',
        'https://learn.tuturuuu.com/a%2Fb?tag=1&tag=2',
      ],
      [
        'https://tuturuuu.com/learn/%2F%2Fevil.example',
        'https://learn.tuturuuu.com/%2F%2Fevil.example',
      ],
      [
        'https://tuturuuu.com/learn/@evil.example/p',
        'https://learn.tuturuuu.com/@evil.example/p',
      ],
    ];
    for (const [input, expected] of cases) {
      const response = apexStopgapRedirect(
        new Request(input, { headers: SESSION_HEADERS }),
        LEARN_CONFIG
      );
      expect(response?.status, input).toBe(302);
      const location = response?.headers.get('location') ?? '';
      expect(location, input).toBe(expected);
      expect(new URL(location).origin, input).toBe(
        'https://learn.tuturuuu.com'
      );
    }
  });

  it('rejects non-fixed or non-https destination origins', () => {
    for (const bad of [
      'http://learn.tuturuuu.com',
      'https://learn.tuturuuu.com/sub',
      'https://learn.tuturuuu.com/?x=1',
      '/relative',
    ]) {
      expect(() =>
        apexStopgapRedirect(
          new Request('https://tuturuuu.com/learn', {
            headers: SESSION_HEADERS,
          }),
          { ...LEARN_CONFIG, destinationOrigin: bad }
        )
      ).toThrow();
    }
  });
});
