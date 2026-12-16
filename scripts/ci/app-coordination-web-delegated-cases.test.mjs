// Each way a Web-delegated app can drift back onto the coordination chain is
// reported by delegationViolations, on an in-memory app and workspace.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dirname, join, normalize } from 'node:path';
import { test } from 'node:test';
import { delegationViolations } from './app-coordination-web-delegated.mjs';

const entry = {
  app: 'shortener',
  guard: 'apps/shortener/src/native/api.server.ts',
  guardTest: 'apps/shortener/src/native/worker-api-guard.test.ts',
  workflow: '.github/workflows/shortener-cloudflare.yaml',
  workerEntry: 'apps/shortener/cloudflare/worker.ts',
  vitestConfig: 'apps/shortener/vitest.config.ts',
};
const VITE = 'apps/shortener/vite.config.mts';
const sha256 = (body) => createHash('sha256').update(body).digest('hex');
// Third-party packages the in-memory manifests declare.
const DECLARED = new Set(['react', 'vite-plus', 'vitest/config']);
const OPTION = "assuranceAuthority: 'web',";
const guard = `import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { forwardToCentralApi } from '@tuturuuu/start-bridge/api-forward';
import type { Database } from '@tuturuuu/types';
export function guardShortenerApi(request: Request) {
  const route = '/api/*';
  // Every other \`/api/*\` path forwards to Web, which verifies the token.
  return guardApiProxyRequest(request, {
    prefixBase: 'proxy:(shortener:api',
    ${OPTION}
  });
}
/** Forwards an unowned API path. */
export const forward = (request: Request) => forwardToCentralApi(request);`;
const pin = `const guardApiProxyRequest = vi.hoisted(() => vi.fn());
const { shortenerWorkerRequest } = await import('../../cloudflare/worker');
it('pins the options', async () => {
  await shortenerWorkerRequest(new Request(url), env);
  expect(guardApiProxyRequest).toHaveBeenCalledTimes(1);
  for (const [request, options] of guardApiProxyRequest.mock.calls) {
    expect(new URL(request.url).origin).toBe(origin);
    expect(options).toEqual({ prefixBase: 'proxy:shortener:api', ${OPTION} });
  }
});`;
const vite = `import { startBridgePreset } from '@tuturuuu/start-bridge/vite';
import { defineConfig } from 'vite-plus';
const bridge = startBridgePreset({
  appRoot: import.meta.url,
  app: 'shortener',
  shims: ['next/headers'],
});
export default defineConfig(() => ({ resolve: { alias: bridge.alias } }));`;
const vitest = `import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['src/link/**/*.test.ts', 'src/native/**/*.test.{ts,tsx}'] },
});`;
const workspace = {
  '@tuturuuu/start-bridge/vite': ['packages/start-bridge/src/vite/preset.ts'],
  // A Start bridge shim and a workspace package outside the scope.
  'next/headers': ['packages/start-bridge/src/next/headers.ts'],
  tuturuuu: ['packages/sdk/src/index.ts'],
  '@tuturuuu/start-bridge/api-forward': [
    'packages/start-bridge/src/core/api-forward.ts',
  ],
  '@tuturuuu/types': ['packages/types/src/index.ts'],
  '@tuturuuu/helpers/session': ['packages/helpers/src/session.ts'],
  '@tuturuuu/helpers/uses-secret': ['packages/helpers/src/uses-secret.ts'],
  '@tuturuuu/helpers/adapters': ['packages/helpers/src/adapters.ts'],
  // A Worker condition and a default condition load different files.
  '@tuturuuu/helpers/edge': [
    'packages/helpers/src/edge-stub.ts',
    'packages/helpers/src/edge-worker.ts',
  ],
  '#secret': ['packages/helpers/src/secret.ts'],
};
const packageFiles = {
  'packages/start-bridge/src/vite/preset.ts':
    'export const startBridgePreset = (options: object) => options;',
  'packages/start-bridge/src/next/headers.ts':
    'export const headers = (r: Request) => verifySignedAccessToken(r);',
  'packages/sdk/src/index.ts':
    'export const client = (r: Request) => createAppSessionToken(r);',
  'packages/start-bridge/src/core/api-forward.ts':
    "import { headers } from './headers';\nexport const forwardToCentralApi = (r: Request) => fetch(r, { headers });",
  'packages/start-bridge/src/core/headers.ts': 'export const headers = {};',
  'packages/types/src/index.ts': 'export type Database = {};',
  'packages/helpers/src/session.ts': "export { readSession } from './read';",
  'packages/helpers/src/edge-stub.ts': 'export const edge = () => null;',
  'packages/helpers/src/edge-worker.ts':
    'export const edge = (r: Request) => verifySignedAccessToken(r);',
  'packages/helpers/src/secret.ts':
    'export const secret = (env: Env) => env.APP_COORDINATION_TOKEN_SIGNER;',
  'packages/helpers/src/uses-secret.ts':
    "import { secret } from '#secret';\nexport default secret;",
  'packages/helpers/src/adapters.ts':
    'export const load = (kind: string) => import(`./adapters/${kind}`);',
  'packages/helpers/src/read.ts':
    'export const readSession = (r: Request) => verifyAppSessionRequest(r);',
};

