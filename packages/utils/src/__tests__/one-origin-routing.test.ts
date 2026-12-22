import { describe, expect, it } from 'vitest';
import {
  applyOneOriginNoindex,
  CANONICAL_MACHINE_PATH_PREFIXES,
  classifyMachinePath,
  decideOneOriginRequest,
  isOneOriginDocumentNavigation,
  isOneOriginNavigation,
  isOneOriginPrefetch,
  isStrictDocumentNavigation,
  mergeStrictNavigationVary,
  STRICT_NAVIGATION_VARY,
  STRICT_NAVIGATION_VARY_HEADER,
  type OneOriginConfig,
  parseOneOriginMode,
  permanentOneOriginMode,
  applyLegacyCanonicalRedirect,
  parseOneOriginRedirectStatus,
  readOneOriginEnv,
} from '../one-origin-routing';

const base: OneOriginConfig = {
  basePath: '/meet',
  sharedOrigin: 'https://tuturuuu.com',
  subdomainOrigin: 'https://meet.tuturuuu.com',
  mode: 'on',
  redirectStatus: 307,
  basePathReady: true,
  machinePathPrefixes: ['/live-connect', '/_meet'],
};
const nav = (url: string, init: RequestInit = {}) =>
  new Request(url, {
    ...init,
    headers: { 'sec-fetch-mode': 'navigate', ...init.headers },
  });

describe('parsers', () => {
  it('fails closed to off and 307', () => {
    expect(parseOneOriginMode(' ON ')).toBe('on');
    expect(parseOneOriginMode('shadow')).toBe('shadow');
    for (const value of [undefined, '', 'yes', '1'])
      expect(parseOneOriginMode(value)).toBe('off');
    expect(parseOneOriginRedirectStatus('301')).toBe(301);
    for (const value of [undefined, '302', '308', 'permanent'])
      expect(parseOneOriginRedirectStatus(value)).toBe(307);
    expect(
      readOneOriginEnv(
        {
          TTR_ONE_ORIGIN_MEET: 'on',
          TTR_ONE_ORIGIN_MEET_REDIRECT_STATUS: '301',
        },
        'meet'
      )
    ).toEqual({ mode: 'on', redirectStatus: 301 });
    expect(readOneOriginEnv({ TTR_ONE_ORIGIN_MEET: 1 }, 'meet').mode).toBe(
      'off'
    );
  });
});

describe('subdomain navigations', () => {
  it('redirects with the raw path and query preserved', () => {
    const decision = decideOneOriginRequest(
      nav('https://meet.tuturuuu.com/vi/r/abc%2Fdef?a=1&a=2&q=x+y&next=%2F'),
      base
    );
    expect(decision.action).toBe('redirect');
    if (decision.action !== 'redirect') return;
    expect(decision.response.status).toBe(307);
    expect(decision.response.headers.get('location')).toBe(
      'https://tuturuuu.com/meet/vi/r/abc%2Fdef?a=1&a=2&q=x+y&next=%2F'
    );
    expect(decision.response.headers.get('cache-control')).toBe('no-store');
  });

  it('maps the subdomain root and slashed paths to the canonical mount without a trailing slash', () => {
    for (const [from, to] of [
      ['https://meet.tuturuuu.com/', 'https://tuturuuu.com/meet'],
      [
        'https://meet.tuturuuu.com/?utm_source=x',
        'https://tuturuuu.com/meet?utm_source=x',
      ],
      ['https://meet.tuturuuu.com/r/abc/', 'https://tuturuuu.com/meet/r/abc'],
      [
        'https://meet.tuturuuu.com/r/abc//?a=1',
        'https://tuturuuu.com/meet/r/abc?a=1',
      ],
    ]) {
      const root = decideOneOriginRequest(nav(from!), base);
      expect(
        root.action === 'redirect' && root.response.headers.get('location')
      ).toBe(to);
    }
  });

  it('keeps the promoted 301 out of caches', () => {
    const decision = decideOneOriginRequest(
      nav('https://meet.tuturuuu.com/x'),
      {
        ...base,
        redirectStatus: 301,
      }
    );
    expect(decision.action === 'redirect' && decision.response.status).toBe(
      301
    );
    expect(
      decision.action === 'redirect' &&
        decision.response.headers.get('cache-control')
    ).toBe('no-store');
    expect(
      decision.action === 'redirect' && decision.response.headers.get('vary')
    ).toBe('Accept, Sec-Fetch-Mode, Upgrade');
  });

  it('redirects crawlers that ask for HTML without Fetch Metadata', () => {
    const decision = decideOneOriginRequest(
      new Request('https://meet.tuturuuu.com/r/abc', {
        headers: { accept: 'text/html,application/xhtml+xml' },
      }),
      base
    );
    expect(decision.action).toBe('redirect');
  });
});

