// Native CI for a converted app: a thin caller of the reusable
// `.github/workflows/native-start-app.yaml` (as Shortener's), the per-app
// artifact helper over `scripts/ci/apps-native-artifact.py`, and a generic
// emitted-Worker smoke test. Pure functions of the resolved options.

import fs from 'node:fs';
import path from 'node:path';
import { GENERATED_MARKER, RUNTIME } from './contract.mjs';
import { RUNTIME_GATE } from './runtime-outcome.mjs';
import { defaultMounts, pascal } from './templates.mjs';
import { appDirectory } from './app-directory.mjs';

export const NATIVE_TEMPLATE = '.github/workflows/native-start-app.yaml';
/**
 * Runs only through `test:runtime` (`node --test <file>`) after the native
 * build: not a `*.test.*` name, so source Vitest and check:changed never run
 * it against a missing artifact.
 */
export const RUNTIME_TEST = RUNTIME_GATE;
/** `test:runtime`: the generated runtime test and any app-owned ones. */
export const RUNTIME_COMMAND = 'node --test cloudflare/*.runtime.mjs';

/** Repository CI files every native app workflow depends on (as Shortener). */
const SHARED_CI_PATHS = [
  'scripts/ci/apps-native-artifact.py',
  'scripts/ci/apps-native-runtime-pointer.mjs',
  'scripts/ci/native-emitted-config-receipt.mjs',
  'scripts/ci/native-config-default-probe.mjs',
  'scripts/ci/native-receipt-layout.mjs',
  'scripts/ci/production-publication-policy.ts',
  'scripts/start-bridge-codemod/runtime-outcome.mjs',
  'scripts/start-bridge-codemod/worker-config.mjs',
  'bun.lock',
  NATIVE_TEMPLATE,
  '.github/workflows/ci-check.yml',
  '.github/actions/setup-bun-with-retry/action.yml',
  '.github/actions/run-with-turbo-remote-cache/action.yml',
  'scripts/ci/generate-build-metadata.ts',
  'scripts/ci/check-workflow-config.ts',
  'scripts/ci/workflow-config-core.ts',
  'scripts/ci/workspace-dependency-closure.ts',
  'scripts/ci/resolve-changed-files-core.ts',
  'scripts/ci/resolve-changed-files.ts',
  'package.json',
  'turbo.json',
  'tuturuuu.ts',
  'tuturuuu.ci.ts',
];

// YAML single-quoted scalars and JS string literals.
const quote = (value) => `'${String(value).replace(/'/gu, "''")}'`;
const js = (value) => JSON.stringify(String(value));
const helperPath = (app) => `scripts/ci/${app}-native-artifact.py`;
export const callerPath = (app) => `.github/workflows/${app}-cloudflare.yaml`;
/**
 * The Supabase address a fork builds with: forks get no repository variables.
 * Pay accepts only its own staging address, which its native profile publishes.
 */
const FORK_SUPABASE_URLS = {
  pay: 'https://fxefojytwimjiqxseqag.supabase.co',
};

/** Workspace package directories the app depends on, transitively. */
export function workspaceClosure(repoRoot, manifest) {
  const byName = new Map();
  for (const dir of ['packages', 'apps']) {
    const root = path.join(repoRoot, dir);
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      const file = path.join(root, entry, 'package.json');
      if (!fs.existsSync(file)) continue;
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pkg.name) byName.set(pkg.name, { dir: `${dir}/${entry}`, pkg });
    }
  }
  const workspaceDeps = (pkg) =>
    Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
      .filter(([, version]) => String(version).startsWith('workspace:'))
      .map(([name]) => name);
  const seen = new Set();
  const queue = workspaceDeps(manifest);
  while (queue.length > 0) {
    const name = queue.shift();
    const found = byName.get(name);
    if (!found || seen.has(found.dir)) continue;
    seen.add(found.dir);
    queue.push(...workspaceDeps(found.pkg));
  }
  return [...seen].sort();
}

