import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';

const PAUSED_APPS = new Set(['tanstack-web']);
const SKIP_DIRS = new Set([
  'node_modules',
  '.next',
  '.open-next',
  'dist',
  '.output',
  '.turbo',
  '.vite',
  'coverage',
  'playwright-report',
  'test-results',
]);
const SOURCE_FILE_RE = /\.[cm]?[jt]sx?$/;
const QUICK_NEXT_SPEC_RE = /['"]next(?:\/|['"])/;
const VI_MOCK_METHODS = new Set([
  'mock',
  'doMock',
  'importActual',
  'importMock',
  'unmock',
]);

// Shrink-only allowlist of web apps whose default `build` script still invokes
// `next build` instead of the Start/Void path. Delete one line per flipped app.
export const NEXT_DEFAULT_BUILD_ALLOWLIST = [
  'admin',
  'ai',
  'chat',
  'cms',
  'contacts',
  'drive',
  'external',
  'finance',
  'forms',
  'git',
  'hive',
  'learn',
  'lettin',
  'marketing',
  'mind',
  'nova',
  'rewise',
  'storefront',
  'tasks',
  'teach',
  'track',
  'web',
  'whiteboards',
  'workspace',
];

// Shrink-only allowlist of web apps that still contain direct `next` or
// `next/*` imports outside `@tuturuuu/start-bridge`. Delete one line once an
// app completes the Option A import rewrite and removes Next-only tests.
export const DIRECT_NEXT_IMPORT_ALLOWLIST = [
  'admin',
  'ai',
  'apps',
  'calendar',
  'chat',
  'cms',
  'contacts',
  'docs-app',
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
  'sheets',
  'slides',
  'storefront',
  'tasks',
  'teach',
  'tools',
  'track',
  'web',
  'whiteboards',
  'wiki',
  'workspace',
];

function isNextSpecifier(specifier) {
  return specifier === 'next' || specifier.startsWith('next/');
}

function isWebAppDir(appDir) {
  const pkgPath = path.join(appDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  const hasWebConfig =
    fs.existsSync(path.join(appDir, 'start-bridge.config.ts')) ||
    fs.existsSync(path.join(appDir, 'next.config.ts')) ||
    fs.existsSync(path.join(appDir, 'next.config.mjs')) ||
    fs.existsSync(path.join(appDir, 'vite.config.mts')) ||
    fs.existsSync(path.join(appDir, 'vite.config.ts')) ||
    fs.existsSync(path.join(appDir, 'void.config.ts'));
  if (!hasWebConfig) return false;
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  return Boolean(pkg.scripts?.build || pkg.scripts?.['build:cloudflare']);
}

export function discoverWebApps(repoRoot) {
  const appsDir = path.join(repoRoot, 'apps');
  if (!fs.existsSync(appsDir)) return [];
  return fs
    .readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !PAUSED_APPS.has(entry.name))
    .map((entry) => entry.name)
    .filter((name) => isWebAppDir(path.join(appsDir, name)))
    .sort();
}

export function classifyBuildAndDeploy(pkg) {
  const scripts = pkg.scripts ?? {};
  const buildScript = scripts.build ?? scripts['build:cloudflare'] ?? '';
  const deployScript = scripts.deploy ?? '';
  const usesNextBuild = /\bnext\s+build\b/.test(buildScript);
  const usesStartVoidBuild =
    !usesNextBuild &&
    (/\b(?:vp|vite)\s+build\b/.test(buildScript) ||
      /\bbuild:cloudflare\b/.test(buildScript));
  const deployUsesNextOrVercel =
    Boolean(deployScript) && /\b(?:next|vercel)\b/.test(deployScript);
  return {
    buildScript,
    deployScript,
    usesNextBuild,
    usesStartVoidBuild,
    deployUsesNextOrVercel,
  };
}

function walkSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(fullPath, out);
    } else if (entry.isFile() && SOURCE_FILE_RE.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

export function findNextImportsInSource(source) {
  if (!QUICK_NEXT_SPEC_RE.test(source)) return [];
  let ast;
  try {
    ast = parse(source, {
      sourceType: 'unambiguous',
      plugins: ['typescript', 'jsx', 'decorators-legacy', 'importAttributes'],
    });
  } catch {
    return [];
  }

  const hits = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source?.type === 'StringLiteral' &&
      isNextSpecifier(node.source.value)
    ) {
      hits.push({
        specifier: node.source.value,
        line: node.source.loc?.start.line ?? 1,
      });
    } else if (node.type === 'CallExpression') {
      const callee = node.callee;
      const arg0 = node.arguments?.[0];
      if (arg0?.type === 'StringLiteral' && isNextSpecifier(arg0.value)) {
        const isDynamicImport = callee?.type === 'Import';
        const isRequire =
          callee?.type === 'Identifier' && callee.name === 'require';
        const isViMock =
          callee?.type === 'MemberExpression' &&
          !callee.computed &&
          callee.object?.type === 'Identifier' &&
          callee.object.name === 'vi' &&
          callee.property?.type === 'Identifier' &&
          VI_MOCK_METHODS.has(callee.property.name);
        if (isDynamicImport || isRequire || isViMock) {
          hits.push({
            specifier: arg0.value,
            line: arg0.loc?.start.line ?? 1,
          });
        }
      }
    }

    for (const key of Object.keys(node)) {
      if (
        key === 'loc' ||
        key === 'start' ||
        key === 'end' ||
        key === 'tokens' ||
        key === 'comments'
      ) {
        continue;
      }
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else if (value && typeof value === 'object') {
        visit(value);
      }
    }
  };

  visit(ast.program);
  return hits;
}