describe('subdomain machine traffic is served, never redirected', () => {
  it.each([
    [
      'POST webhook',
      'https://meet.tuturuuu.com/api/v1/x',
      { method: 'POST', body: '{}' },
    ],
    [
      'OAuth callback navigation',
      'https://meet.tuturuuu.com/api/v1/mail/connected/callback?code=1',
      {},
    ],
    [
      'WebSocket',
      'https://meet.tuturuuu.com/live-connect',
      { headers: { upgrade: 'websocket' } },
    ],
    ['server function', 'https://meet.tuturuuu.com/_meet/functions/x', {}],
    ['bridge server function', 'https://meet.tuturuuu.com/_serverFn/x', {}],
    ['asset', 'https://meet.tuturuuu.com/assets/app.js', {}],
    ['well-known', 'https://meet.tuturuuu.com/.well-known/meeting-runtime', {}],
  ])('%s', (_name, url, init) => {
    const decision = decideOneOriginRequest(
      nav(url, init as RequestInit),
      base
    );
    // The bridge serves the subdomain at its root: requests pass unchanged.
    expect(decision).toMatchObject({ action: 'serve', noindex: false });
    if (decision.action === 'serve')
      expect(decision.request.url).toBe(new Request(url).url);
  });

  it('does not redirect fetches or non-navigation GETs', () => {
    const decision = decideOneOriginRequest(
      new Request('https://meet.tuturuuu.com/r/abc', {
        headers: { 'sec-fetch-mode': 'cors' },
      }),
      base
    );
    expect(decision.action).toBe('serve');
  });
});

describe('modes and readiness', () => {
  it('serves the subdomain unchanged in off and shadow modes', () => {
    for (const mode of ['off', 'shadow'] as const) {
      const decision = decideOneOriginRequest(
        nav('https://meet.tuturuuu.com/r/abc'),
        { ...base, mode }
      );
      expect(decision.action).toBe('serve');
    }
  });

  it('refuses the shared origin when off, not ready, or outside the base', () => {
    for (const config of [
      { ...base, mode: 'off' as const },
      { ...base, basePathReady: false },
    ])
      expect(
        decideOneOriginRequest(nav('https://tuturuuu.com/meet/r/a'), config)
          .action
      ).toBe('refuse');
    expect(
      decideOneOriginRequest(nav('https://tuturuuu.com/meeting'), base).action
    ).toBe('refuse');
  });

  it('serves the shared origin, marking shadow mode noindex', () => {
    const shadow = decideOneOriginRequest(nav('https://tuturuuu.com/meet'), {
      ...base,
      mode: 'shadow',
    });
    expect(shadow).toMatchObject({ action: 'serve', noindex: true });
    const on = decideOneOriginRequest(nav('https://tuturuuu.com/meet/x'), base);
    expect(on).toMatchObject({ action: 'serve', noindex: false });
  });

  it('never redirects before the base-path build is ready', () => {
    const decision = decideOneOriginRequest(
      nav('https://meet.tuturuuu.com/r/abc'),
      { ...base, basePathReady: false }
    );
    expect(decision.action).toBe('serve');
    if (decision.action === 'serve')
      expect(decision.request.url).toBe('https://meet.tuturuuu.com/r/abc');
  });

  it('leaves other hosts untouched', () => {
    const request = nav('https://meet-staging.example.workers.dev/r/abc');
    expect(decideOneOriginRequest(request, base)).toEqual({
      action: 'serve',
      request,
      noindex: false,
    });
  });
});

describe('applyOneOriginNoindex', () => {
  it('adds the header and leaves upgrades alone', () => {
    expect(
      applyOneOriginNoindex(new Response('x')).headers.get('x-robots-tag')
    ).toBe('noindex, nofollow');
    const upgrade = { status: 101 } as Response;
    expect(applyOneOriginNoindex(upgrade)).toBe(upgrade);
  });
});