export function callerWorkflow({
  app,
  rootHost,
  packageName,
  closure,
  formatPaths,
  hasTestScript,
}) {
  const App = pascal(app);
  const directory = appDirectory(app);
  const forkSupabaseUrl =
    FORK_SUPABASE_URLS[app] ?? `https://${app}-ci.supabase.invalid`;
  const paths = [
    `apps/${directory}/**`,
    ...closure.map((dir) => `${dir}/**`),
    helperPath(app),
    callerPath(app),
    ...SHARED_CI_PATHS,
  ];
  const prPaths = paths.filter(
    (entry) =>
      !SHARED_CI_PATHS.includes(entry) ||
      (!entry.startsWith('scripts/') &&
        entry !== 'package.json' &&
        entry !== 'bun.lock')
  );
  // The build does not read the workflow switches and publication records, so
  // they start no build on main. A pull request that changes them still builds.
  const pushPaths = paths.filter((entry) => entry !== 'tuturuuu.ci.ts');
  const pathList = (paths) =>
    paths.map((entry) => `        ${quote(entry)},`).join('\n');
  const sameRepo =
    "(github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)";
  const unit = hasTestScript
    ? ''
    : `\n      # No app test script: run the app's Vitest suite if it has one.\n      unit-command: bun x --no-install vitest run --passWithNoTests`;
  return `# ${GENERATED_MARKER} for ${app}; re-run it instead of editing.
name: ${App} Cloudflare Source
on:
  workflow_call:
  workflow_dispatch:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled]
    paths:
      [
${pathList(prPaths)}
      ]
  push:
    branches: [main]
    paths:
      [
${pathList(pushPaths)}
      ]
permissions:
  contents: read
concurrency:
  group: \${{ (github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt == 1 && endsWith(github.workflow_ref, '/${app}-cloudflare.yaml@refs/heads/main')) && 'main-ci-${app}-cloudflare' || format('${app}-cloudflare-{0}-{1}-{2}', github.event_name, github.event.pull_request.number || github.ref, (github.run_attempt > 1 || (github.event_name != 'pull_request' && github.event_name != 'pull_request_target' && (github.event_name != 'push' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production' || startsWith(github.ref, 'refs/heads/release-please--branches--')))) && format('{0}-{1}-{2}', github.sha, github.run_id, github.run_attempt) || 'latest') }}\${{ github.event_name == 'pull_request' && !contains(github.event.pull_request.labels.*.name, 'ready-for-ci') && '-unadmitted' || '' }}
  cancel-in-progress: \${{ !(github.run_attempt > 1) && (github.event_name == 'pull_request' || github.event_name == 'pull_request_target' || (github.event_name == 'push' && github.ref != 'refs/heads/main' && github.ref != 'refs/heads/production' && !startsWith(github.ref, 'refs/heads/release-please--branches--'))) }}
jobs:
  affected-gate:
    if: \${{ (github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')) && (github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'ready-for-ci')) }}
    runs-on: ubuntu-latest
    permissions:
      actions: read
      contents: read
    timeout-minutes: 5
    outputs:
      run: \${{ (!(github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main'))) && 'true' || (steps.app.outcome == 'success' && steps.app.outputs.run == 'false' && 'false') || 'true' }}
      reason: \${{ steps.app.outputs.reason }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        if: github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')
        continue-on-error: true
        id: initial_checkout
        timeout-minutes: 1
        with: &gate_inputs
          ref: \${{ github.sha }}
          fetch-depth: 0
          filter: blob:none
          persist-credentials: false
          sparse-checkout: |
            /.github/actions/affected-gate/
            /scripts/ci/affected-apps.mjs
            /scripts/ci/affected-apps.extra-edges.json
            /scripts/ci/affected-gate.mjs
            /scripts/ci/ci-plan.mjs
            /scripts/ci/ci-plan-catalog.json
            /scripts/ci/main-supersession.mjs
            /scripts/ci/main-supersession.json
            /apps/*/package.json
            /packages/*/package.json
          sparse-checkout-cone-mode: false
      - id: reset_checkout
        if: "!cancelled() && steps.initial_checkout.outcome == 'failure'"
        continue-on-error: true
        timeout-minutes: 1
        shell: bash
        run: |
          set -euo pipefail
          [[ "$RUNNER_ENVIRONMENT" == github-hosted && "$PWD" == "$GITHUB_WORKSPACE" && "$PWD" != / ]]
          backup=$(mktemp -d "$RUNNER_TEMP/gate-checkout.XXXXXXXX")
          shopt -s dotglob nullglob
          for entry in ./*; do mv -- "$entry" "$backup/"; done
      - id: retry_checkout
        if: "!cancelled() && steps.reset_checkout.outcome == 'success'"
        continue-on-error: true
        timeout-minutes: 1
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with: *gate_inputs
      - id: app
        if: >-
          !cancelled() &&
          ((steps.initial_checkout.outcome == 'success' && steps.initial_checkout.outputs.commit == github.sha) ||
           (steps.retry_checkout.outcome == 'success' && steps.retry_checkout.outputs.commit == github.sha))
        timeout-minutes: 1
        continue-on-error: true
        uses: ./.github/actions/affected-gate
        with:
          app: ${directory}
  check-ci:
    needs: affected-gate
    if: \${{ (!cancelled() && ((github.event_name != 'pull_request' && needs.affected-gate.result == 'skipped') || needs.affected-gate.outputs.run == 'true')) && (github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'ready-for-ci')) }}
    uses: ./.github/workflows/ci-check.yml
    permissions:
      contents: read
      deployments: read
    with:
      workflow_name: ${app}-cloudflare.yaml
  # Qualification only: no staging or production publisher.
  native:
    needs: [check-ci, affected-gate]
    if: \${{ (!cancelled() && needs.check-ci.result == 'success' && ((github.event_name != 'pull_request' && needs.affected-gate.result == 'skipped') || needs.affected-gate.outputs.run == 'true') && (needs.check-ci.outputs.should_run == 'true')) && (github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'ready-for-ci')) }}
    uses: ./${NATIVE_TEMPLATE}
    permissions:
      contents: read
    with:
      app: ${app}${directory === app ? '' : `\n      app-dir: apps/${directory}`}
      package: ${quote(packageName)}
      artifact-script: ${helperPath(app)}
      env-interface: ${App}GeneratedEnv
      worker-environment-type: ${App}Environment${unit}
      # Public staging values from repository variables for same-repository
      # events; fork pull requests (and unset variables) build with fixtures.
      public-env: |
        NEXT_PUBLIC_SUPABASE_URL=\${{ ${sameRepo} && vars.STAGING_SUPABASE_URL || '${forkSupabaseUrl}' }}
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\${{ ${sameRepo} && vars.STAGING_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_${app.replace(/-/gu, '_')}_ci_placeholder' }}
        NEXT_PUBLIC_APP_URL=https://${rootHost}
        NEXT_PUBLIC_WEB_APP_URL=https://tuturuuu.com
        TUTURUUU_NOINDEX=1
      format-paths: >-
        ${formatPaths.map((entry) => `apps/${directory}/${entry}`).join(' ')}
`;
}

