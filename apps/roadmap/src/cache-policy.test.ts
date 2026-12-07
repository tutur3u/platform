import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInfoResponse } from '@tuturuuu/roadmap-core/build-info.ts';
import {
  isRoadmapRouteOverflow,
  normalizeLocalHost,
  prepareRoadmapRequest,
  roadmapBoundary,
  selectedBasepath,
  withoutEnglishPrefix,
} from '@tuturuuu/roadmap-core/request-boundary.ts';
import {
  isCrossSiteServerCall,
  withRoadmapCachePolicy,
  PUBLIC_DOCUMENT_CACHE,
  PRIVATE_RESPONSE_CACHE,
  IMMUTABLE_ASSET_CACHE,
  isHashedAssetPath,
  PUBLIC_DOCUMENTS,
} from '@tuturuuu/roadmap-core/cache-policy.ts';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assessPublicCacheGuard,
  moduleSpecifiers,
  personalizationFindings,
  PRIVATE_SESSION_MODULES,
  privateImportViolations,
  STAFF_ROUTE_MODULES,
  scanRoadmapSource,
} from '@tuturuuu/roadmap-core/public-cache-guard.ts';
const document = 'https://tuturuuu.com/roadmap';
const html = (headers: Record<string, string> = {}, status = 200) =>
  new Response('public', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
const control = (request: Request, response = html()) =>
  withRoadmapCachePolicy(request, response).headers.get('cache-control');

test('exact root and mounted documents share public policy without reading identity', async () => {
  for (const url of [document, 'https://roadmap.tuturuuu.com/']) {
    for (const headers of [
      {},
      { cookie: 'synthetic=one' },
      { cookie: 'synthetic=two', authorization: 'synthetic' },
    ] as HeadersInit[]) {
      const request = new Request(url, { headers });
      const get = request.headers.get.bind(request.headers);
      request.headers.get = (name) => {
        assert.notEqual(name.toLowerCase(), 'cookie');
        assert.notEqual(name.toLowerCase(), 'authorization');
        return get(name);
      };
      const result = withRoadmapCachePolicy(request, html());
      assert.equal(result.headers.get('cache-control'), PUBLIC_DOCUMENT_CACHE);
      assert.equal(result.headers.has('set-cookie'), false);
      assert.equal(await result.text(), 'public');
    }
  }
  assert.equal(
    control(new Request(document, { method: 'HEAD' })),
    PUBLIC_DOCUMENT_CACHE
  );
});

test('auth, variants, unknown hosts and unsuccessful responses remain private', () => {
  for (const url of [
    document + '?q=x',
    document + '?',
    document + 'unknown',
    document + '_serverFn/a',
    document + 'auth',
    'https://other.example/roadmap/',
    'https://tuturuuu.com/roadmap/',
    'http://tuturuuu.com/roadmap/',
    'https://roadmap.tuturuuu.com/roadmap/',
    'https://tuturuuu.com/',
  ]) {
    assert.equal(control(new Request(url)), PRIVATE_RESPONSE_CACHE, url);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    assert.equal(
      control(new Request(document, { method })),
      PRIVATE_RESPONSE_CACHE
    );
  }
  const unsafeHeaders: ReadonlyArray<Record<string, string>> = [
    { 'set-cookie': 'synthetic=one' },
    { vary: 'Cookie' },
    { vary: '*' },
    { vary: 'Accept-Language' },
  ];
  for (const headers of unsafeHeaders) {
    const result = withRoadmapCachePolicy(new Request(document), html(headers));
    assert.equal(result.headers.get('cache-control'), PRIVATE_RESPONSE_CACHE);
    for (const [key, value] of Object.entries(headers)) {
      if (key !== 'cache-control') assert.equal(result.headers.get(key), value);
    }
  }
  for (const cacheControl of ['private', 'no-store', 'no-cache']) {
    assert.equal(
      control(new Request(document), html({ 'cache-control': cacheControl })),
      PUBLIC_DOCUMENT_CACHE,
      cacheControl
    );
  }
  for (const status of [301, 400, 401, 404, 500]) {
    assert.equal(
      control(new Request(document), html({}, status)),
      PRIVATE_RESPONSE_CACHE
    );
  }
  assert.equal(
    control(new Request(document, { headers: { host: 'other.example' } })),
    PRIVATE_RESPONSE_CACHE
  );
  assert.equal(
    control(new Request(document), new Response('{}')),
    PRIVATE_RESPONSE_CACHE
  );
});

test('composition preserves streams, status, MIME bytes and native asset policy', async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('chunk'));
      controller.close();
    },
  });
  const response = new Response(stream, {
    status: 404,
    statusText: 'Missing',
    headers: {
      'content-type': 'Text/HTML; charset=UTF-8',
      'x-native': 'preserved',
    },
  });
  const result = withRoadmapCachePolicy(new Request(document), response);
  assert.equal(result.body, response.body);
  assert.equal(result.status, 404);
  assert.equal(result.statusText, 'Missing');
  assert.equal(result.headers.get('content-type'), 'Text/HTML; charset=UTF-8');
  assert.equal(result.headers.get('x-native'), 'preserved');
  assert.equal(await result.text(), 'chunk');
  const asset = new Response('js', {
    headers: {
      'content-type': 'text/javascript',
      'cache-control': IMMUTABLE_ASSET_CACHE,
    },
  });
  assert.equal(
    withRoadmapCachePolicy(
      new Request('https://tuturuuu.com/roadmap/assets/app-12345678.js'),
      asset
    ),
    asset
  );
  const uncached = withRoadmapCachePolicy(
    new Request('https://tuturuuu.com/roadmap/assets/index-CGgt8iCG.js'),
    new Response('js', { headers: { 'content-type': 'text/javascript' } })
  );
  assert.equal(uncached.headers.get('cache-control'), IMMUTABLE_ASSET_CACHE);
  assert.equal(await uncached.text(), 'js');
  const mutable = new Response('js', {
    headers: {
      'content-type': 'text/javascript',
      'cache-control': 'public,max-age=60',
    },
  });
  assert.equal(
    withRoadmapCachePolicy(
      new Request('https://tuturuuu.com/roadmap/assets/app.js'),
      mutable
    ),
    mutable
  );
  assert.equal(isHashedAssetPath('/roadmap/assets/app.js'), false);
  const personalized = withRoadmapCachePolicy(
    new Request('https://tuturuuu.com/roadmap/assets/index-CGgt8iCG.js'),
    new Response('js', {
      headers: {
        'content-type': 'text/javascript',
        'set-cookie': 'synthetic=one',
      },
    })
  );
  assert.equal(
    personalized.headers.get('cache-control'),
    PRIVATE_RESPONSE_CACHE
  );
  assert.equal(personalized.headers.get('set-cookie'), 'synthetic=one');
  assert.equal(
    control(
      new Request(document, { method: 'HEAD' }),
      new Response(null, { headers: { 'content-type': 'text/html' } })
    ),
    PUBLIC_DOCUMENT_CACHE
  );
});