describe('permanent public SEO cutover', () => {
  it.each(
    [undefined, 'off', 'shadow', 'on', 'unknown'].flatMap((mode) =>
      [undefined, '301', '307', '302'].flatMap((redirectStatus) =>
        [undefined, '0', '1'].map((noindex) => ({
          mode,
          redirectStatus,
          noindex,
        }))
      )
    )
  )('validates $mode / $redirectStatus / $noindex', (bindings) => {
    const { mode, redirectStatus, noindex } = bindings;
    if (
      mode === 'unknown' ||
      (redirectStatus !== undefined && redirectStatus !== '301') ||
      (mode === 'on' && noindex === '1')
    ) {
      expect(() => permanentOneOriginMode(bindings)).toThrow(/conflicting/i);
    } else {
      expect(permanentOneOriginMode(bindings)).toBe(mode ?? 'shadow');
    }
  });

  it('marks a permanent legacy redirect private and canonicalizes its target', () => {
    const target = 'https://tuturuuu.com/forms/f/sample';
    const response = applyLegacyCanonicalRedirect(
      new Response(null, {
        status: 301,
        headers: { Location: target + '?utm_source=legacy' },
      }),
      'https://tuturuuu.com/forms'
    );
    expect(response.headers.get('Link')).toBe(`<${target}>; rel="canonical"`);
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(response.headers.get('Location')).toBe(
      target + '?utm_source=legacy'
    );
  });
});

