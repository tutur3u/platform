import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkBuildInfo,
  checkDocument,
  checkExactRedirect,
  checkLastWorkspaceCookie,
  checkNonceRotation,
  checkNotFound,
  checkNotResearchRedirect,
  checkSignInRedirect,
  checkWorkerBindings,
  LEGACY_HOST_CASES,
  RESEARCH_WORKER_BINDINGS,
  UNRELATED_HOST_PATHS,
} from './research-cutover-checks.mjs';
import { readback } from './research-cutover-readback.mjs';

const SHA = 'a'.repeat(40);
const WS = '00000000-0000-4000-8000-000000000001';
const COOKIE = `research_last_ws=${WS}; Max-Age=15552000; Path=/research; HttpOnly; Secure; SameSite=Lax`;
const login = (next) =>
  `https://tuturuuu.com/login?returnUrl=${encodeURIComponent(
    `https://tuturuuu.com/verify-token?nextUrl=${encodeURIComponent(next)}`
  )}`;

const doc = (nonce, overrides = {}) => ({
  status: 200,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
    'content-security-policy-report-only':
      "require-trusted-types-for 'script'; trusted-types default; report-uri /research/api/csp-report",
    'x-robots-tag': 'noindex, nofollow',
    ...overrides.headers,
  },
  html:
    overrides.html ??
    `<html><head><meta name="robots" content="noindex, nofollow"/><script nonce="${nonce}">window.__tuturuuuAppBase="/research"</script><script nonce="${nonce}">trustedTypes.createPolicy('default',{})</script><script type="application/json">{}</script></head><body><script type="module" nonce="${nonce}" src="/research/assets/main-abcdefgh.js"></script></body></html>`,
  setCookies: overrides.setCookies ?? [COOKIE],
});

describe('Research document security readback', () => {
  it('accepts a nonce-stamped, noindex document with report-only Trusted Types', () => {
    const result = checkDocument(doc('bm9uY2UtYQ=='));
    assert.deepEqual(result.problems, []);
    assert.equal(result.nonce, 'bm9uY2UtYQ==');
    assert.equal(result.scripts, 3);
  });

  it('refuses a missing nonce, unsafe keywords and an unstamped script', () => {
    const base = doc('n1');
    const unsafe = checkDocument({
      ...base,
      headers: {
        ...base.headers,
        'content-security-policy': "script-src 'self' 'unsafe-inline'",
      },
    }).problems;
    assert.ok(unsafe.includes('CSP has no script nonce'));
    assert.ok(unsafe.includes('CSP allows an unsafe script keyword'));
    const unstamped = checkDocument(
      doc('n1', { html: `${base.html}<script>alert(1)</script>` })
    ).problems;
    assert.ok(
      unstamped.some((p) => p.startsWith('script without the response nonce'))
    );
    assert.ok(
      checkDocument(
        doc('n1', { html: base.html.replaceAll('nonce="n1"', 'nonce="n2"') })
      ).problems.includes('no script carries the response nonce')
    );
  });

  it('requires Trusted Types where the expected mode puts them', () => {
    const base = doc('n1');
    assert.ok(
      checkDocument({
        ...base,
        headers: { ...base.headers, 'content-security-policy-report-only': '' },
      }).problems.includes(
        "CSP-Report-Only lacks require-trusted-types-for 'script'"
      )
    );
    assert.ok(
      checkDocument(base, { trustedTypes: 'enforce' }).problems.includes(
        'CSP lacks trusted-types default'
      )
    );
  });

  it('requires noindex in the header and the robots meta', () => {
    const base = doc('n1');
    const problems = checkDocument({
      ...base,
      headers: { ...base.headers, 'x-robots-tag': 'index, follow' },
      html: base.html.replace('noindex, nofollow', 'index, follow'),
    }).problems;
    assert.ok(problems.includes('X-Robots-Tag is not noindex'));
    assert.ok(problems.includes('robots meta is not noindex'));
  });

  it('requires a fresh nonce per response', () => {
    assert.deepEqual(checkNonceRotation(['a', 'b', 'c']), []);
    assert.deepEqual(checkNonceRotation(['a', 'b', 'a']), [
      'CSP nonce repeated across responses',
    ]);
  });
});

describe('research_last_ws cookie readback', () => {
  it('accepts exactly the designed attributes', () => {
    assert.deepEqual(checkLastWorkspaceCookie([COOKIE]), []);
  });

  for (const [label, cookie, problem] of [
    [
      'wrong path',
      COOKIE.replace('Path=/research', 'Path=/'),
      'cookie path is /',
    ],
    [
      'not HttpOnly',
      COOKIE.replace('; HttpOnly', ''),
      'cookie httponly is missing',
    ],
    ['not Secure', COOKIE.replace('; Secure', ''), 'cookie secure is missing'],
    ['SameSite None', COOKIE.replace('Lax', 'None'), 'cookie samesite is None'],
    ['short life', COOKIE.replace('15552000', '60'), 'cookie max-age is 60'],
    [
      'a Domain',
      `${COOKIE}; Domain=tuturuuu.com`,
      'cookie has unexpected attribute domain',
    ],
    [
      'a non-id value',
      COOKIE.replace(WS, 'x'),
      'cookie value is not a workspace id',
    ],
  ])
    it(`refuses ${label}`, () => {
      assert.ok(checkLastWorkspaceCookie([cookie]).includes(problem));
    });

  it('refuses a missing or duplicated cookie', () => {
    assert.equal(checkLastWorkspaceCookie([]).length, 1);
    assert.equal(checkLastWorkspaceCookie([COOKIE, COOKIE]).length, 1);
  });
});

describe('Research access and routing readback', () => {
  it('accepts not-found without the workspace cookie only', () => {
    assert.deepEqual(checkNotFound({ status: 404, setCookies: [] }), []);
    assert.equal(
      checkNotFound({ status: 200, setCookies: [COOKIE] }).length,
      2
    );
  });

  it('accepts only the safe central sign-in path', () => {
    assert.deepEqual(
      checkSignInRedirect(
        { status: 307, location: login('/research/en/ws') },
        '/research/en/ws'
      ),
      []
    );
    for (const location of [
      'https://evil.example/login',
      login('//evil.example'),
      login('/elsewhere'),
      `${login('/research')}&next=https://evil.example`,
      'https://tuturuuu.com/login?returnUrl=https%3A%2F%2Fevil.example%2Fverify-token%3FnextUrl%3D%252Fresearch',
    ])
      assert.notDeepEqual(
        checkSignInRedirect({ status: 307, location }, '/research'),
        [],
        location
      );
    assert.notDeepEqual(
      checkSignInRedirect({ status: 200, location: null }, '/research'),
      []
    );
  });

  it('names each unsafe part of a sign-in redirect on its own', () => {
    const evilLogin = login('/research').replace(
      'https://tuturuuu.com/login',
      'https://evil.example/login'
    );
    assert.deepEqual(
      checkSignInRedirect({ status: 307, location: evilLogin }, '/research'),
      ['sign-in goes to https://evil.example/login']
    );
    assert.deepEqual(
      checkSignInRedirect(
        { status: 307, location: login('/research/en/other') },
        '/research/en/ws'
      ),
      ['nextUrl is /research/en/other, expected /research/en/ws']
    );
    assert.deepEqual(
      checkSignInRedirect(
        { status: 307, location: login('/elsewhere') },
        '/elsewhere'
      ),
      ['nextUrl /elsewhere leaves the Research mount']
    );
  });

  it('requires the exact legacy-host 308', () => {
    const target = 'https://tuturuuu.com/research/en/x?y=1';
    assert.deepEqual(
      checkExactRedirect({ status: 308, location: target }, target),
      []
    );
    assert.equal(
      checkExactRedirect({ status: 301, location: target }, target).length,
      1
    );
    assert.equal(
      checkExactRedirect(
        { status: 308, location: 'https://tuturuuu.com/research' },
        target
      ).length,
      1
    );
  });
});