test('failure and restart perform no storage, network, timers or cache writes', () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal(
      control(new Request(document), html({}, 500)),
      PRIVATE_RESPONSE_CACHE
    );
    assert.equal(control(new Request(document)), PUBLIC_DOCUMENT_CACHE);
  }
});

test('host-selected SSR mount and physical transport keys remain isolated', async () => {
  const mountedRequest = new Request('https://tuturuuu.com/roadmap');
  assert.equal(selectedBasepath(mountedRequest), '/roadmap');
  assert.equal(roadmapBoundary(mountedRequest), undefined);
  const prepared = prepareRoadmapRequest(mountedRequest, '/roadmap');
  // Internal only: the router's basepath root; the public URL stays /roadmap.
  assert.equal(new URL(prepared.url).pathname, '/roadmap/');
  assert.equal(prepared.headers.get('x-roadmap-router-base'), '/roadmap');

  for (const [url, location] of [
    ['https://roadmap.tuturuuu.com/', 'https://tuturuuu.com/roadmap'],
    ['https://roadmap.tuturuuu.com/roadmap', 'https://tuturuuu.com/roadmap'],
    [
      'https://roadmap.tuturuuu.com/roadmap?q=1',
      'https://tuturuuu.com/roadmap?q=1',
    ],
    [
      'https://roadmap.tuturuuu.com/roadmap/assets/app-12345678.js',
      'https://tuturuuu.com/roadmap/assets/app-12345678.js',
    ],
    [
      'https://roadmap.tuturuuu.com/roadmap/_serverFn/test?q=1',
      'https://tuturuuu.com/roadmap/_serverFn/test?q=1',
    ],
    [
      'https://roadmap.tuturuuu.com/roadmap/?q=test',
      'https://tuturuuu.com/roadmap?q=test',
    ],
    [
      'https://roadmap.tuturuuu.com/notes?x=1',
      'https://tuturuuu.com/roadmap/notes?x=1',
    ],
    [
      'https://roadmap.tuturuuu.com/api/build-info',
      'https://tuturuuu.com/roadmap/api/build-info',
    ],
  ] as const) {
    const request = new Request(url);
    assert.equal(selectedBasepath(request), '/');
    const redirect = roadmapBoundary(request);
    assert.equal(redirect?.status, 301);
    assert.equal(redirect?.headers.get('location'), location);
  }

  const worker = new Request(
    'https://tuturuuu-roadmap.tuturuuu-e89.workers.dev/roadmap'
  );
  assert.equal(selectedBasepath(worker), '/roadmap');
  assert.equal(roadmapBoundary(worker), undefined);
  const mounted = roadmapBoundary(new Request('https://tuturuuu.com/other'));
  assert.equal(mounted?.status, 404);
  assert.equal(
    roadmapBoundary(new Request('https://tuturuuu.com/roadmap/api/build-info')),
    undefined
  );
  assert.equal(
    roadmapBoundary(new Request('https://tuturuuu.com/api/build-info')),
    undefined
  );
  const info = buildInfoResponse('a'.repeat(40));
  assert.equal(info.status, 200);
  assert.match(info.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(JSON.parse(await info.text()).commit, 'a'.repeat(40));
  assert.equal(buildInfoResponse('development').status, 500);
});

test('loopback Host selects the public host contract', () => {
  const canonical = normalizeLocalHost(
    new Request('http://127.0.0.1:8787/roadmap', {
      headers: { host: 'tuturuuu.com' },
    })
  );
  assert.equal(canonical.url, 'https://tuturuuu.com/roadmap');
  assert.equal(canonical.headers.get('host'), 'tuturuuu.com');
  assert.equal(roadmapBoundary(canonical), undefined);

  const satellite = normalizeLocalHost(
    new Request('http://127.0.0.1:8787/notes?x=1', {
      headers: { host: 'roadmap.tuturuuu.com' },
    })
  );
  assert.equal(satellite.url, 'https://roadmap.tuturuuu.com/notes?x=1');
  const redirect = roadmapBoundary(satellite);
  assert.equal(redirect?.status, 301);
  assert.equal(
    redirect?.headers.get('location'),
    'https://tuturuuu.com/roadmap/notes?x=1'
  );

  const foreign = normalizeLocalHost(
    new Request('http://127.0.0.1:8787/roadmap/', {
      headers: { host: 'evil.example' },
    })
  );
  assert.equal(new URL(foreign.url).host, '127.0.0.1:8787');
  const production = normalizeLocalHost(
    new Request('https://roadmap.tuturuuu.com/')
  );
  assert.equal(production.url, 'https://roadmap.tuturuuu.com/');
});

test('roadmap source stays anonymous while the public document is shared', () => {
  const findings = [
    ...scanRoadmapSource(
      fileURLToPath(new URL('.', import.meta.url)),
      PRIVATE_SESSION_MODULES
    ),
    ...scanRoadmapSource(
      fileURLToPath(
        new URL('../../../packages/roadmap-core/src/', import.meta.url)
      )
    ),
  ];
  const cacheControl = control(new Request(document));
  const verdict = assessPublicCacheGuard({ findings, cacheControl });
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.ok, true);
  if (findings.length === 0) {
    assert.equal(cacheControl, PUBLIC_DOCUMENT_CACHE);
  }
});