describe('shared strict document navigation and machine-path helpers', () => {
  it.each([
    [
      'GET with mode+dest+HTML',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
      },
      true,
    ],
    [
      'HEAD with mode+dest+HTML',
      'HEAD',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
      },
      true,
    ],
    ['HTML-only without Fetch Metadata', 'GET', { accept: 'text/html' }, true],
    [
      'HTML > */* without Fetch Metadata',
      'GET',
      { accept: 'text/html;q=0.9, */*;q=0.8' },
      true,
    ],
    [
      'HTML == */* without Fetch Metadata',
      'GET',
      { accept: 'text/html;q=0.8, */*;q=0.8' },
      false,
    ],
    [
      '*/* > HTML with JSON q=0',
      'GET',
      { accept: 'text/html;q=0.5, application/json;q=0, */*;q=0.8' },
      false,
    ],
    [
      'mode navigate without dest',
      'GET',
      { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
      true,
    ],
    [
      'mode navigate with dest empty',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'empty',
        accept: 'text/html',
      },
      false,
    ],
    [
      'empty X-Requested-With ignored',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        'x-requested-with': '',
      },
      true,
    ],
    [
      'POST',
      'POST',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
      },
      false,
    ],
    [
      'X-Requested-With',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        'x-requested-with': 'XMLHttpRequest',
      },
      false,
    ],
    [
      'RSC',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        rsc: '1',
      },
      false,
    ],
    [
      'Next-Action',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        'next-action': 'a',
      },
      false,
    ],
    [
      'X-TSR-ServerFn',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        'x-tsr-serverfn': '1',
      },
      false,
    ],
    [
      'Accept text/x-component',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html, text/x-component;q=0.5',
      },
      false,
    ],
    [
      'Sec-Purpose prefetch',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        'sec-purpose': 'prefetch',
      },
      false,
    ],
    [
      'Purpose prerender',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        accept: 'text/html',
        purpose: 'prerender',
      },
      false,
    ],
    [
      'Sec-Fetch-Dest without Sec-Fetch-Mode',
      'GET',
      {
        'sec-fetch-dest': 'document',
        accept: 'text/html',
      },
      false,
    ],
    [
      'Sec-Fetch-Site without Sec-Fetch-Mode',
      'GET',
      {
        'sec-fetch-site': 'cross-site',
        accept: 'text/html',
      },
      false,
    ],
    [
      'Sec-Fetch-User without Sec-Fetch-Mode',
      'GET',
      {
        'sec-fetch-user': '?1',
        accept: 'text/html',
      },
      false,
    ],
    [
      'Sec-Fetch-Mode navigate with Sec-Fetch-Site and no dest',
      'GET',
      {
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        accept: 'text/html',
      },
      true,
    ],
  ] as const)(
    'isStrictDocumentNavigation: %s',
    (_name, method, headers, expected) => {
      const request = new Request('https://meet.tuturuuu.com/en/x/', {
        method,
        headers,
      });
      expect(isStrictDocumentNavigation(request)).toBe(expected);
    }
  );

  it.each([
    ['text/html, */*;q=0.8', true],
    ['bogus, text/html', false],
    ['text/html, *;q=0.2', false],
    ['text/html, */html', false],
  ])('refuses a malformed media range in Accept: %s', (accept, expected) => {
    const request = new Request('https://meet.tuturuuu.com/en/x/', {
      headers: { accept, 'sec-fetch-mode': 'navigate' },
    });
    expect(isStrictDocumentNavigation(request)).toBe(expected);
    expect(isOneOriginDocumentNavigation(request)).toBe(expected);
    expect(isOneOriginDocumentNavigation(request, true)).toBe(expected);
  });

  it('keeps an exact 1-to-1 set of inspected headers in STRICT_NAVIGATION_VARY', () => {
    expect([...STRICT_NAVIGATION_VARY]).toEqual([
      'Accept',
      'Sec-Fetch-Mode',
      'Sec-Fetch-Dest',
      'Sec-Fetch-Site',
      'Sec-Fetch-User',
      'Purpose',
      'Sec-Purpose',
      'X-Purpose',
      'X-Moz',
      'X-Requested-With',
      'RSC',
      'Next-Action',
      'Next-Router-Prefetch',
      'Next-Router-State-Tree',
      'X-Middleware-Prefetch',
      'X-TSR-ServerFn',
      'X-Start-Server-Fn',
      'Upgrade',
    ]);
    // Unlisted non-standard Sec-Fetch-* headers do not diverge from Vary.
    const unknownSecFetch = new Request('https://meet.tuturuuu.com/en/x/', {
      headers: {
        accept: 'text/html',
        'sec-fetch-custom': '1',
      },
    });
    expect(isStrictDocumentNavigation(unknownSecFetch)).toBe(true);
  });

  it('merges STRICT_NAVIGATION_VARY into pass-through Vary headers without dropping tokens or altering *', () => {
    expect(mergeStrictNavigationVary(null)).toBe(STRICT_NAVIGATION_VARY_HEADER);
    expect(mergeStrictNavigationVary('   ')).toBe(
      STRICT_NAVIGATION_VARY_HEADER
    );
    expect(mergeStrictNavigationVary('*')).toBe('*');
    expect(mergeStrictNavigationVary('Origin, *')).toBe('*');

    const merged = mergeStrictNavigationVary(
      'Origin, Accept-Encoding, accept, rsc, Origin'
    );
    const tokens = merged.split(',').map((t) => t.trim());
    expect(tokens.slice(0, 4)).toEqual([
      'Origin',
      'Accept-Encoding',
      'accept',
      'rsc',
    ]);
    const lower = tokens.map((t) => t.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    for (const required of STRICT_NAVIGATION_VARY) {
      expect(lower).toContain(required.toLowerCase());
    }
  });

  it.each([
    ['/api', true],
    ['/api/', true],
    ['/api.', true],
    ['/api/build-info', true],
    ['/en/api.', true],
    ['/vi/api/build-info', true],
    ['//api/build-info', true],
    ['/API/build-info', true],
    ['/%61pi/x', true],
    ['/%2Fapi', true],
    ['/api./x', true],
    ['/%5Cevil.com', true],
    ['/%61pi/build-info', true],
    ['/en/%61pi/build-info', true],
    ['/api%2Fbuild-info', true],
    ['/api%5Cbuild-info', true],
    ['/api%252Fbuild-info', true],
    ['/%2561pi/x', true],
    ['/%2563heckout/polar', true],
    ['/personal/billing/%2573uccess', true],
    ['/dashboard/%2578', true],
    ['/100%25-off', false],
    ['/api%00', true],
    ['/api\\build-info', true],
    ['/bad%ZZ', true],
    ['/%2e%2e/api', true],
    ['/dashboard/%2e%2e/settings', true],
    ['/dashboard/%2e/settings', true],
    ['/en/robots.txt', true],
    ['/apix', false],
    ['/api-docs', false],
    ['/en/dashboard/', false],
    ['//a', false],
  ] as const)('classifyMachinePath(%s) -> %s', (pathname, expected) => {
    const result = classifyMachinePath(
      pathname,
      CANONICAL_MACHINE_PATH_PREFIXES,
      { publicAssets: new Set(['/robots.txt']) }
    );
    expect(result.machine, pathname).toBe(expected);
  });

  it('keeps existing isOneOriginNavigation and isOneOriginDocumentNavigation unchanged for legacy callers', () => {
    const req = new Request('https://calendar.tuturuuu.com/en/x', {
      headers: {
        'sec-fetch-mode': 'navigate',
        'sec-purpose': 'prefetch',
        accept: 'text/html',
      },
    });
    expect(isOneOriginPrefetch(req)).toBe(true);
    expect(isOneOriginNavigation(req)).toBe(true);
    expect(isOneOriginDocumentNavigation(req, false)).toBe(true);
  });
});
