const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  beforeFilesProtectsV1,
  findApiFallbackApps,
  findSwallowingRoutes,
  hasApiFallback,
  localV1Routes,
  nativeWorkerHandlesApi,
  proxyRewritesApi,
} = require('./check-satellite-api-catchall.js');

const {
  matchingWebApiPaths,
  rewriteMatches,
  webApiRoutes,
} = require('./check-satellite-api-catchall/route-matches.js');

const webRoutes = {
  'apps/web/src/app/api/v1/workspaces/route.ts': '',
  'apps/web/src/app/api/workspaces/invitations/route.ts': '',
};

function swallowsApiPaths(route) {
  return (
    matchingWebApiPaths(route, webApiRoutes(Object.keys(webRoutes))).length > 0
  );
}

const FALLBACK = `export default {
  async rewrites() {
    return { fallback: [{ source: '/api/:path*', destination: \`\${WEB}/api/:path*\` }] };
  },
};`;
const PROXY = `export function proxy(request) {
  if (request.nextUrl.pathname.startsWith('/api')) {
    return NextResponse.rewrite(new URL(request.nextUrl.pathname, WEB));
  }
}`;

function scan(files, extra = {}) {
  files = { ...webRoutes, ...files };
  return findSwallowingRoutes({
    ...extra,
    files: Object.keys(files),
    readText: (file) => files[file],
  });
}

test('no repository route swallows a satellite /api fallback', () => {
  assert.deepEqual(
    findSwallowingRoutes({
      commit: process.env.TUTURUUU_CHECK_COMMITTED_TREE || undefined,
    }),
    []
  );
});

test('matches broad catch-alls and fixed-length route shapes against API probes', () => {
  assert.equal(swallowsApiPaths('[locale]/[wsId]/[...slug]'), true);
  assert.equal(
    swallowsApiPaths('[locale]/(dashboard)/[wsId]/[[...slug]]'),
    true
  );
  assert.equal(swallowsApiPaths('[locale]/[wsId]/tasks/[[...slug]]'), false);
  assert.equal(swallowsApiPaths('[locale]/[wsId]/[id]'), true);
  assert.equal(swallowsApiPaths('[locale]/[wsId]/[id]/view'), false);
});

test('reads the /api fallback and a proxy-level /api rewrite', () => {
  assert.equal(hasApiFallback(FALLBACK), true);
  assert.equal(hasApiFallback('export default {}'), false);
  assert.equal(proxyRewritesApi(PROXY), true);
  assert.equal(proxyRewritesApi('export function proxy() {}'), false);
});

test('fails a catch-all in a fallback-only satellite', () => {
  const page = 'apps/finance/src/app/[locale]/[wsId]/[...slug]/page.tsx';
  assert.deepEqual(
    scan({ 'apps/finance/next.config.ts': FALLBACK, [page]: '' }),
    [page]
  );
});

test('accepts the catch-all when the proxy rewrites /api first, or without a fallback', () => {
  const page = 'apps/git/src/app/[locale]/[owner]/[repo]/[[...view]]/page.tsx';
  assert.deepEqual(
    scan({
      'apps/git/next.config.ts': FALLBACK,
      'apps/git/src/proxy.ts': PROXY,
      [page]: '',
    }),
    []
  );
  assert.deepEqual(
    scan({
      'apps/wiki/next.config.ts': 'export default {}',
      'apps/wiki/src/app/[locale]/[...path]/page.tsx': '',
    }),
    []
  );
});

test('a rewrite outside the API branch does not protect the fallback', () => {
  const proxy = [
    'export function proxy(request) {',
    '  if (request.nextUrl.pathname.startsWith("/api")) return NextResponse.next();',
    '  return NextResponse.rewrite(new URL("/web", WEB));',
    '}',
  ].join('\n');
  assert.equal(proxyRewritesApi(proxy), false);
});

test('prose examples do not declare a Next fallback or proxy rewrite', () => {
  assert.equal(hasApiFallback(`/* ${FALLBACK} */ export default {};`), false);
  assert.equal(
    proxyRewritesApi(`/* ${PROXY} */ export function proxy() {}`),
    false
  );
});