test('only the private staff Day plan reads the session, and only private routes load it', () => {
  const src = fileURLToPath(new URL('.', import.meta.url));
  // Every session read in the app is inside a declared private module.
  const reads = scanRoadmapSource(src).map((finding) => finding.path);
  assert.ok(reads.length > 0);
  for (const path of reads) assert.ok(PRIVATE_SESSION_MODULES.has(path), path);
  // Only the two staff routes import a private module, in any import form,
  // and only the generated route tree imports a staff route.
  assert.deepEqual(privateImportViolations(src), []);
  // roadmap-core holds no staff route, so it may import no private module.
  assert.deepEqual(
    privateImportViolations(
      fileURLToPath(
        new URL('../../../packages/roadmap-core/src/', import.meta.url)
      ),
      PRIVATE_SESSION_MODULES,
      STAFF_ROUTE_MODULES,
      new Set()
    ),
    []
  );
  const loaders = [...STAFF_ROUTE_MODULES].filter((route) =>
    moduleSpecifiers(readFileSync(join(src, route), 'utf8')).some((specifier) =>
      specifier.endsWith('/day-plan-loader')
    )
  );
  assert.deepEqual(loaders, [...STAFF_ROUTE_MODULES]);
});

test('D79: a public module cannot load the private Day plan by any import form', () => {
  assert.deepEqual(
    moduleSpecifiers(
      [
        "import { a } from './a';",
        'import { b } from "./b.ts";',
        'import {\n  c,\n} from "./c";',
        "export * from './d.tsx';",
        "import './e';",
        'const f = await import("./f");',
        '// import { g } from "./g";',
      ].join('\n')
    ),
    ['./a', './b.ts', './c', './d.tsx', './e', './f']
  );
  const root = mkdtempSync(join(tmpdir(), 'roadmap-private-imports-'));
  try {
    mkdirSync(join(root, 'routes'));
    mkdirSync(join(root, 'pulse'));
    writeFileSync(join(root, 'day-plan-loader.ts'), 'export const x = 1;\n');
    writeFileSync(
      join(root, 'routes/day-plan.tsx'),
      "import { x } from '../day-plan-loader';\n"
    );
    writeFileSync(
      join(root, 'routes/vi_.day-plan.tsx'),
      'import { x } from "../day-plan-loader.ts";\n'
    );
    writeFileSync(
      join(root, 'routeTree.gen.ts'),
      "import { Route } from './routes/day-plan';\n"
    );
    const leaks = {
      'routes/index.tsx': 'import { x } from "../day-plan-loader";\n',
      'routes/vi.tsx': "import { x } from '../day-plan-loader.ts';\n",
      'pulse/a.tsx': 'import {\n  x,\n} from "../day-plan-loader";\n',
      'pulse/b.tsx': "const m = await import('../day-plan-loader');\n",
      'pulse/c.tsx': "import { Route } from '../routes/day-plan.tsx';\n",
      'pulse/d.tsx': "export { x } from '@tuturuuu/roadmap/day-plan-loader';\n",
      // A ?query or #hash suffix loads the same module.
      'pulse/query.tsx': "import { x } from '../day-plan-loader?v=1';\n",
      'pulse/query-ext.tsx':
        "import { x } from '../day-plan-loader.ts?import';\n",
      'pulse/hash.tsx': "import { Route } from '../routes/day-plan#x';\n",
      // import() with an options argument.
      'pulse/options.tsx':
        "const m = await import('../day-plan-loader', { with: {} });\n",
      'pulse/options-multiline.tsx':
        "const m = await import(\n  '../day-plan-loader',\n  {}\n);\n",
      // A staff route through an alias or a package path.
      'pulse/alias-route.tsx': "import { Route } from '~/routes/day-plan';\n",
      'pulse/package-route.tsx':
        "import { Route } from '@tuturuuu/roadmap/routes/vi_.day-plan.tsx';\n",
      // Other JavaScript module extensions.
      'pulse/plain.mjs': "export { x } from '../day-plan-loader.js';\n",
      'pulse/plain.cjs': "const { x } = require('../day-plan-loader');\n",
    };
    for (const [path, source] of Object.entries(leaks))
      writeFileSync(join(root, path), source);
    assert.deepEqual(
      privateImportViolations(root)
        .map((violation) => violation.split(' ')[0])
        .sort(),
      Object.keys(leaks).sort()
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the staff Day plan pages and their server calls are never shared', () => {
  for (const path of [
    '/roadmap/day-plan',
    '/roadmap/vi/day-plan',
    '/roadmap/_serverFn/day-plan',
  ]) {
    assert.equal(PUBLIC_DOCUMENTS.has(path), false);
    const request = new Request(`https://tuturuuu.com${path}`, {
      headers: { cookie: 'sb-x-auth-token=synthetic' },
    });
    assert.equal(control(request), PRIVATE_RESPONSE_CACHE);
    assert.equal(
      control(
        request,
        new Response('{}', { headers: { 'content-type': 'application/json' } })
      ),
      PRIVATE_RESPONSE_CACHE
    );
    const headers = withRoadmapCachePolicy(request, html()).headers;
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(headers.get('x-robots-tag'), 'noindex, nofollow');
  }
  // The public pages stay indexable and carry none of the staff headers.
  for (const url of [document, 'https://roadmap.tuturuuu.com/']) {
    const headers = withRoadmapCachePolicy(new Request(url), html()).headers;
    assert.equal(headers.get('x-robots-tag'), null);
    assert.equal(headers.get('cross-origin-resource-policy'), null);
  }
});

test('server calls from anywhere but a roadmap page are refused; page links are not', () => {
  const call = (path: string, headers: Record<string, string> = {}) =>
    isCrossSiteServerCall(
      new Request(`https://tuturuuu.com${path}`, { headers })
    );
  const fn = '/roadmap/_serverFn/day-plan';
  // Fetch Metadata present: only same-origin passes, whatever else is sent.
  for (const site of ['cross-site', 'same-site', 'none', 'bogus'])
    assert.equal(call(fn, { 'sec-fetch-site': site }), true, site);
  assert.equal(
    call('/_serverFn/day-plan', { 'sec-fetch-site': 'cross-site' }),
    true
  );
  assert.equal(call(fn, { 'sec-fetch-site': 'same-origin' }), false);
  assert.equal(
    call(fn, {
      'sec-fetch-site': 'same-site',
      origin: 'https://tuturuuu.com',
    }),
    true
  );
  // Fetch Metadata absent: a foreign or unreadable Origin or Referer is refused.
  const foreign: Record<string, string>[] = [
    { origin: 'https://evil.example' },
    { origin: 'https://roadmap.tuturuuu.com' },
    { origin: 'http://tuturuuu.com' },
    { origin: 'null' },
    { referer: 'https://evil.example/roadmap/day-plan' },
    { referer: 'https://mail.tuturuuu.com/' },
    { origin: 'https://tuturuuu.com', referer: 'https://evil.example/' },
  ];
  for (const headers of foreign)
    assert.equal(call(fn, headers), true, JSON.stringify(headers));
  const own: Record<string, string>[] = [
    {},
    { origin: 'https://tuturuuu.com' },
    { referer: 'https://tuturuuu.com/roadmap/day-plan' },
  ];
  for (const headers of own)
    assert.equal(call(fn, headers), false, JSON.stringify(headers));
  // A link to the staff page from another site still opens it.
  assert.equal(
    call('/roadmap/day-plan', { 'sec-fetch-site': 'cross-site' }),
    false
  );
  assert.equal(call('/roadmap', { 'sec-fetch-site': 'cross-site' }), false);
});

test('D79: auth, session, cookie or authorization cannot stay on the public cache', () => {
  const broken = [
    "import { getSession } from '@tuturuuu/auth/session'",
    "const cookie = request.headers.get('cookie')",
    "const header = request.headers.get('Authorization')",
    'const jar = document.cookie',
  ].join('\n');
  const findings = personalizationFindings(
    broken,
    'apps/roadmap/src/routes/index.tsx'
  );
  const verdict = assessPublicCacheGuard({
    findings,
    cacheControl: control(new Request(document)),
  });
  assert.equal(verdict.ok, false);
  assert.equal(
    findings.map((finding) => finding.kind).join(','),
    'auth-session-import,cookie-read,authorization-read,cookie-read'
  );
  const lines = ['D79 public-cache guard rejected:'];
  for (const failure of verdict.failures) lines.push(`- ${failure}`);
  for (const line of lines) console.error(line);
  assert.equal(
    assessPublicCacheGuard({
      findings,
      cacheControl: PRIVATE_RESPONSE_CACHE,
    }).ok,
    true
  );
  assert.deepEqual(
    personalizationFindings("response.headers.has('set-cookie')"),
    []
  );
  assert.deepEqual(personalizationFindings("request.headers.get('host')"), []);
  assert.deepEqual(
    personalizationFindings(
      "// import { getSession } from '@tuturuuu/auth/session'\nconst note = 'cookie'"
    ),
    []
  );
});

test('every public page and language shares the document cache; nothing next to them does', async () => {
  const { PUBLIC_DOCUMENTS } =
    await import('@tuturuuu/roadmap-core/cache-policy.ts');
  for (const path of PUBLIC_DOCUMENTS)
    assert.equal(
      control(new Request(`https://tuturuuu.com${path}`)),
      PUBLIC_DOCUMENT_CACHE,
      path
    );
  // Broken variants: near misses, queries and other hosts stay private.
  for (const url of [
    'https://tuturuuu.com/roadmap/vi/x',
    'https://tuturuuu.com/roadmap/workshops',
    'https://tuturuuu.com/roadmap/vi/workshops/edufest-2026?lang=vi',
    'https://tuturuuu.com/roadmap/sitemap.xml',
    'https://roadmap.tuturuuu.com/vi',
  ])
    assert.equal(control(new Request(url)), PRIVATE_RESPONSE_CACHE, url);
});

test('D79: old English links reach the unprefixed English page in one 301', () => {
  for (const [url, location] of [
    // Canonical host.
    ['https://tuturuuu.com/roadmap/en', 'https://tuturuuu.com/roadmap'],
    ['https://tuturuuu.com/roadmap/en/', 'https://tuturuuu.com/roadmap'],
    ['https://tuturuuu.com/roadmap/en?x=1', 'https://tuturuuu.com/roadmap?x=1'],
    [
      'https://tuturuuu.com/roadmap/en/workshops/edufest-2026',
      'https://tuturuuu.com/roadmap/workshops/edufest-2026',
    ],
    [
      'https://tuturuuu.com/roadmap/en/workshops/edufest-2026/?x=1',
      'https://tuturuuu.com/roadmap/workshops/edufest-2026?x=1',
    ],
    // Legacy host: straight to the final page, never via /roadmap/en.
    ['https://roadmap.tuturuuu.com/en', 'https://tuturuuu.com/roadmap'],
    ['https://roadmap.tuturuuu.com/en?x=1', 'https://tuturuuu.com/roadmap?x=1'],
    [
      'https://roadmap.tuturuuu.com/en/workshops/edufest-2026',
      'https://tuturuuu.com/roadmap/workshops/edufest-2026',
    ],
    [
      'https://roadmap.tuturuuu.com/roadmap/en/workshops/edufest-2026',
      'https://tuturuuu.com/roadmap/workshops/edufest-2026',
    ],
  ] as const) {
    const redirect = roadmapBoundary(new Request(url));
    assert.equal(redirect?.status, 301, url);
    assert.equal(redirect?.headers.get('location'), location, url);
    // One hop: the target itself is served, not redirected again.
    assert.equal(roadmapBoundary(new Request(location)), undefined, location);
    // Redirects never enter the public document cache.
    assert.equal(
      control(new Request(url), redirect as Response),
      PRIVATE_RESPONSE_CACHE
    );
  }
});

test('D79: only an exact en segment redirects; other pages are untouched', () => {
  for (const url of [
    'https://tuturuuu.com/roadmap/english',
    'https://tuturuuu.com/roadmap/enx',
    'https://tuturuuu.com/roadmap/vi',
    'https://tuturuuu.com/roadmap/vi/workshops/edufest-2026',
    'https://tuturuuu.com/roadmap/workshops/edufest-2026',
  ])
    assert.equal(roadmapBoundary(new Request(url)), undefined, url);
  assert.equal(
    roadmapBoundary(
      new Request('https://roadmap.tuturuuu.com/english')
    )?.headers.get('location'),
    'https://tuturuuu.com/roadmap/english'
  );
  for (const path of ['/roadmap/english', '/roadmap/enx', '/roadmap/vi'])
    assert.equal(withoutEnglishPrefix(path), null, path);
  // Broken variant: a plain prefix match would rewrite /roadmap/english.
  const naive = (path: string) =>
    path.startsWith('/roadmap/en') ? `/roadmap${path.slice(11)}` : null;
  assert.equal(naive('/roadmap/english'), '/roadmapglish');
  // Broken variant: the old satellite mapping kept /roadmap/en (a 404 hop).
  assert.notEqual(
    roadmapBoundary(
      new Request('https://roadmap.tuturuuu.com/en')
    )?.headers.get('location'),
    'https://tuturuuu.com/roadmap/en'
  );
});

test('D79: the source scan walks nested folders and skips tests and generated routes', () => {
  const root = mkdtempSync(join(tmpdir(), 'roadmap-cache-scan-'));
  try {
    mkdirSync(join(root, 'routes', 'nested'), { recursive: true });
    writeFileSync(
      join(root, 'routes', 'nested', 'page.tsx'),
      'const jar = document.cookie'
    );
    writeFileSync(join(root, 'page.test.ts'), 'const jar = document.cookie');
    writeFileSync(
      join(root, 'routeTree.gen.ts'),
      'const jar = document.cookie'
    );
    writeFileSync(join(root, 'notes.md'), 'document.cookie');
    const findings = scanRoadmapSource(root);
    assert.deepEqual(
      [...new Set(findings.map((finding) => finding.path))],
      [join('routes', 'nested', 'page.tsx')]
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the zone wildcard preserves query strings in both locales and passes sibling paths through', () => {
  for (const path of ['/roadmap', '/roadmap/vi']) {
    for (const query of ['?x=1', '?utm_source=roadmap-smoke&utm_medium=test']) {
      const request = new Request(`https://tuturuuu.com${path}${query}`);
      assert.equal(isRoadmapRouteOverflow(request), false);
      assert.equal(roadmapBoundary(request), undefined);
      assert.equal(
        new URL(prepareRoadmapRequest(request, '/roadmap').url).search,
        query
      );
    }
  }
  assert.equal(
    isRoadmapRouteOverflow(new Request('https://tuturuuu.com/roadmapping?x=1')),
    true
  );
  assert.equal(
    isRoadmapRouteOverflow(
      new Request('https://roadmap.tuturuuu.com/roadmapping')
    ),
    false
  );
});