describe('Research build identity readback', () => {
  it('requires Research at the expected commit', () => {
    const json = { appName: 'research', commitHash: SHA };
    assert.deepEqual(checkBuildInfo({ status: 200, json }, SHA), []);
    assert.deepEqual(checkBuildInfo({ status: 200, json }, 'b'.repeat(40)), [
      `build-info commit is ${SHA}, expected ${'b'.repeat(40)}`,
    ]);
    assert.deepEqual(
      checkBuildInfo({ status: 200, json: { ...json, appName: 'web' } }, SHA),
      ['build-info app is web']
    );
  });
});

describe('Research Worker bindings readback', () => {
  const version = (bindings) => ({ result: { resources: { bindings } } });
  const emitted = [
    { name: 'ASSETS', type: 'assets' },
    { name: 'TUTURUUU_NOINDEX', type: 'plain_text', text: '1' },
  ];
  const secrets = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
  ].map((name) => ({ name, type: 'secret_text' }));
  const base = [...emitted, ...secrets];
  const stampedBase = [
    ...base,
    { name: 'CF_VERSION_METADATA', type: 'version_metadata' },
  ];

  it('names exactly the SR-4 inventory', () => {
    assert.deepEqual(
      RESEARCH_WORKER_BINDINGS.map(({ name, type, source }) => [
        name,
        type,
        source,
      ]),
      [
        ['ASSETS', 'assets', 'emitted'],
        ['TUTURUUU_NOINDEX', 'plain_text', 'emitted'],
        ['NEXT_PUBLIC_SUPABASE_URL', 'secret_text', 'provisioned'],
        ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'secret_text', 'provisioned'],
        ['SUPABASE_SECRET_KEY', 'secret_text', 'provisioned'],
        ['CF_VERSION_METADATA', 'version_metadata', 'stamped'],
      ]
    );
  });

  it('accepts exactly the inventory', () => {
    assert.deepEqual(checkWorkerBindings(version(stampedBase)), []);
  });

  it('requires the serving-worker stamp binding live, and only as version_metadata', () => {
    assert.deepEqual(checkWorkerBindings(version(base)), [
      'missing binding CF_VERSION_METADATA',
    ]);
    assert.deepEqual(
      checkWorkerBindings(
        version([...base, { name: 'CF_VERSION_METADATA', type: 'secret_text' }])
      ),
      ['CF_VERSION_METADATA is secret_text, expected version_metadata']
    );
    const hand = { provisioned: 'optional', stamped: 'optional' };
    assert.deepEqual(checkWorkerBindings(version(base), hand), []);
    assert.deepEqual(checkWorkerBindings(version(stampedBase), hand), []);
  });

  it('refuses any extra, missing or changed binding', () => {
    assert.deepEqual(
      checkWorkerBindings(
        version([...stampedBase, { name: 'DB', type: 'd1' }])
      ),
      ['unexpected binding DB (d1)']
    );
    assert.deepEqual(
      checkWorkerBindings(
        version([
          ...stampedBase,
          { name: 'TUTURUUU_APP_COORDINATION_SECRET', type: 'secret_text' },
        ])
      ),
      ['unexpected binding TUTURUUU_APP_COORDINATION_SECRET (secret_text)']
    );
    assert.deepEqual(
      checkWorkerBindings(
        version(stampedBase.filter(({ name }) => name !== 'TUTURUUU_NOINDEX'))
      ),
      ['missing binding TUTURUUU_NOINDEX']
    );
    assert.deepEqual(
      checkWorkerBindings(
        version(
          stampedBase.filter(({ name }) => name !== 'SUPABASE_SECRET_KEY')
        )
      ),
      ['missing binding SUPABASE_SECRET_KEY']
    );
    assert.deepEqual(
      checkWorkerBindings(
        version(
          stampedBase.map((binding) =>
            binding.name === 'SUPABASE_SECRET_KEY'
              ? { ...binding, type: 'plain_text', text: 'x' }
              : binding
          )
        )
      ),
      ['SUPABASE_SECRET_KEY is plain_text, expected secret_text']
    );
    assert.deepEqual(
      checkWorkerBindings(
        version(
          stampedBase.map((b) =>
            b.name === 'TUTURUUU_NOINDEX' ? { ...b, text: '0' } : b
          )
        )
      ),
      ['TUTURUUU_NOINDEX is not 1']
    );
    assert.deepEqual(checkWorkerBindings({}), ['version has no bindings list']);
  });

  it('before provisioning, secrets may be absent but never mistyped', () => {
    const optional = { provisioned: 'optional', stamped: 'optional' };
    assert.deepEqual(checkWorkerBindings(version(emitted), optional), []);
    assert.deepEqual(checkWorkerBindings(version(base), optional), []);
    assert.deepEqual(checkWorkerBindings(version([emitted[0]]), optional), [
      'missing binding TUTURUUU_NOINDEX',
    ]);
    assert.deepEqual(
      checkWorkerBindings(
        version([
          ...emitted,
          { name: 'SUPABASE_SECRET_KEY', type: 'plain_text' },
        ]),
        optional
      ),
      ['SUPABASE_SECRET_KEY is plain_text, expected secret_text']
    );
    assert.deepEqual(checkWorkerBindings(version(emitted)), [
      'missing binding NEXT_PUBLIC_SUPABASE_URL',
      'missing binding NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'missing binding SUPABASE_SECRET_KEY',
      'missing binding CF_VERSION_METADATA',
    ]);
  });

  it('admits the Trusted Types switch and acknowledged extras only when named', () => {
    const tt = {
      name: 'TTR_TRUSTED_TYPES_RESEARCH',
      type: 'plain_text',
      text: 'enforce',
    };
    assert.deepEqual(
      checkWorkerBindings(version([...stampedBase, tt]), {
        trustedTypes: 'enforce',
      }),
      []
    );
    assert.equal(checkWorkerBindings(version([...stampedBase, tt])).length, 1);
    assert.deepEqual(
      checkWorkerBindings(
        version([...stampedBase, { name: 'DB', type: 'd1' }]),
        {
          allowed: ['DB:d1'],
        }
      ),
      []
    );
  });
});