test('checks the committed fallback and routes without local edits or drafts', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'satellite-catchall-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', rootDir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(rootDir, '.git', 'fixture-hooks'));
  const config = 'apps/finance/next.config.ts';
  const page = 'apps/finance/src/app/[locale]/[wsId]/[...slug]/page.tsx';
  const write = (file, text) => {
    const absolute = path.join(rootDir, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, text);
  };
  write(config, FALLBACK);
  git('add', '--', config);
  git('commit', '-qm', 'test: fallback fixture');
  const clean = git('rev-parse', 'HEAD');
  write(page, '');
  assert.deepEqual(findSwallowingRoutes({ rootDir, commit: clean }), []);
  assert.deepEqual(findSwallowingRoutes({ rootDir }), [page]);
  git('add', '--', page);
  git('commit', '-qm', 'test: shadowing fixture');
  const broken = git('rev-parse', 'HEAD');
  write('apps/finance/src/proxy.ts', PROXY);
  assert.deepEqual(findSwallowingRoutes({ rootDir, commit: broken }), [page]);
  assert.deepEqual(findSwallowingRoutes({ rootDir }), []);
});

test('contacts-style conditional rewrites leave the catch-all exposed', () => {
  const proxy = [
    'export function proxy(request) {',
    '  if (request.nextUrl.pathname.startsWith("/api")) {',
    '    if (request.method === "POST" && request.nextUrl.pathname.endsWith("/links/repair")) {',
    '      return NextResponse.rewrite(new URL(request.nextUrl.pathname, WEB));',
    '    }',
    '    if (request.nextUrl.pathname.endsWith("/topic-announcements")) {',
    '      return NextResponse.rewrite(new URL(request.nextUrl.pathname, WEB));',
    '    }',
    '    return NextResponse.next();',
    '  }',
    '}',
  ].join('\n');
  const page = 'apps/contacts/src/app/[locale]/[wsId]/[...slug]/page.tsx';
  assert.deepEqual(
    scan({
      'apps/contacts/next.config.ts': FALLBACK,
      'apps/contacts/src/proxy.ts': proxy,
      [page]: '',
    }),
    [page]
  );
});

test('an earlier fall-through return defeats a final API rewrite', () => {
  const proxy = PROXY.replace(
    '    return NextResponse.rewrite',
    '    if (request.method === "POST") return NextResponse.next();\n    return NextResponse.rewrite'
  );
  assert.equal(proxyRewritesApi(proxy), false);
});

test('recognizes a fallback array returned through shorthand', () => {
  assert.equal(
    hasApiFallback(
      FALLBACK.replace('return { fallback: [{', 'const fallback = [{').replace(
        '}] };',
        '}]; return { fallback };'
      )
    ),
    true
  );
});

test('recognizes a fallback source held in a variable entry', () => {
  assert.equal(
    hasApiFallback(`const api = { source: '/api/:path*', destination: WEB };
    export default { rewrites: async () => ({ fallback: [api] }) };`),
    true
  );
});

test('recognizes constant template literals and one-or-more API matches', () => {
  assert.equal(
    hasApiFallback(`const prefix = '/api';
    export default { rewrites: () => ({ fallback: [{ source: \`\${prefix}/:path+\` }] }) };`),
    true
  );
});

test('reads a shared Next config wrapper with aliased and local inputs', () => {
  assert.equal(
    hasApiFallback(
      `import { createTuturuuuNextConfig as nextConfig } from '@tuturuuu/utils/next-config';
    const routes = [{ source: '/api/:path*' }];
    const options = { rewrites: async () => ({ fallback: routes }) };
    export default nextConfig(options);`
    ),
    true
  );
});

test('stops on unknown config or fallback expressions for at-risk routes', () => {
  const page = 'apps/finance/src/app/[locale]/[wsId]/[...slug]/page.tsx';
  for (const config of [
    'export default buildConfig();',
    'export default { async rewrites() { return remoteRewrites(); } };',
    'export default { rewrites: () => ({ fallback: [{ source: remoteSource() }] }) };',
    'export default {',
  ]) {
    assert.throws(
      () => scan({ 'apps/finance/next.config.ts': config, [page]: '' }),
      /apps\/finance\/next.config.ts/
    );
  }
});

test('detects every current satellite using an API fallback', () => {
  const expected = [
    'admin',
    'ai',
    'calendar',
    'chat',
    'cms',
    'contacts',
    'drive',
    'external',
    'finance',
    'forms',
    'git',
    'hive',
    'inventory',
    'learn',
    'lettin',
    'mail',
    'marketing',
    'meet',
    'mind',
    'nova',
    'parley',
    'pay',
    'playground',
    'rewise',
    'shortener',
    'storefront',
    'tasks',
    'teach',
    'track',
    'whiteboards',
    'workspace',
  ];
  assert.deepEqual(
    findApiFallbackApps(),
    expected.map((app) => 'apps/' + app)
  );
});