function report(extra = {}, drop = [], pins = {}) {
  const files = {
    [entry.guard]: guard,
    [entry.guardTest]: pin,
    [entry.workflow]: 'jobs: {}',
    [entry.workerEntry]: 'export const shortenerWorkerRequest = () => null;',
    [VITE]: vite,
    [entry.vitestConfig]: vitest,
    ...extra,
  };
  for (const file of drop) delete files[file];
  const all = { ...packageFiles, ...files };
  const relative = (specifier, from) => {
    const base = normalize(join(dirname(from), specifier));
    return [base, `${base}.ts`].filter((path) => path in all).slice(0, 1);
  };
  const resolve = (specifier, from) => {
    if (Object.hasOwn(workspace, specifier)) return workspace[specifier];
    if (specifier.startsWith('@/'))
      return relative(`./${specifier.slice(2)}`, 'apps/shortener/src/x.ts');
    if (!specifier.startsWith('.')) return DECLARED.has(specifier) ? null : [];
    return relative(specifier, from);
  };
  // The recorded configs are pinned as written; a changed one is not.
  const pinned = {
    [VITE]: sha256(vite),
    [entry.vitestConfig]: sha256(vitest),
  };
  return delegationViolations(
    { pinned, ...entry, ...pins },
    Object.keys(files),
    (file) => all[file],
    resolve
  ).join('\n');
}

const inGuard = (from, to) => ({ [entry.guard]: guard.replace(from, to) });
const swap = (value) => inGuard(OPTION, value);
const before = (code) => inGuard('/** Forwards', `${code}\n/** Forwards`);
const inPin = (from, to) => ({ [entry.guardTest]: pin.replace(from, to) });
const inVite = (from, to) => ({ [VITE]: vite.replace(from, to) });
const inVitest = (from, to) => ({
  [entry.vitestConfig]: vitest.replace(from, to),
});
const NO_WEB = /api\.server\.ts does not delegate assurance to Web/u;
const NOT_LITERAL = /sets assuranceAuthority other than a literal 'web'/u;
const verification = (file, name) =>
  new RegExp(`${file} reaches token verification \\(${name}\\)`, 'u');

test('the recorded shape reports nothing', () => {
  assert.equal(report(), '');
  assert.equal(
    report({
      'apps/shortener/src/i18n/request.ts':
        'export const load = (locale: string) => import(`../../messages/${locale}.json`);',
    }),
    ''
  );
  assert.equal(report(swap('"assuranceAuthority": "web",')), '');
  // A third-party package is not followed.
  assert.equal(
    report({ 'apps/shortener/src/r.ts': "import { use } from 'react';" }),
    ''
  );
});