export function artifactHelper({
  app,
  workerName,
  publicFiles,
  worker = { workersDev: true, compatibilityFlags: RUNTIME.compatibilityFlags },
}) {
  const envName = `${app.toUpperCase().replace(/-/gu, '_')}_SOURCE_SHA`;
  const files = publicFiles.map((file) => `    ${JSON.stringify(file)},`);
  return `# ${GENERATED_MARKER} for ${app}; re-run it instead of editing.
"""Validate and preserve the ${app} staging artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with this app's Worker
identity, public files and source-SHA channel.
"""
import importlib.util
import os
from pathlib import Path

WORKER = ${JSON.stringify(workerName)}
PUBLIC_FILES = (
${files.join('\n')}
)


def load():
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location(${JSON.stringify(`${app.replace(/-/gu, '_')}_native_artifact_base`)}, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": WORKER,
        "compatibility_date": ${JSON.stringify(RUNTIME.compatibilityDate)},
        "compatibility_flags": ${JSON.stringify(worker.compatibilityFlags)},
        "workers_dev": ${worker.workersDev ? 'True' : 'False'},
    }
    module.NORMALIZED_DEFAULTS = {**module.NORMALIZED_DEFAULTS, "topLevelName": WORKER}
    module.RECEIPT = ${JSON.stringify(`${app}-native-artifact.json`)}
    module.PUBLIC_FILES = PUBLIC_FILES
    return module


def main():
    # The shared CLI reads its exact source from APPS_SOURCE_SHA.
    if ${JSON.stringify(envName)} in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ[${JSON.stringify(envName)}]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
`;
}