test('flags parallel catch-alls, route handlers, and JavaScript pages', () => {
  const routes = [
    'apps/finance/src/app/[locale]/@panel/[wsId]/[...slug]/page.tsx',
    'apps/finance/src/app/[locale]/[wsId]/[...slug]/route.ts',
    'apps/finance/app/[locale]/[wsId]/[...slug]/page.js',
  ];
  assert.deepEqual(
    scan({
      'apps/finance/next.config.ts': FALLBACK,
      ...Object.fromEntries(routes.map((route) => [route, ''])),
    }),
    [...routes].sort()
  );
});

test('a non-API fallback does not make the catch-all unsafe for API calls', () => {
  const page = 'apps/wiki/src/app/[locale]/[...path]/page.tsx';
  assert.deepEqual(
    scan({
      'apps/wiki/next.config.ts': FALLBACK.replace(
        "source: '/api/",
        "source: '/assets/"
      ),
      [page]: '',
    }),
    []
  );
});

test('ignores intercepted catch-alls on soft navigations', () => {
  // Interception rewrites require Next-Url, which ordinary API requests omit.
  for (const prefix of ['(.)', '(..)']) {
    assert.equal(
      swallowsApiPaths('[locale]/[wsId]/' + prefix + '[...slug]'),
      false
    );
  }
});

test('root guidance describes fallback order and places redirects in the proxy', () => {
  const guidance = fs.readFileSync(
    path.resolve(__dirname, '../AGENTS.md'),
    'utf8'
  );
  assert.match(guidance, /fallback rewrites run after dynamic routes/);
  assert.match(guidance, /non-migrated-route redirects in `proxy.ts`/i);
});

test('a fixed-depth dynamic Whiteboards page shadows the workspace list before fallback', () => {
  const page =
    'apps/whiteboards/src/app/[locale]/(dashboard)/[wsId]/[boardId]/page.tsx';
  assert.deepEqual(
    scan({ 'apps/whiteboards/next.config.ts': FALLBACK, [page]: '' }),
    [page]
  );
});

test('beforeFiles routes Web v1 and keeps app-owned route handlers local', () => {
  const config = 'apps/whiteboards/next.config.ts';
  const page = 'apps/whiteboards/src/app/[locale]/v1/[boardId]/page.tsx';
  const route =
    'apps/whiteboards/src/app/api/v1/workspaces/[wsId]/avatar/route.ts';
  const source =
    "import { createTuturuuuWebApiV1Rewrites as early } from '@tuturuuu/utils/next-config';\n" +
    FALLBACK.replace(
      'return { fallback',
      "return { beforeFiles: early('https://tuturuuu.com', ['/api/v1/workspaces/:wsId/avatar']), fallback"
    );
  const files = { [config]: source, [page]: '', [route]: '' };
  assert.deepEqual(scan(files), []);
  assert.deepEqual(
    scan({ ...files, [config]: source.replace('beforeFiles:', 'afterFiles:') }),
    [page]
  );
  assert.deepEqual(
    scan({
      ...files,
      [config]: source.replace(
        "'/api/v1/workspaces/:wsId/avatar'",
        "'/api/v1/workspaces'"
      ),
    }),
    [page]
  );
  assert.deepEqual(
    scan({
      ...files,
      'apps/whiteboards/src/app/api/v1/my-local-api/route.ts': '',
    }),
    [page]
  );

  const catchall =
    'apps/whiteboards/src/app/[locale]/[wsId]/[...path]/page.tsx';
  assert.deepEqual(scan({ ...files, [catchall]: '' }), [catchall]);
});

test('accepts a literal Web beforeFiles rewrite without local v1 routes', () => {
  const config = 'apps/finance/next.config.ts';
  const page = 'apps/finance/src/app/[locale]/v1/[id]/page.tsx';
  const source = FALLBACK.replace(
    'return { fallback',
    "return { beforeFiles: [{ source: '/api/v1/:path*', destination: 'https://tuturuuu.com/api/v1/:path*' }], fallback"
  );
  assert.deepEqual(scan({ [config]: source, [page]: '' }), []);
  assert.deepEqual(
    scan({
      [config]: source.replace('tuturuuu.com', 'wrong.example'),
      [page]: '',
    }),
    [page]
  );
});

const repoRoot = path.resolve(__dirname, '..');

