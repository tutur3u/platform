#!/usr/bin/env node

/**
 * A satellite that sends `/api/*` to Web through a `fallback` rewrite loses
 * that rewrite whenever a dynamic route matches first: Next checks fallback
 * rewrites only after dynamic routes. Probe actual Web API paths with Next's
 * page and rewrite matchers. An unconditional early rewrite or a verified
 * API proxy can protect a matching route. Apps without a Next API fallback
 * are checked for native fetch dispatch before page rendering.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  nativeWorkerHandlesApi,
} = require('./check-satellite-api-catchall/native.js');
const {
  API_FALLBACK_SHAPE,
  beforeFilesProtectsV1,
  fallbackSources,
  hasApiFallback,
  nextRewrites,
  proxyRewritesApi,
  readWorkspacePaths,
  rewriteCoversProbe,
} = require('./check-satellite-api-catchall/next-config.js');
const {
  localApiRoutes,
  matchingWebApiPaths,
  rewriteMatches,
  webApiRoutes,
  workspaceCatchall,
} = require('./check-satellite-api-catchall/route-matches.js');
const {
  EXCEPTIONS,
  readExceptions,
  rejectStaleExceptions,
} = require('./check-satellite-api-catchall/exceptions.js');
const { readGitTree } = require('./check-changed/committed-tree.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const ROUTE_FILE =
  /^(apps\/[^/]+)\/(?:src\/)?app\/(.+)\/(?:page|route)\.[cm]?[jt]sx?$/;
const NEXT_CONFIG = /^(apps\/[^/]+)\/next\.config\.(?:ts|mjs|js)$/;
const PROXY_FILES = [
  'src/proxy.ts',
  'src/proxy.js',
  'src/middleware.ts',
  'src/middleware.js',
  'proxy.ts',
  'proxy.js',
  'middleware.ts',
  'middleware.js',
];

function trackedFiles(rootDir) {
  return execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'apps',
      EXCEPTIONS,
    ],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  )
    .split('\0')
    .filter(Boolean);
}

function checkFallback(file, readText, probes) {
  try {
    const source = readText(file);
    return source !== null && hasApiFallback(source, probes);
  } catch (error) {
    throw new Error(
      `Cannot classify the API fallback in ${file}. ${error.message}`
    );
  }
}

function findApiFallbackApps() {
  const readText = (file) => fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
  const files = [...new Set(trackedFiles(ROOT_DIR))];
  const probes = webApiRoutes(files).map(({ probe }) => probe);
  return files
    .flatMap((file) => {
      const match = NEXT_CONFIG.exec(file);
      return match &&
        match[1] !== 'apps/web' &&
        checkFallback(file, readText, probes)
        ? [match[1]]
        : [];
    })
    .sort();
}

function v1RewritePaths(handlers) {
  return handlers
    .map(({ pathname }) => pathname)
    .filter(
      (pathname) => pathname === '/api/v1' || pathname.startsWith('/api/v1/')
    )
    .map((pathname) => pathname.replace(/\/\[(\w+)\](?=\/|$)/g, '/:$1'));
}

function localV1Routes(app, files) {
  return v1RewritePaths(localApiRoutes(app, files));
}

function requireNativeApiBoundary(worker, readText) {
  const source = readText(worker);
  if (source === null) return false;
  try {
    return nativeWorkerHandlesApi(source);
  } catch (error) {
    throw new Error(
      'Cannot classify the native API dispatch in ' +
        worker +
        '. ' +
        error.message
    );
  }
}

function findRouteViolations({
  rootDir = ROOT_DIR,
  commit,
  snapshot = commit ? readGitTree(rootDir, commit) : null,
  files = snapshot?.files ?? trackedFiles(rootDir),
  now = Date.now(),
  readText = snapshot?.readText ??
    ((file) => {
      try {
        return fs.readFileSync(path.join(rootDir, file), 'utf8');
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        return null;
      }
    }),
} = {}) {
  const tracked = new Set(files);
  const routes = webApiRoutes(
    tracked,
    snapshot ? undefined : (file) => readText(file) != null
  );
  const canonical = routes.map(({ probe }) => probe);
  const exceptions = readExceptions(
    tracked.has(EXCEPTIONS) ? readText(EXCEPTIONS) : null,
    now
  );
  const appCache = new Map();
  const appState = (app) => {
    if (!appCache.has(app)) {
      const config = ['next.config.ts', 'next.config.mjs', 'next.config.js']
        .map((name) => `${app}/${name}`)
        .find((file) => tracked.has(file));
      const source = config && readText(config);
      let configRewrites;
      let fallbackSourcesForApp;
      try {
        configRewrites = config && source != null ? nextRewrites(source) : [];
        fallbackSourcesForApp = configRewrites.flatMap(fallbackSources);
      } catch (error) {
        throw new Error(
          'Cannot classify the API fallback in ' + config + '. ' + error.message
        );
      }
      const fallsBack = (probe) =>
        fallbackSourcesForApp.some(
          (rule) => rewriteMatches(rule, [probe]).length
        );
      const fallback = [API_FALLBACK_SHAPE, ...canonical].some(fallsBack);
      const worker = app + '/cloudflare/worker.ts';
      const native = !fallback && tracked.has(worker);
      const nativeSafe = native && requireNativeApiBoundary(worker, readText);
      const proxy = PROXY_FILES.map((name) => app + '/' + name).find((file) =>
        tracked.has(file)
      );
      const rewrites =
        fallback && proxy && proxyRewritesApi(readText(proxy) ?? '', app);
      const local = fallback
        ? localApiRoutes(app, tracked, (file) => readText(file) != null)
        : [];
      const localV1 = v1RewritePaths(local);
      const workspacePaths = fallback ? readWorkspacePaths(readText) : [];
      const uncoveredProbes = new Map();
      const uncovered = (probe) => {
        if (!uncoveredProbes.has(probe)) {
          uncoveredProbes.set(
            probe,
            fallsBack(probe) &&
              !local.some(({ matches }) => matches.test(probe)) &&
              !configRewrites.every((rewrite) =>
                rewriteCoversProbe(rewrite, probe, localV1, workspacePaths)
              )
          );
        }
        return uncoveredProbes.get(probe);
      };
      appCache.set(app, { fallback, uncovered, rewrites, native, nativeSafe });
    }
    return appCache.get(app);
  };
  const violations = [];
  for (const file of tracked) {
    const match = ROUTE_FILE.exec(file);
    if (!match || match[1] === 'apps/web') continue;
    const catchall = workspaceCatchall(match[2]);
    const probes = matchingWebApiPaths(match[2], routes);
    if ((!catchall && !probes.length) || readText(file) == null) continue;
    const { fallback, uncovered, rewrites, native, nativeSafe } = appState(
      match[1]
    );
    const matches = probes
      .filter(
        ({ probe }) =>
          (native && !nativeSafe) || (!rewrites && uncovered(probe))
      )
      .map(({ route }) => route);
    const remaining = [...new Set(matches)].filter(
      (route) => !exceptions.get(file)?.delete(route)
    );
    if (catchall && fallback && !rewrites)
      remaining.push('workspace catch-all');
    if (remaining.length) violations.push({ file, matches: remaining.sort() });
  }
  rejectStaleExceptions(exceptions);
  return violations.sort((left, right) => left.file.localeCompare(right.file));
}

function findSwallowingRoutes(options) {
  return findRouteViolations(options)
    .map(({ file }) => file)
    .sort();
}

if (require.main === module) {
  const { main } = require('./check-satellite-api-catchall/cli.js');
  process.exitCode = main(process.argv.slice(2), findRouteViolations);
}

module.exports = {
  beforeFilesProtectsV1,
  localV1Routes,
  nativeWorkerHandlesApi,
  findApiFallbackApps,
  findSwallowingRoutes,
  findRouteViolations,
  hasApiFallback,
  proxyRewritesApi,
};
