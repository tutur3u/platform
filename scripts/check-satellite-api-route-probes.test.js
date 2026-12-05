const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  beforeFilesProtectsV1,
  findRouteViolations,
  findSwallowingRoutes,
} = require('./check-satellite-api-catchall.js');
const {
  matchingWebApiPaths,
  webApiRoutes,
} = require('./check-satellite-api-catchall/route-matches.js');
const { main } = require('./check-satellite-api-catchall/cli.js');
const { EXCEPTIONS } = require('./check-satellite-api-catchall/exceptions.js');

const repoRoot = path.resolve(__dirname, '..');
const webRoutes = {
  'apps/web/src/app/api/v1/workspaces/route.ts': '',
  'apps/web/src/app/api/workspaces/invitations/route.ts': '',
};

const FALLBACK = `export default {
  async rewrites() {
    return { fallback: [{ source: '/api/:path*', destination: \`\${WEB}/api/:path*\` }] };
  },
};`;
function scan(files, extra = {}) {
  files = { ...webRoutes, ...files };
  return findSwallowingRoutes({
    ...extra,
    files: Object.keys(files),
    readText: (file) => files[file],
  });
}

test('uses existing Web paths and ignores legacy files without app-router entries', () => {
  const board = 'apps/whiteboards/src/app/[locale]/[wsId]/[boardId]/page.tsx';
  const home = 'apps/whiteboards/src/app/[locale]/[wsId]/page.tsx';
  const webReport = 'apps/web/src/app/api/reports/upload-url/route.ts';
  assert.ok(fs.statSync(path.join(repoRoot, webReport)).isFile());
  const files = {
    'apps/whiteboards/next.config.ts': FALLBACK,
    'apps/web/src/legacy-api-routes/ghost/resource/route.ts': '',
    [webReport]: '',
    [board]: '',
    [home]: '',
  };
  assert.deepEqual(
    webApiRoutes(Object.keys(files)).map(({ route }) => route),
    ['/api/reports/upload-url']
  );
  assert.deepEqual(scan(files), [board]);
});

test('uses the real route tree to detect a new static resource name', () => {
  const web = 'apps/web/src/app/api/v1/integrations/discord/route.ts';
  const page =
    'apps/workspace/src/app/[locale]/[wsId]/integrations/discord/page.tsx';
  const files = { 'apps/workspace/next.config.ts': FALLBACK, [page]: '' };
  assert.deepEqual(scan(files), []);
  assert.deepEqual(scan({ ...files, [web]: '' }), [page]);
});

test('a constrained crawler rewrite dispatches matching requests to the same Web path', () => {
  const page =
    'apps/workspace/src/app/[locale]/[wsId]/crawlers/[crawlerId]/page.tsx';
  const web = 'apps/web/src/app/api/[wsId]/crawlers/domains/route.ts';
  const source =
    '/api/:wsId((?!v1(?:/|$))[^/]+)/crawlers/:operation(domains|list|uncrawled)';
  const config = (destination) =>
    "import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';\n" +
    'const WEB = resolveTuturuuuWebAppUrl();\n' +
    FALLBACK.replace(
      'return { fallback',
      'return { beforeFiles: [{ source: ' +
        JSON.stringify(source) +
        ', destination: ' +
        destination +
        ' }], fallback'
    );
  const scanWith = (destination) =>
    scan({
      [web]: '',
      [page]: '',
      'apps/workspace/next.config.ts': config(destination),
    });

  assert.deepEqual(scanWith('`${WEB}/api/:wsId/crawlers/:operation`'), []);
  assert.deepEqual(
    scanWith("'https://tuturuuu.com/api/:wsId/crawlers/:operation'"),
    []
  );
  assert.deepEqual(scanWith('`${WEB}/api/:operation/crawlers/:wsId`'), [page]);
  assert.deepEqual(
    scanWith("'https://tuturuuu.com.example/api/:wsId/crawlers/:operation'"),
    [page]
  );
});

test('a static-first satellite API route is not a dynamic page', () => {
  const handler = 'apps/finance/src/app/api/v1/workspaces/route.ts';
  assert.deepEqual(
    matchingWebApiPaths(
      'api/v1/workspaces',
      webApiRoutes(Object.keys(webRoutes))
    ),
    []
  );
  assert.deepEqual(
    scan({ 'apps/finance/next.config.ts': FALLBACK, [handler]: '' }),
    []
  );
});