test('legacy Next or native Worker protects Whiteboards and Git before fallback', () => {
  const files = execFileSync(
    'git',
    [
      '-C',
      repoRoot,
      'ls-files',
      '-z',
      'apps/web/src/app/api',
      'apps/git',
      'apps/whiteboards',
    ],
    { encoding: 'utf8' }
  ).split('\0');
  const readText = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
  for (const app of ['apps/git', 'apps/whiteboards']) {
    const nextConfigPath = path.join(repoRoot, app, 'next.config.ts');
    if (fs.existsSync(nextConfigPath)) {
      const local = localV1Routes(app, files);
      const probes = webApiRoutes(files)
        .map(({ probe }) => probe)
        .filter(
          (probe) =>
            !local.some((route) => rewriteMatches(route, [probe]).length)
        );
      assert.equal(
        beforeFilesProtectsV1(readText(app + '/next.config.ts'), local, probes),
        true,
        app
      );
    } else {
      assert.equal(
        nativeWorkerHandlesApi(readText(app + '/cloudflare/worker.ts')),
        true,
        `${app} without next.config.ts must handle API routes in its native Worker`
      );
    }
  }
  assert.deepEqual(localV1Routes('apps/whiteboards', files), [
    '/api/v1/workspaces/:wsId/ai/credits',
    '/api/v1/workspaces/:wsId/avatar',
    '/api/v1/workspaces/:wsId/avatar/upload-url',
  ]);
});

test('Whiteboards config fails validation if early routing or local exclusions drift', () => {
  const app = 'apps/whiteboards';
  const nextConfigPath = path.join(repoRoot, app, 'next.config.ts');
  const files = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z', app], {
    encoding: 'utf8',
  }).split('\0');
  const local = localV1Routes(app, files);
  const probes = webApiRoutes(Object.keys(webRoutes)).map(({ probe }) => probe);
  const early =
    '        ...createTuturuuuWebApiV1Rewrites(WEB_APP_URL, LOCAL_V1_ROUTES),\n';
  const config = fs.existsSync(nextConfigPath)
    ? fs.readFileSync(nextConfigPath, 'utf8')
    : [
        "import { createTuturuuuWebApiV1Rewrites } from '@tuturuuu/utils/next-config';",
        "const WEB_APP_URL = 'https://tuturuuu.com';",
        'const LOCAL_V1_ROUTES = [',
        "  '/api/v1/workspaces/:wsId/ai/credits',",
        "  '/api/v1/workspaces/:wsId/avatar',",
        "  '/api/v1/workspaces/:wsId/avatar/upload-url',",
        '];',
        'export default {',
        '  async rewrites() {',
        '    return {',
        '      beforeFiles: [',
        early.trimEnd(),
        '      ],',
        '      fallback: [',
        "        { source: '/api/:path*', destination: `${WEB_APP_URL}/api/:path*` },",
        '      ],',
        '    };',
        '  },',
        '};',
        '',
      ].join('\n');
  assert.ok(config.includes(early));
  const withoutEarly = config.replace(early, '');
  const fallback = withoutEarly.replace(
    'fallback: [\n',
    'fallback: [\n' + early
  );
  const editedExclusions = config.replace(
    "'/api/v1/workspaces/:wsId/avatar',",
    "'/api/v1/workspaces/:wsId/changed-avatar',"
  );
  assert.notEqual(editedExclusions, config);
  assert.equal(
    beforeFilesProtectsV1(fallback, local, probes),
    false,
    'moved to fallback'
  );
  assert.equal(
    beforeFilesProtectsV1(withoutEarly, local, probes),
    false,
    'early rule emptied'
  );
  assert.equal(
    beforeFilesProtectsV1(editedExclusions, local, probes),
    false,
    'edited exclusions'
  );
  assert.equal(
    beforeFilesProtectsV1(
      config,
      localV1Routes(app, [
        ...files,
        app + '/src/app/api/v1/new-local/route.ts',
      ]),
      probes
    ),
    false,
    'unlisted local handler'
  );
});

test('fallback satellites forbid workspace catch-alls beyond the API probes', () => {
  const app = 'apps/contacts';
  const route =
    app +
    '/src/app/[locale]/(dashboard)/[wsId]/[one]/[two]/[three]/[four]/[five]/[...slug]/page.tsx';
  const optional = route.replace('[...slug]', '[[...slug]]');
  assert.deepEqual(
    scan({ [app + '/next.config.ts']: FALLBACK, [route]: '', [optional]: '' }),
    [optional, route].sort()
  );
});