describe('Research readback plan', () => {
  const responses = (overrides = {}) => {
    let nonce = 0;
    return async (url, cookie) => {
      if (Object.hasOwn(overrides, url)) return overrides[url];
      const { pathname, search, host } = new URL(url);
      if (host === 'research.tuturuuu.com')
        return {
          status: 308,
          location:
            pathname === '/' && !search
              ? 'https://tuturuuu.com/research'
              : `https://tuturuuu.com/research${pathname}${search}`,
        };
      if (pathname === '/research/api/build-info')
        return {
          status: 200,
          text: JSON.stringify({ appName: 'research', commitHash: SHA }),
        };
      if (pathname === '/research/login')
        return { status: 307, location: login('/research') };
      if (pathname === '/research')
        return { status: 307, location: '/research/en/staff' };
      if (cookie === 'staff') return doc(`n${(nonce += 1)}`);
      if (cookie === 'other') return { status: 404, setCookies: [] };
      return { status: 307, location: login(pathname) };
    };
  };
  const run = (read, extra = {}) =>
    readback({
      sha: SHA,
      workspace: 'staff',
      staffCookie: 'staff',
      nonStaffCookie: 'other',
      read,
      readVersion: async () => ({
        resources: {
          bindings: [
            { name: 'ASSETS', type: 'assets' },
            { name: 'TUTURUUU_NOINDEX', type: 'plain_text', text: '1' },
            { name: 'NEXT_PUBLIC_SUPABASE_URL', type: 'secret_text' },
            {
              name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
              type: 'secret_text',
            },
            { name: 'SUPABASE_SECRET_KEY', type: 'secret_text' },
            { name: 'CF_VERSION_METADATA', type: 'version_metadata' },
          ],
        },
      }),
      ...extra,
    });

  it('passes a correct deployment and records every check', async () => {
    const receipt = await run(responses());
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks, null, 2));
    assert.equal(
      receipt.checks.length,
      12 + LEGACY_HOST_CASES.length + UNRELATED_HOST_PATHS.length
    );
    assert.deepEqual(
      receipt.checks
        .map((c) => c.name)
        .filter((name) => /^(legacy|canonical)-host /.test(name)),
      [
        ...LEGACY_HOST_CASES.map(([path]) => `legacy-host ${path}`),
        ...UNRELATED_HOST_PATHS.map((path) => `canonical-host ${path}`),
      ]
    );
  });

  it('fails a legacy-host redirect that drops the query', async () => {
    const [path] = LEGACY_HOST_CASES[1];
    const receipt = await run(
      responses({
        [`https://research.tuturuuu.com${path}`]: {
          status: 308,
          location: `https://tuturuuu.com/research${path.split('?')[0]}`,
        },
      })
    );
    assert.equal(receipt.ok, false);
    assert.deepEqual(
      receipt.checks.filter((c) => !c.ok).map((c) => c.name),
      [`legacy-host ${path}`]
    );
  });

  it('fails when an input is missing or a response is wrong', async () => {
    const missing = await run(responses(), { staffCookie: undefined });
    assert.equal(missing.ok, false);
    const external = await run(
      responses({
        'https://tuturuuu.com/research/login?next=%2F%2Fevil.example': {
          status: 307,
          location: 'https://evil.example/',
        },
      })
    );
    assert.equal(external.ok, false);
    assert.deepEqual(
      external.checks.filter((c) => !c.ok).map((c) => c.name),
      ['login-next //evil.example']
    );
  });
});