export function scanAppNextImports(appDir, { stopOnFirst = false } = {}) {
  const files = walkSourceFiles(appDir);
  const findings = [];
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const hits = findNextImportsInSource(source);
    for (const hit of hits) {
      findings.push({
        file: path.relative(appDir, filePath),
        line: hit.line,
        specifier: hit.specifier,
      });
      if (stopOnFirst) return findings;
    }
  }
  return findings;
}

function checkAllowlistHygiene(name, list, knownApps, errors) {
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const app = list[i];
    if (seen.has(app)) {
      errors.push(`${name}: duplicate entry '${app}'.`);
    }
    seen.add(app);
    if (i > 0 && list[i - 1].localeCompare(app) > 0) {
      errors.push(
        `${name}: entries must stay sorted ('${list[i - 1]}' > '${app}').`
      );
    }
    if (!knownApps.has(app)) {
      errors.push(`${name}: unknown or non-web app '${app}'; remove it.`);
    }
  }
}

export function evaluateNextDefaultGuard(
  repoRoot,
  {
    buildAllowlist = NEXT_DEFAULT_BUILD_ALLOWLIST,
    importAllowlist = DIRECT_NEXT_IMPORT_ALLOWLIST,
  } = {}
) {
  const apps = discoverWebApps(repoRoot);
  const knownApps = new Set(apps);
  const buildAllowSet = new Set(buildAllowlist);
  const importAllowSet = new Set(importAllowlist);
  const errors = [];

  checkAllowlistHygiene(
    'NEXT_DEFAULT_BUILD_ALLOWLIST',
    buildAllowlist,
    knownApps,
    errors
  );
  checkAllowlistHygiene(
    'DIRECT_NEXT_IMPORT_ALLOWLIST',
    importAllowlist,
    knownApps,
    errors
  );

  for (const app of apps) {
    const appDir = path.join(repoRoot, 'apps', app);
    const pkg = JSON.parse(
      fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')
    );
    const status = classifyBuildAndDeploy(pkg);

    if (buildAllowSet.has(app)) {
      if (!status.usesNextBuild) {
        errors.push(
          `apps/${app}: default build no longer invokes next build ('${status.buildScript}'); delete '${app}' from NEXT_DEFAULT_BUILD_ALLOWLIST.`
        );
      }
    } else {
      if (!status.usesStartVoidBuild) {
        errors.push(
          `apps/${app}: default build must use Start/Void (vp build / vite build / build:cloudflare), found '${status.buildScript}'.`
        );
      }
      if (status.deployUsesNextOrVercel) {
        errors.push(
          `apps/${app}: deploy script must not invoke next or vercel, found '${status.deployScript}'.`
        );
      }
    }

    const importHits = scanAppNextImports(appDir, {
      stopOnFirst: importAllowSet.has(app),
    });
    if (importAllowSet.has(app)) {
      if (importHits.length === 0) {
        errors.push(
          `apps/${app}: no direct next / next/* imports remain; delete '${app}' from DIRECT_NEXT_IMPORT_ALLOWLIST.`
        );
      }
    } else if (importHits.length > 0) {
      const sample = importHits
        .slice(0, 5)
        .map((hit) => `${hit.file}:${hit.line} (${hit.specifier})`)
        .join(', ');
      errors.push(
        `apps/${app}: found ${importHits.length} direct next import(s) outside @tuturuuu/start-bridge: ${sample}`
      );
    }
  }

  return { apps, errors };
}