test('keeps non-v1 Whiteboards API handlers local before dynamic pages', () => {
  const page = 'apps/whiteboards/src/app/[locale]/[wsId]/[boardId]/page.tsx';
  const routes = [
    'api/auth/logout',
    'api/auth/verify-app-token',
    'api/workspaces/[wsId]',
  ];
  const sources = Object.fromEntries(
    routes.map((route) => ['apps/web/src/app/' + route + '/route.ts', ''])
  );
  const files = {
    ...sources,
    'apps/whiteboards/next.config.ts': FALLBACK,
    [page]: '',
  };
  const handlers = Object.fromEntries(
    routes.map((route) => [
      'apps/whiteboards/src/app/' + route + '/route.ts',
      '',
    ])
  );

  const inspect = (snapshot) =>
    findRouteViolations({
      files: Object.keys(snapshot),
      readText: (file) => snapshot[file],
    });
  assert.deepEqual(inspect(files), [
    { file: page, matches: routes.map((route) => '/' + route) },
  ]);
  assert.deepEqual(inspect({ ...files, ...handlers }), []);
  assert.deepEqual(
    inspect({
      ...files,
      ...handlers,
      'apps/whiteboards/src/app/api/auth/logout/route.ts': null,
    }),
    [{ file: page, matches: ['/api/auth/logout'] }]
  );
});

test('the CLI reports the page and the Web routes it shadows', (t) => {
  const page = 'apps/whiteboards/src/app/[locale]/[wsId]/[boardId]/page.tsx';
  const routes = ['/api/auth/logout', '/api/workspaces/[wsId]'];
  const stderr = t.mock.method(console, 'error', () => {});
  const result = main([], () => [{ file: page, matches: routes }]);
  assert.equal(result, 1);
  const diagnostic = stderr.mock.calls[0].arguments[0];
  assert.ok(diagnostic.includes(page + ': ' + routes.join(', ')), diagnostic);
});

test('an app-owned v1 handler is excluded from the early Web rewrite', () => {
  const helper =
    "import { createTuturuuuWebApiV1Rewrites as early } from '@tuturuuu/utils/next-config';\n";
  const source =
    helper +
    FALLBACK.replace(
      'return { fallback',
      "return { beforeFiles: early('https://tuturuuu.com', ['/api/v1/workspaces']), fallback"
    );
  assert.equal(
    beforeFilesProtectsV1(
      source,
      ['/api/v1/workspaces'],
      ['/api/v1/workspaces']
    ),
    false
  );
});

test('only the exact Cron Control deadline reminder path is excluded', () => {
  const routes = webApiRoutes([
    'apps/web/src/app/api/cron/tasks/deadline-reminders/route.ts',
    'apps/web/src/app/api/cron/tasks/another-route/route.ts',
  ]);
  assert.deepEqual(
    routes.map(({ route }) => route),
    ['/api/cron/tasks/another-route']
  );
});

test('route exceptions are exact and fail once they expire', () => {
  const page = 'apps/finance/src/app/[locale]/[wsId]/[id]/page.tsx';
  const expires = '2026-12-08T12:00:00+07:00';
  const exception = {
    owner: 'Start lead',
    task: 'VHP-374',
    expires,
    routes: { [page]: ['/api/v1/workspaces', '/api/workspaces/invitations'] },
  };
  const files = {
    'apps/finance/next.config.ts': FALLBACK,
    [page]: '',
    [EXCEPTIONS]: JSON.stringify(exception),
  };
  const before = Date.parse(expires) - 1;
  assert.deepEqual(scan(files, { now: before }), []);
  assert.deepEqual(
    scan(
      { ...files, 'apps/web/src/app/api/v1/new/route.ts': '' },
      { now: before }
    ),
    [page]
  );
  assert.throws(
    () => scan(files, { now: Date.parse(expires) }),
    /expired at .* Resolve VHP-374/
  );
});

test('rejects stale exceptions per page and Web route', () => {
  const page = 'apps/finance/src/app/[locale]/[wsId]/[id]/page.tsx';
  const removed = 'apps/finance/src/app/[locale]/[wsId]/deleted/page.tsx';
  const exception = {
    owner: 'Start lead',
    task: 'VHP-374',
    expires: '2026-12-08T12:00:00+07:00',
    routes: {
      [page]: ['/api/v1/workspaces', '/api/was/removed'],
      [removed]: ['/api/v1/workspaces'],
    },
  };
  const files = {
    'apps/finance/next.config.ts': FALLBACK,
    [page]: '',
    [EXCEPTIONS]: JSON.stringify(exception),
  };
  const now = Date.parse(exception.expires) - 1;

  assert.throws(
    () => scan(files, { now }),
    (error) => {
      const lines = error.message.split('\n').slice(1);
      assert.deepEqual(lines, [
        '  ' + page + ': /api/was/removed',
        '  ' + removed + ': /api/v1/workspaces',
      ]);
      return true;
    }
  );
  exception.routes = {
    [page]: ['/api/v1/workspaces', '/api/workspaces/invitations'],
  };
  assert.deepEqual(
    scan({ ...files, [EXCEPTIONS]: JSON.stringify(exception) }, { now }),
    []
  );
});

test('an empty exception list does not expire', () => {
  const expires = '2026-12-08T12:00:00+07:00';
  const exception = {
    owner: 'Start lead',
    task: 'VHP-374',
    expires,
    routes: {},
  };
  assert.deepEqual(
    scan(
      { [EXCEPTIONS]: JSON.stringify(exception) },
      { now: Date.parse(expires) }
    ),
    []
  );
});