test('all seven named satellites have a matching route and actual API dispatch', () => {
  const native = ['apps', 'docs-app', 'sheets', 'slides', 'wiki'];
  const requested = [...native, 'git', 'whiteboards'];
  const files = execFileSync(
    'git',
    [
      '-C',
      repoRoot,
      'ls-files',
      '-z',
      ...requested.map((app) => 'apps/' + app),
    ],
    { encoding: 'utf8' }
  ).split('\0');
  const readText = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
  for (const app of requested) {
    const prefix = 'apps/' + app + '/src/app/';
    const routes = files.filter(
      (file) => file.startsWith(prefix) && file.endsWith('/page.tsx')
    );
    assert.ok(
      routes.some((route) =>
        swallowsApiPaths(route.slice(prefix.length, -'/page.tsx'.length))
      ),
      app
    );
  }
  for (const app of native) {
    const worker = readText('apps/' + app + '/cloudflare/worker.ts');
    assert.equal(nativeWorkerHandlesApi(worker), true, app);
  }
  const custom = readText('apps/apps/cloudflare/worker.ts');
  const shared = readText('apps/wiki/cloudflare/worker.ts');
  assert.equal(
    nativeWorkerHandlesApi(
      custom.replace(
        "url.pathname.startsWith('/api/')",
        "url.pathname.startsWith('/assets/')"
      )
    ),
    false
  );
  assert.equal(
    nativeWorkerHandlesApi(
      shared.replace(
        'await (await handler)(request, env, ctx)',
        'await renderPage(request)'
      )
    ),
    false
  );
});

test('a Worker file alone cannot exempt a satellite with a matching route', () => {
  const page = 'apps/wiki/src/app/[locale]/(dashboard)/[wsId]/[space]/page.tsx';
  assert.deepEqual(
    scan({
      'apps/wiki/next.config.ts': 'export default {}',
      'apps/wiki/cloudflare/worker.ts':
        'export default { fetch: () => renderPage() };',
      [page]: '',
    }),
    [page]
  );
});

test('matches equivalent fallback rewrite paths with Next syntax', () => {
  const page =
    'apps/whiteboards/src/app/[locale]/[wsId]/[[...review]]/page.tsx';
  for (const pattern of [
    '/api/:path*',
    '/api/:slug*',
    '/api/:path(.*)',
    '/api/(.*)',
  ]) {
    const config = FALLBACK.replace(
      "source: '/api/:path*'",
      "source: '" + pattern + "'"
    );
    assert.equal(hasApiFallback(config), true, pattern);
    assert.deepEqual(
      scan({ 'apps/whiteboards/next.config.ts': config, [page]: '' }),
      [page],
      pattern
    );
  }
});

test('matches static API resource names after dynamic page segments', () => {
  const config = 'apps/finance/next.config.ts';
  const pages = [
    'apps/finance/src/app/[locale]/[wsId]/workspaces/page.tsx',
    'apps/finance/src/app/[locale]/[space]/invitations/page.tsx',
  ];
  for (const page of pages)
    assert.deepEqual(scan({ [config]: FALLBACK, [page]: '' }), [page]);
});

test('a header condition or missing predicate cannot make an early rewrite unconditional', () => {
  const page = 'apps/finance/src/app/[locale]/[wsId]/[id]/page.tsx';
  const config = 'apps/finance/next.config.ts';
  for (const key of ['has', 'missing']) {
    const condition = key + ": [{ type: 'header', key: 'x-review-only' }], ";
    const source = FALLBACK.replace(
      "source: '/api/:path*'",
      "source: '/api/v1/:path*'"
    ).replace(
      'return { fallback',
      'return { beforeFiles: [{ ' +
        condition +
        "source: '/api/v1/:path*', destination: 'https://tuturuuu.com/api/v1/:path*' }], fallback"
    );
    assert.deepEqual(scan({ [config]: source, [page]: '' }), [page], key);
  }
});

test('rejects an early page response before the Worker API bridge', () => {
  const worker = fs.readFileSync(
    path.join(repoRoot, 'apps/wiki/cloudflare/worker.ts'),
    'utf8'
  );
  const prior = '      let response: Response;';
  const bypass = [
    '      if (new URL(request.url).pathname === "/api/v1/workspaces") {',
    '        return createBridgeStartHandler().fetch(request);',
    '      }',
  ].join('\n');
  assert.equal(nativeWorkerHandlesApi(worker), true);
  const early = worker.replace(prior, bypass + '\n' + prior);
  assert.notEqual(early, worker);
  assert.equal(nativeWorkerHandlesApi(early), false);
  const inner = worker.replace('      try {', '      try {\n' + bypass);
  assert.notEqual(inner, worker);
  assert.equal(nativeWorkerHandlesApi(inner), false);
});
