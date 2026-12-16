// Resolves a workspace package, package-internal (`#name`), relative or
// aliased import to every repository source file it can load, for scans that
// follow an app's imports. Every runtime condition counts (workerd, node, bun,
// default and the rest, never `types`), so a Worker-only target is not missed,
// and built output maps back to source first. An empty list means nothing in
// the checkout matches; null means a bare specifier outside the workspace.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';

const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json'];
const INDEXES = ['index.ts', 'index.tsx', 'index.mjs', 'index.js'];
const TYPE_CONDITIONS = new Set(['types', 'typings']);

/** Every runnable target of an export or import entry. */
function targets(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(targets);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value)
    .filter(([condition]) => !TYPE_CONDITIONS.has(condition))
    .flatMap(([, target]) => targets(target));
}

/**
 * Targets for `key` in an `exports` or `imports` map. An exact key wins; else
 * the most specific `*` pattern (longest prefix, then longest suffix).
 */
function mapTargets(map, key) {
  if (Object.hasOwn(map, key)) return targets(map[key]);
  const patterns = Object.keys(map)
    .filter((pattern) => pattern.split('*').length === 2)
    .map((pattern) => {
      const [head, tail] = pattern.split('*');
      return { pattern, head, tail };
    })
    .filter(
      ({ head, tail }) =>
        key.length >= head.length + tail.length &&
        key.startsWith(head) &&
        key.endsWith(tail)
    )
    .sort(
      (a, b) => b.head.length - a.head.length || b.tail.length - a.tail.length
    );
  const best = patterns[0];
  if (!best) return [];
  const middle = key.slice(best.head.length, key.length - best.tail.length);
  return targets(map[best.pattern]).map((target) =>
    target.replaceAll('*', middle)
  );
}

/** Every entry a package without `exports` can load as its root. */
function legacyEntries(json) {
  const fields = [json.main, json.module, ...targets(json.browser)].filter(
    (entry) => typeof entry === 'string' && entry.length > 0
  );
  return (fields.length ? fields : ['src/index.ts']).map(
    (entry) => `./${entry.replace(/^\.\//u, '')}`
  );
}

function exportTargets(json, subpath) {
  const { exports } = json;
  if (exports === undefined)
    return subpath === '.' ? [...new Set(legacyEntries(json))] : [subpath];
  const sugar =
    typeof exports === 'string' ||
    Array.isArray(exports) ||
    !Object.keys(exports).some((key) => key.startsWith('.'));
  if (sugar) return subpath === '.' ? targets(exports) : [];
  return mapTargets(exports, subpath);
}

/** `name` and subpath of a bare specifier, scoped or not. */
const BARE = /^((?:@[^/]+\/)?[^/.#][^/]*)(?:\/(.+))?$/u;

/**
 * `aliases` maps an exact specifier to a repository file, for build-time
 * aliases such as the Start bridge shims; it is checked before packages.
 */
export function workspaceResolver(root, { aliases = {} } = {}) {
  let packages;
  const packageDirs = () => {
    if (packages) return packages;
    packages = new Map();
    for (const parent of ['packages', 'apps'])
      for (const name of existsSync(join(root, parent))
        ? readdirSync(join(root, parent))
        : []) {
        const manifest = join(root, parent, name, 'package.json');
        if (!existsSync(manifest)) continue;
        const json = JSON.parse(readFileSync(manifest, 'utf8'));
        if (json.name)
          packages.set(json.name, { dir: `${parent}/${name}`, json });
      }
    return packages;
  };
  const isFile = (path) => {
    try {
      return statSync(join(root, path)).isFile();
    } catch {
      return false;
    }
  };
  /** The source file for a path, trying source before built output. */
  const file = (path) => {
    const bare = normalize(path).replace(/\?.*$/u, '');
    const sources = bare.includes('/dist/')
      ? [bare.replace('/dist/', '/src/').replace(/\.d\.([cm]?ts)$/u, '.$1')]
      : [];
    // A built `.js`, `.mjs` or `.cjs` file comes from a `.ts`/`.tsx` file of
    // the same name or from a directory of that name with an index.
    const variants = [...sources, bare].flatMap((variant) => {
      if (!/\.[cm]?js$/u.test(variant)) return [variant];
      const stem = variant.replace(/\.[cm]?js$/u, '');
      return [
        variant.replace(/\.([cm]?)js$/u, '.$1ts'),
        `${stem}.ts`,
        `${stem}.tsx`,
        stem,
        variant,
      ];
    });
    for (const variant of variants) {
      if (/\.d\.[cm]?ts$/u.test(variant)) continue;
      for (const extension of EXTENSIONS)
        if (isFile(variant + extension)) return variant + extension;
      for (const index of INDEXES)
        if (isFile(join(variant, index))) return join(variant, index);
    }
    return null;
  };
  /**
   * The files a package's targets load. One target that resolves to nothing
   * empties the list, so the caller reports it instead of scanning only the
   * other conditions. A bare target outside the workspace is not followed,
   * so an import that maps only there is reported too.
   */
  const inPackage = (dir, list, resolving) => {
    const found = new Set();
    for (const target of list) {
      if (!target.startsWith('.') && !target.startsWith('/')) {
        const nested = resolveWorkspace(target, resolving);
        if (nested === null) continue;
        if (nested.length === 0) return [];
        for (const path of nested) found.add(path);
        continue;
      }
      const path = file(relative(root, join(root, dir, target)));
      if (!path) return [];
      found.add(path);
    }
    return [...found];
  };
  /** Files of a workspace package import; null outside the workspace. */
  const resolveWorkspace = (specifier, resolving = new Set()) => {
    if (Object.hasOwn(aliases, specifier)) {
      const target = file(aliases[specifier]);
      return target ? [target] : [];
    }
    const match = BARE.exec(specifier);
    const entry = match && packageDirs().get(match[1]);
    if (!entry) return specifier.startsWith('@tuturuuu/') ? [] : null;
    if (resolving.has(specifier)) return [];
    return inPackage(
      entry.dir,
      exportTargets(entry.json, match[2] ? `./${match[2]}` : '.'),
      new Set([...resolving, specifier])
    );
  };
  /** The nearest package manifest at or above `fromFile`. */
  const owner = (fromFile) => {
    for (let dir = dirname(fromFile); dir && dir !== '.'; dir = dirname(dir)) {
      const manifest = join(root, dir, 'package.json');
      if (existsSync(manifest))
        return { dir, json: JSON.parse(readFileSync(manifest, 'utf8')) };
      if (dirname(dir) === dir) break;
    }
    return null;
  };
  return (specifier, fromFile) => {
    if (specifier.startsWith('.')) {
      const target = file(join(dirname(fromFile), specifier));
      return target ? [target] : [];
    }
    if (specifier.startsWith('#')) {
      const manifest = owner(fromFile);
      return manifest?.json.imports
        ? inPackage(manifest.dir, mapTargets(manifest.json.imports, specifier))
        : [];
    }
    return resolveWorkspace(specifier);
  };
}