describe('legacy host cases', () => {
  it('pins the root, both locales and byte-identical queries', () => {
    assert.deepEqual(
      LEGACY_HOST_CASES.map(([path]) => path),
      [
        '/',
        '/en/x?y=1',
        '/en/labs/project/review?x=1&next=%2Fa%20b',
        '/vi/labs/project/explore?q=a+b&q=c',
      ]
    );
    for (const [path, target] of LEGACY_HOST_CASES) {
      const expected =
        path === '/'
          ? 'https://tuturuuu.com/research'
          : `https://tuturuuu.com/research${path}`;
      assert.equal(target, expected);
    }
  });

  it('flags a canonical-host path that moves into Research', () => {
    assert.deepEqual(checkNotResearchRedirect({ status: 200 }), []);
    assert.deepEqual(
      checkNotResearchRedirect({ status: 307, location: '/en/login' }),
      []
    );
    assert.deepEqual(
      checkNotResearchRedirect({ status: 308, location: '/researcher' }),
      []
    );
    assert.equal(
      checkNotResearchRedirect({
        status: 308,
        location: 'https://tuturuuu.com/research/en',
      }).length,
      1
    );
    assert.deepEqual(UNRELATED_HOST_PATHS, ['/', '/en', '/vi/x?y=1']);
  });
});