/**
 * The generic emitted-Worker acceptance the template runs after sealing:
 * Worker identity, public-file parity, the app's declared page outcomes
 * (\`runtime\` in start-bridge.routes.json: an exact status or an expected
 * redirect, so a login redirect never passes as a public page), the apex
 * mount serving every declared page alike (redirects keep the mount and the
 * origin), and an unknown path without a server error,
 * with all egress denied.
 * App-specific acceptance belongs in further \`cloudflare/*.runtime.mjs\` files,
 * which \`test:runtime\` runs with it.
 */
export function runtimeTest({
  app,
  rootHost = `${app}.tuturuuu.com`,
  workerName,
  publicFiles,
  hasBuildInfo,
  expectations = { '/': 200 },
  probes = [
    { kind: 'page', path: '/' },
    { kind: 'notFound', path: '/__native-smoke-missing__' },
  ],
  worker = { workersDev: true, compatibilityFlags: RUNTIME.compatibilityFlags },
}) {
  const protectedBuildInfo = probes.find(
    (probe) =>
      probe.kind === 'api' &&
      probe.path === '/api/build-info' &&
      probe.anonymousStatus === 401
  );
  const buildInfo = hasBuildInfo
    ? protectedBuildInfo
      ? `
  await t.test('protected build identity denies anonymous access', async () => {
    const response = await get('/api/build-info');
    assert.equal(response.status, 401);
    const denial = JSON.parse(response.body);
    assert.equal(Object.hasOwn(denial, 'appName'), false);
    assert.equal(Object.hasOwn(denial, 'commitHash'), false);
    assert.match(${js(protectedBuildInfo.fixture)}, FIXTURE);
    assert.notEqual(${js(protectedBuildInfo.fixture)}, RUNTIME_GATE);
    assert.ok(existsSync(join(app, ${js(protectedBuildInfo.fixture)})));
  });
`
      : `
  await t.test('build identity is the exact compiled source', async () => {
    // A public deploy-verification endpoint, read anonymously as production
    // smoke does (packages/utils/src/build-info-route.ts).
    const response = await get('/api/build-info');
    assert.notEqual(
      response.status,
      401,
      'app proxy must admit GET /api/build-info (public deploy verification)'
    );
    assert.equal(response.status, 200, \`/api/build-info: \${response.status}\`);
    const info = JSON.parse(response.body);
    assert.equal(info.appName, ${js(app)});
    assert.equal(info.commitHash, source);
  });
`
    : '';
  return `// ${GENERATED_MARKER} for ${app}; re-run it instead of editing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  FIXTURE,
  mountedPath,
  RUNTIME_GATE,
  runtimeExpectationProblems,
  runtimeOutcomeFailure,
} from '../../../scripts/start-bridge-codemod/runtime-outcome.mjs';
import { effectiveWorkerConfig } from '../../../scripts/start-bridge-codemod/worker-config.mjs';

const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const require = createRequire(join(app, 'package.json'));
const WORKER = ${js(workerName)};
const PUBLIC_FILES = [${publicFiles.map(js).join(', ')}];
// From start-bridge.routes.json \`runtime\`: a status, or a redirect prefix.
const EXPECTED = ${JSON.stringify(expectations)};
// Response-policy probes (start-bridge.routes.json \`runtimeProbes\`).
const POLICY_PROBES = ${JSON.stringify(probes)};
// The Worker's mounts: the generated defaults plus the app-owned
// start-bridge.config.ts overrides, exactly as cloudflare/worker.ts spreads
// them (loaded with Node's type stripping).
const DEFAULT_MOUNTS = ${JSON.stringify(defaultMounts({ app, rootHost }))};
const { default: appConfig } = await import(
  pathToFileURL(join(app, 'start-bridge.config.ts')).href
);
const MOUNTS = { ...DEFAULT_MOUNTS, ...appConfig.mounts };
// The Worker settings the codemod emitted from start-bridge.config.ts \`worker\`.
const WORKER_CONFIG = ${JSON.stringify(worker)};
const APEX = 'tuturuuu.com';
const MOUNTED = (MOUNTS.mountHosts ?? []).some((host) => host.toLowerCase() === APEX);
const BASE = (MOUNTS.basePath ?? ${js(`/${app}`)}).replace(/\\/+$/u, '');

async function sha256(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

// Run a disposable copy so runtime state can never touch the sealed output.
async function stageArtifact() {
  const { configPath, config } = readNativeRuntimeConfig(app);
  const scratch = await realpath(await mkdtemp(join(tmpdir(), '${app}-native-')));
  await cp(join(app, 'dist'), join(scratch, 'dist'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const envFile = join(scratch, 'synthetic.env');
  await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry, { mode: 0o700 });
  return {
    scratch,
    config,
    envFile,
    registry,
    configPath: join(scratch, relative(app, configPath)),
  };
}

test('emitted ${app} Worker serves its root, mount and unknown paths', {
  timeout: 120000,
}, async (t) => {
  assert.equal(
    process.env.CI,
    'true',
    'Run only after the owning CI native build, never as a source-only unit test'
  );
  const source = process.env.CI_SOURCE_SHA;
  assert.match(source ?? '', /^[a-f0-9]{40}$/);
  const staged = await stageArtifact();
  t.after(() => rm(staged.scratch, { recursive: true, force: true }));
  const { config } = staged;
  assert.equal(config.name, WORKER);
  assert.equal(config.no_bundle, true);
  assert.equal(config.assets.run_worker_first, true);
  assert.deepEqual(
    effectiveWorkerConfig(appConfig, DEFAULT_MOUNTS),
    WORKER_CONFIG,
    'start-bridge.config.ts changed since the codemod ran: re-run it'
  );
  assert.deepEqual(config.compatibility_flags, WORKER_CONFIG.compatibilityFlags);
  assert.equal(config.workers_dev, WORKER_CONFIG.workersDev);
  assert.equal(config.vars?.TUTURUUU_NOINDEX, '1');
  for (const name of PUBLIC_FILES)
    assert.equal(
      await sha256(join(app, 'dist/client', name)),
      await sha256(join(app, 'public', name)),
      \`Public file drift: \${name}\`
    );

  // Every outbound request is denied and recorded; nothing leaves the host.
  const egress = [];
  const sdk = require('wrangler');
  const worker = await sdk.unstable_startWorker({
    config: staged.configPath,
    envFiles: [staged.envFile],
    sendMetrics: false,
    bindings: {
      INTERNAL_WEB_API_ORIGIN: { type: 'plain_text', value: 'https://central.invalid' },
      TUTURUUU_WEB_API_HOSTS: { type: 'plain_text', value: 'central.invalid' },
    },
    build: { bundle: false, processEntrypoint: false },
    dev: {
      remote: false,
      watch: false,
      persist: false,
      inspector: false,
      liveReload: false,
      generateTypes: false,
      enableContainers: false,
      registry: staged.registry,
      server: { hostname: '127.0.0.1', port: 0 },
      inferOriginFromRoutes: false,
      routeRequestsByRoutes: false,
      auth: () => {
        throw new Error('Provider auth forbidden in the ${app} smoke test');
      },
      outboundService: (request) => {
        egress.push(new URL(request.url).origin);
        return new Response('{"error":"denied by the smoke test"}', {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      },
    },
  });
  t.after(() => worker.dispose());
  await worker.ready;
  const origin = (await worker.url).origin;
  // Every probe sends a raw Host header (node:http; fetch() drops it), so no
  // dev origin or canonical-host default can turn an apex or unknown-host
  // probe into a canonical-root request.
  const call = (path, host) =>
    new Promise((resolve, reject) => {
      const target = new URL(origin);
      httpRequest(
        { host: target.hostname, port: target.port, path, headers: { host } },
        (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => {
            assert.equal(
              response.headers['strict-transport-security'],
              'max-age=63072000',
              'Every emitted Worker response must enforce HSTS'
            );
            assert.equal(
              response.rawHeaders.filter((name, index) =>
                index % 2 === 0 && name.toLowerCase() === 'strict-transport-security'
              ).length,
              1,
              'Every emitted Worker response must have exactly one HSTS header'
            );
            resolve({
              status: response.statusCode ?? 0,
              location: response.headers.location ?? null,
              headers: response.headers,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        }
      )
        .on('error', reject)
        .end();
    });
  const ROOT_HOST = MOUNTS.rootHosts[0];
  const get = (path) => call(path, ROOT_HOST);
${buildInfo}
  await t.test('public pages answer as start-bridge.routes.json expects', async () => {
    assert.deepEqual(runtimeExpectationProblems(EXPECTED), []);
    for (const [path, expected] of Object.entries(EXPECTED)) {
      const response = await get(path);
      const failure = runtimeOutcomeFailure({
        path,
        expected,
        ...response,
        origin: \`http://\${ROOT_HOST}\`,
      });
      assert.equal(failure, null, failure ?? '');
    }
  });

  await t.test('every configured root host serves the root page', async () => {
    for (const host of MOUNTS.rootHosts) {
      const failure = runtimeOutcomeFailure({
        path: '/',
        expected: EXPECTED['/'],
        ...(await call('/', host)),
        origin: \`http://\${host}\`,
      });
      assert.equal(failure, null, \`\${host}: \${failure}\`);
    }
  });

  if (MOUNTED) {
    await t.test('the apex mount serves every declared page alike', async () => {
      for (const [path, expected] of Object.entries(EXPECTED)) {
        const response = await call(mountedPath(BASE, path), APEX);
        const absolute =
          typeof expected === 'object' && expected.redirect.startsWith('https://');
        // The Worker builds an absolute sign-in URL on the https shared origin.
        // The local runtime proxy rewrites a Location on the forwarded host to the
        // fixture's http scheme (inferred from the http host beside an https
        // returnUrl), so the scheme is compared on http while the host, path and
        // returnUrl below pin the real https target.
        const failure = runtimeOutcomeFailure({
          path,
          expected: absolute
            ? { redirect: expected.redirect.replace(/^https:/u, 'http:') }
            : expected,
          ...response,
          origin: \`http://\${APEX}\`,
          base: BASE,
        });
        assert.equal(failure, null, failure ?? '');
        if (absolute) {
          const target = new URL(response.location, \`http://\${APEX}\`);
          const want = new URL(expected.redirect);
          assert.equal(target.host, want.host, response.location);
          assert.equal(target.pathname, want.pathname, response.location);
          const returnUrl = target.searchParams.get('returnUrl') ?? '';
          assert.ok(
            returnUrl.startsWith(\`https://\${APEX}\${BASE}/\`),
            \`\${path}: returnUrl \${returnUrl} is not under https://\${APEX}\${BASE}/\`
          );
        }
      }
    });
  } else {
    await t.test('a root-only app rejects the apex before any app code runs', async () => {
      assert.equal(
        MOUNTS.unknownHost,
        'reject',
        'a root-only app (no tuturuuu.com mount) must set mounts.unknownHost to "reject"'
      );
      const probes = [
        ...new Set(Object.keys(EXPECTED).map((path) => mountedPath(BASE, path))),
        '/',
      ].map((path) => [APEX, path]);
      probes.push(['unknown-host.invalid', '/']);
      for (const [host, path] of probes) {
        const before = egress.length;
        const response = await call(path, host);
        // The bridge's own rejection, not an app page or an app 404.
        assert.equal(response.status, 404, \`\${host}\${path}: \${response.status}\`);
        assert.equal(response.body, 'Not Found', \`\${host}\${path}: app content\`);
        assert.equal(egress.length, before, \`\${host}\${path}: egress\`);
      }
    });
  }

  await t.test('an unknown path is not a server error', async () => {
    const response = await get('/__native-smoke-missing__');
    assert.ok(response.status < 500, String(response.status));
  });

  await t.test('the response policy covers a rendered page, an API response and a 404', async () => {
    // Real responses only: a redirect or an error never stands in for a page.
    let executed = 0;
    for (const probe of POLICY_PROBES) {
      if (probe.skip) {
        // A skipped page or 404 probe is covered by the named app fixture,
        // which test:runtime runs alongside this file.
        if (probe.fixture) {
          // A distinct, app-owned file that test:runtime's glob selects.
          assert.match(probe.fixture, FIXTURE, \`\${probe.kind}: \${probe.fixture} is not run by test:runtime\`);
          assert.notEqual(probe.fixture, RUNTIME_GATE, \`\${probe.kind}: the gate cannot replace its own probe\`);
          assert.ok(existsSync(join(app, probe.fixture)), \`\${probe.kind}: \${probe.fixture} is missing\`);
        }
        t.diagnostic(\`policy probe \${probe.kind} skipped (\${probe.fixture ?? 'no fixture'}): \${probe.skip}\`);
        continue;
      }
      executed += 1;
      const { status, headers, body } = await get(probe.path);
      const type = headers['content-type'] ?? '';
      const where = \`\${probe.kind} \${probe.path} (\${status} \${type})\`;
      if (probe.kind === 'api') {
        assert.equal(status, probe.anonymousStatus ?? 200, where);
        if (probe.anonymousStatus === 401) {
          assert.match(probe.fixture, FIXTURE, where);
          assert.notEqual(probe.fixture, RUNTIME_GATE, where);
          assert.ok(existsSync(join(app, probe.fixture)), where);
        }
        assert.match(type, /application\\/json/u, where);
        assert.doesNotThrow(() => JSON.parse(body), where);
      } else {
        assert.equal(status, probe.kind === 'page' ? 200 : 404, where);
        assert.match(type, /text\\/html/u, where);
        assert.match(body, /<html[\\s>]/iu, \`\${where}: an HTML document\`);
      }
      assert.match(headers['cache-control'] ?? '', /\\bno-store\\b/u, \`\${where}: Cache-Control no-store\`);
      assert.ok(headers['x-robots-tag'], \`\${where}: X-Robots-Tag\`);
      assert.equal(headers['x-frame-options'], 'DENY', \`\${where}: X-Frame-Options\`);
      assert.match(
        headers['content-security-policy'] ?? '',
        /frame-ancestors 'none'/u,
        \`\${where}: CSP frame-ancestors\`
      );
    }
    assert.ok(executed > 0, 'no response-policy probe ran');
  });

  t.diagnostic(\`denied egress origins: \${[...new Set(egress)].join(', ') || 'none'}\`);
});
`;
}