const cases = {
  'a secret, signer or fallback name in the app or its workflow': [
    [
      {
        'apps/shortener/cloudflare/native-profiles.json':
          '"APP_COORDINATION_TOKEN_NEXT_SECRET"',
      },
      /native-profiles\.json names a coordination secret/u,
    ],
    [
      { [entry.workflow]: 'secrets.TUTURUUU_APP_COORDINATION_SECRET' },
      /shortener-cloudflare\.yaml names a coordination secret/u,
    ],
    [
      { 'apps/shortener/env.example': 'APP_COORDINATION_TOKEN_SECRET=' },
      /env\.example names a coordination secret/u,
    ],
    [
      {
        'apps/shortener/cloudflare/fixture.mjs':
          '// APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK',
      },
      /fixture\.mjs names a coordination secret/u,
    ],
  ],
  'the guard stops passing a literal web': [
    [swap("assuranceAuthority: 'local',"), NOT_LITERAL],
    [swap(''), NO_WEB],
    [swap(`// ${OPTION}`), NO_WEB],
    [swap(`/* ${OPTION} */`), NO_WEB],
    [
      inGuard("'proxy:(shortener:api',\n    ", "'proxy:(shortener:api'// "),
      NO_WEB,
    ],
    [swap("assuranceAuthority: 'web' && 'local',"), NOT_LITERAL],
    [
      swap(
        "assuranceAuthority: 'web'\n      && (env.X === '1' ? 'local' : 'web'),"
      ),
      NOT_LITERAL,
    ],
    [swap('assuranceAuthority: web,'), NOT_LITERAL],
    [swap('assuranceAuthority: `web`,'), NOT_LITERAL],
    [swap('assuranceAuthority,'), NOT_LITERAL],
    [swap("['assuranceAuthority']: 'web',"), NOT_LITERAL],
    [swap(`${OPTION} ...overrides,`), NO_WEB],
    [swap(`${OPTION} ${OPTION}`), NO_WEB],
    [
      inGuard(
        'guardApiProxyRequest(request, {',
        'guardApiProxyRequest(...args, {'
      ),
      NO_WEB,
    ],
    [
      {
        'apps/shortener/src/other.ts': "options.assuranceAuthority = 'local';",
      },
      /other\.ts sets assuranceAuthority other than a literal 'web'/u,
    ],
  ],
  'a second guard call, import, alias or re-export': [
    [before("guardApiProxyRequest (request, { prefixBase: 'x' });"), NO_WEB],
    [before('guardApiProxyRequest?.(request, {});'), NO_WEB],
    [before('const g = guardApiProxyRequest;'), NO_WEB],
    [
      inGuard(
        'import { guardApiProxyRequest }',
        'import { guardApiProxyRequest, guardApiProxyRequest as other }'
      ),
      /api\.server\.ts loads the API guard[\s\S]*does not delegate/u,
    ],
    [
      inGuard(
        'import { guardApiProxyRequest }',
        'import { guardApiProxyRequest as guard }'
      ),
      /api\.server\.ts loads the API guard/u,
    ],
    [
      before("export * from '@tuturuuu/utils/api-proxy-guard';"),
      /api\.server\.ts loads the API guard \(ExportAllDeclaration\)/u,
    ],
    [
      {
        'apps/shortener/src/other.ts':
          "import { guardApiProxyRequest as g } from './native/api.server';\ng(r, {});",
      },
      verification('other\\.ts', 'guardApiProxyRequest'),
    ],
    [
      {
        'apps/shortener/cloudflare/worker.ts':
          "import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';",
      },
      /worker\.ts loads the API guard \(ImportDeclaration\)/u,
    ],
  ],
  'token verification in the app, the guard file or a shared module': [
    [
      before('await enforceRequiredMfaRequest(request);'),
      verification('api\\.server\\.ts', 'enforceRequiredMfaRequest'),
    ],
    [
      inGuard(
        "const route = '/api/*';",
        '/* strip // prefix */ verifyProxyAssurance(request);'
      ),
      verification('api\\.server\\.ts', 'verifyProxyAssurance'),
    ],
    [
      {
        'apps/shortener/cloudflare/worker.ts':
          "import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';",
      },
      /worker\.ts imports the coordination chain \(@tuturuuu\/start-bridge\/function-proxy\)/u,
    ],
    [
      {
        'apps/shortener/src/page.ts':
          "import { verifyWorkspaceAccess } from '@tuturuuu/satellite/workspace-access';",
      },
      /page\.ts imports the coordination chain \(@tuturuuu\/satellite\/workspace-access\)/u,
    ],
    [
      {
        'apps/shortener/src/mfa.ts':
          "const m = require('@tuturuuu/utils/required-mfa-request');",
      },
      /mfa\.ts imports the coordination chain/u,
    ],
    [
      {
        'apps/shortener/src/mfa.ts':
          "import assurance = require('@tuturuuu/utils/api-proxy-assurance');",
      },
      /mfa\.ts imports the coordination chain/u,
    ],
    [
      {
        'apps/shortener/src/session.ts':
          "import { readSession } from '@tuturuuu/helpers/session';\nexport default readSession;",
      },
      verification('packages/helpers/src/read\\.ts', 'verifyAppSessionRequest'),
    ],
    [
      {
        'apps/shortener/src/session.ts':
          "import { x } from '../../../packages/helpers/src/read';",
      },
      verification('packages/helpers/src/read\\.ts', 'verifyAppSessionRequest'),
    ],
    [
      {
        'apps/shortener/src/edge.ts':
          "import { edge } from '@tuturuuu/helpers/edge';",
      },
      verification(
        'packages/helpers/src/edge-worker\\.ts',
        'verifySignedAccessToken'
      ),
    ],
    [
      {
        'apps/shortener/src/s.ts':
          "import secret from '@tuturuuu/helpers/uses-secret';",
      },
      /packages\/helpers\/src\/secret\.ts names a coordination secret/u,
    ],
    [
      { 'apps/shortener/src/s.ts': "import { secret } from '#unknown';" },
      /s\.ts loads unresolved #unknown/u,
    ],
    [
      {
        'apps/shortener/src/a.ts':
          "import { load } from '@tuturuuu/helpers/adapters';",
      },
      /packages\/helpers\/src\/adapters\.ts loads a module named at run time/u,
    ],
    [
      {
        'apps/shortener/src/a.ts':
          'await import(`../../../packages/auth/src/${name}`);',
      },
      /a\.ts loads a module named at run time/u,
    ],
    [
      {
        'apps/shortener/src/a.ts':
          'await import(`../../shortener${suffix}/auth`);',
      },
      /a\.ts loads a module named at run time/u,
    ],
    [
      {
        'apps/shortener/src/a.ts':
          'await import(`./${dir}/../../../packages/auth/src/x`);',
      },
      /a\.ts loads a module named at run time/u,
    ],
    [
      {
        'apps/shortener/src/missing.ts':
          "import { x } from '@tuturuuu/missing';",
      },
      /missing\.ts loads unresolved @tuturuuu\/missing/u,
    ],
    [
      { 'apps/shortener/src/load.ts': 'await import(moduleName);' },
      /load\.ts loads a module named at run time/u,
    ],
    [
      { 'apps/shortener/src/broken.ts': 'export const = ;' },
      /broken\.ts cannot be parsed/u,
    ],
  ],
  'a module the scan cannot follow': [
    [swap(`${OPTION}\n    [extra]: 'local',`), NO_WEB],
    [
      { 'apps/shortener/src/sdk.ts': "import { client } from 'tuturuuu';" },
      verification('packages/sdk/src/index\\.ts', 'createAppSessionToken'),
    ],
    [
      {
        'apps/shortener/src/h.ts': "import { headers } from 'next/headers';",
      },
      verification(
        'packages/start-bridge/src/next/headers\\.ts',
        'verifySignedAccessToken'
      ),
    ],
    [
      {
        'apps/shortener/src/run.ts': "import { help } from './__tests__/help';",
        'apps/shortener/src/__tests__/help.ts':
          'export const help = (r: Request) => verifyAppSessionRequest(r);',
      },
      /run\.ts loads the test file apps\/shortener\/src\/__tests__\/help\.ts/u,
    ],
    [
      {
        'apps/shortener/src/run.ts':
          "import { help } from '@/native/__tests__/help';",
        'apps/shortener/src/native/__tests__/help.ts': 'export const help = 1;',
      },
      /run\.ts loads the test file apps\/shortener\/src\/native\/__tests__\/help\.ts/u,
    ],
    [
      {
        'apps/shortener/src/run.ts': 'await import(`./native/${name}`);',
        'apps/shortener/src/native/x.test.ts': 'export {};',
      },
      /run\.ts loads a module named at run time over tests/u,
    ],
    [
      {
        'apps/shortener/src/run.ts':
          "const mods = import.meta.glob('./native/*.ts', { eager: true });",
      },
      /run\.ts loads modules by glob/u,
    ],
    [
      { 'apps/shortener/src/run.ts': "import x from 'undeclared-kit';" },
      /run\.ts loads unresolved undeclared-kit/u,
    ],
    [
      { 'apps/shortener/src/run.ts': "import x from '@/nowhere';" },
      /run\.ts loads unresolved @\/nowhere/u,
    ],
  ],
  'a build config changes or goes unpinned': [
    [
      inVite("app: 'shortener',", "app: 'shortener', aliases: {},"),
      /pinned apps\/shortener\/vite\.config\.mts changed/u,
    ],
    [
      inVitest('include:', 'exclude: [], include:'),
      /pinned apps\/shortener\/vitest\.config\.ts changed/u,
    ],
    [
      { 'apps/shortener/void.config.ts': 'export default {};' },
      /void\.config\.ts is a build config that is not pinned/u,
    ],
    [
      { 'apps/shortener/tsconfig.json': '{}' },
      /tsconfig\.json is a build config that is not pinned/u,
    ],
    [
      {
        'apps/shortener/helper.ts': 'export {};',
        [VITE]: `import './helper';\n${vite}`,
      },
      /vite\.config\.mts loads unpinned apps\/shortener\/helper/u,
      {
        pinned: {
          [VITE]: sha256(`import './helper';\n${vite}`),
          [entry.vitestConfig]: sha256(vitest),
        },
      },
    ],
    [
      {},
      /pinned apps\/shortener\/extra\.ts is missing/u,
      { pinned: { 'apps/shortener/extra.ts': 'f'.repeat(64) } },
    ],
  ],
  'the Worker-entry pin goes away or stops running': [
    [inPin("await import('../../cloudflare/worker')", '{}'), /does not pin/u],
    [
      inPin(
        "const { shortenerWorkerRequest } = await import('../../cloudflare/worker');",
        "if (false) await import('../../cloudflare/worker');"
      ),
      /does not pin/u,
    ],
    [
      inPin(
        "it('pins the options', async () => {",
        "it('pins the options', async () => {\n  if (skip) return;"
      ),
      /does not pin/u,
    ],
    [
      inPin('    expect(options)', '    if (false) expect(options)'),
      /does not pin/u,
    ],
    [
      inPin("it('pins the options', async", 'const unused = (async'),
      /does not pin/u,
    ],
    [inPin("it('pins", "describe.each([1])('pins"), /does not pin/u],
    [inPin(` ${OPTION}`, ''), /does not pin/u],
    [inPin("it('pins", "it.skip('pins"), /does not pin/u],
    [inPin("it('pins", "it.runIf(Boolean(env.X))('pins"), /does not pin/u],
    [inPin("it('pins", "xit('pins"), /does not pin/u],
    [inPin('expect(options)', 'expect(request)'), /does not pin/u],
    [inPin('.mock.calls', '.mock.results'), /does not pin/u],
    [
      inPin('  expect(guardApiProxyRequest).toHaveBeenCalledTimes(1);\n', ''),
      /does not pin/u,
    ],
    [
      inPin('toHaveBeenCalledTimes(1)', 'toHaveBeenCalledTimes(0)'),
      /does not pin/u,
    ],
    [
      inVitest("'src/native/**/*.test.{ts,tsx}'", "'src/link/*.ts'"),
      /does not run/u,
    ],
    [
      inVitest('include:', "exclude: ['src/native/worker-*'], include:"),
      /does not run/u,
    ],
    [inVitest('include: [', 'include: [...globs, '), /does not run/u],
    [
      inVitest(
        "'src/link/**/*.test.ts'",
        "'!src/native/worker-api-guard.test.ts'"
      ),
      /does not run/u,
    ],
    [
      inVitest(
        'include:',
        "exclude: ['src/native/[w]orker-api-guard.test.ts'], include:"
      ),
      /does not run/u,
    ],
    [inVitest('test: {', "test: { dir: 'other',"), /does not run/u],
  ],
};

for (const [name, list] of Object.entries(cases))
  test(`reported: ${name}`, () => {
    for (const [extra, expected, pins] of list)
      assert.match(report(extra, [], pins), expected, JSON.stringify(extra));
  });

test('reported: a recorded file is missing', () => {
  for (const missing of [
    entry.workflow,
    entry.guard,
    entry.guardTest,
    entry.workerEntry,
    entry.vitestConfig,
  ])
    assert.match(report({}, [missing]), /has no tracked/u, missing);
});
