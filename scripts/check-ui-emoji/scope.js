const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { readGitTree } = require('../check-changed/committed-tree.js');

const SOURCE = /^((apps|packages)\/[^/]+)\/src\//;
const EXTRA_SOURCE =
  /^(?:(apps\/[^/]+)\/cloudflare\/start\/|(apps\/marketing)\/roadmap\/|(packages\/transactional)\/emails\/)/;
// A JSON or ARB catalog is a file at any depth below a catalog folder
// (*messages, locale(s), translation(s), l10n, i18n, lang(s)) where a later
// folder, or a ., _ or - part of a later folder or of the file name, is a
// shipped locale, in any letter case. Examples: messages/en.json,
// src/portable/messages/vi.json, messages/edufest-2026.en.json,
// src/i18n/shell-messages/en.nav.dock.json, messages/en/common.json,
// messages/en-US/common.json, src/i18n/translations/vi.json and
// lib/l10n/arb/app_en.arb. A path whose parts name both en and vi is
// ambiguous and is not a catalog, so the canary reports it until it is renamed.
// Package and TypeScript or JavaScript project files are not catalogs.
const CATALOG_FILE = /^((?:apps|packages)\/[^/]+)\/(.+)\.(?:json|arb)$/;
const CATALOG_FOLDER =
  /^(?:[\w-]*messages|locales?|translations?|l10n|i18n|langs?)$/;
const CATALOG_LOCALES = new Set(['en', 'vi']);
const NON_CATALOG_FILE =
  /(?:^|\/)(?:package|[jt]sconfig(?:[._-][\w.-]*)?)\.json$/;
const MANIFEST = /^(apps|packages)\/[^/]+\/package\.json$/;
const INACTIVE = new Set(['apps/backend', 'apps/tanstack-web']);
const EXCLUDED_DIRECTORY =
  /(?:^|\/)(?:__tests__|__fixtures__|__mocks__|__generated__|__snapshots__|tests?|fixtures|mocks|e2e|stories|generated|vendor|vendored|node_modules|dist)\//;
const EXCLUDED_FILE =
  /(?:\.(?:test|spec|stories|story|e2e|mock|generated|gen)|-mock)\.[jt]sx?$/;

const APP_ROUTES = '/src/app/';

// Next.js route folders named test or tests under src/app are pages, not tests.
function excludedDirectory(file) {
  const routes = file.indexOf(APP_ROUTES);
  if (routes === -1) return EXCLUDED_DIRECTORY.test(file);
  const segments = file.slice(routes + APP_ROUTES.length).split('/');
  const name = segments.pop();
  const routePath = [
    ...segments.filter((segment) => !/^tests?$/.test(segment)),
    name,
  ].join('/');
  return (
    EXCLUDED_DIRECTORY.test(file.slice(0, routes + APP_ROUTES.length)) ||
    EXCLUDED_DIRECTORY.test(routePath)
  );
}

function localeCatalog(file) {
  const match = CATALOG_FILE.exec(file);
  if (!match || NON_CATALOG_FILE.test(file)) return null;
  const segments = match[2].split('/');
  const folder = segments.findIndex((segment) => CATALOG_FOLDER.test(segment));
  if (folder === -1) return null;
  const locales = new Set(
    segments
      .slice(folder + 1)
      .flatMap((segment) => segment.toLowerCase().split(/[._-]/))
      .filter((token) => CATALOG_LOCALES.has(token))
  );
  return locales.size === 1 ? [file, match[1], ...locales] : null;
}

function catalogMatch(file) {
  const match = localeCatalog(file);
  if (match && !INACTIVE.has(match[1]) && !excludedDirectory(file))
    return match;
}

function messageLocale(file) {
  return catalogMatch(file)?.[2];
}

function sourceRoot(file) {
  if (localeCatalog(file)) return catalogMatch(file)?.[1];
  if (
    !/\.[jt]sx?$/.test(file) ||
    excludedDirectory(file) ||
    EXCLUDED_FILE.test(file)
  ) {
    return;
  }
  const root = SOURCE.exec(file)?.[1] ?? extraSourceRoot(file);
  if (root && !INACTIVE.has(root)) return root;
}

function extraSourceRoot(file) {
  return EXTRA_SOURCE.exec(file)?.slice(1).find(Boolean);
}

function isWorkspaceManifest(file) {
  return MANIFEST.test(file) && !INACTIVE.has(path.posix.dirname(file));
}

function runtimeDependencies(manifest) {
  return Object.keys({
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  });
}

function uiPackageRoots(manifests) {
  const packages = new Map();
  const requested = new Set();
  for (const [file, manifest] of manifests) {
    const root = path.posix.dirname(file);
    if (!isWorkspaceManifest(file)) continue;
    if (root.startsWith('apps/')) {
      for (const name of runtimeDependencies(manifest)) requested.add(name);
    } else if (typeof manifest.name === 'string') {
      packages.set(manifest.name, { manifest, root });
      if (
        runtimeDependencies(manifest).includes('react') ||
        Object.hasOwn(manifest.devDependencies ?? {}, 'react')
      ) {
        requested.add(manifest.name);
      }
    }
  }

  const roots = new Set();
  for (const name of requested) {
    const entry = packages.get(name);
    if (!entry) continue;
    roots.add(entry.root);
    for (const dependency of runtimeDependencies(entry.manifest))
      requested.add(dependency);
  }
  return roots;
}

function workingFiles(root) {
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
      'packages',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  ).split('\0');
}

function readWorkingText(root, file) {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

function uiSourceTree(root, snapshot) {
  const files = [...new Set(snapshot?.files ?? workingFiles(root))].sort();
  function* readFiles(paths) {
    if (snapshot) yield* snapshot.readTextFiles(paths);
    else
      for (const file of paths) {
        const source = readWorkingText(root, file);
        if (source !== null) yield [file, source];
      }
  }

  const manifests = [...readFiles(files.filter(isWorkspaceManifest))].map(
    ([file, source]) => [file, JSON.parse(source)]
  );
  const packageRoots = uiPackageRoots(manifests);
  return {
    files,
    readFiles,
    includes(file) {
      const folder = sourceRoot(file);
      return (
        !!folder && (folder.startsWith('apps/') || packageRoots.has(folder))
      );
    },
  };
}

function uiSourceMatcher(root, commit) {
  let tree;
  return (file) => {
    const folder = sourceRoot(file);
    if (!folder) return false;
    if (!root || folder.startsWith('apps/')) return true;
    if (tree === undefined) {
      try {
        tree = uiSourceTree(
          root,
          commit ? readGitTree(root, commit) : undefined
        );
      } catch {
        // Schedule the guard when metadata cannot establish that a file is out of scope.
        tree = null;
      }
    }
    return tree?.includes(file) ?? true;
  };
}

module.exports = {
  extraSourceRoot,
  isWorkspaceManifest,
  messageLocale,
  readWorkingText,
  sourceRoot,
  uiPackageRoots,
  uiSourceMatcher,
  uiSourceTree,
};
