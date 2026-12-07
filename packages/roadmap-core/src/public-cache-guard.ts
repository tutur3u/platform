import { readdirSync, readFileSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';

export type PublicCacheFinding = {
  path: string;
  line: number;
  kind: 'auth-session-import' | 'cookie-read' | 'authorization-read';
  text: string;
};

const HEADER_READ =
  /\.headers\s*(?:\?\s*)?\.\s*(?:get|has)\s*\(\s*['"`](cookie|authorization)['"`]/gi;
const PROPERTY_READ =
  /(?:\bdocument|\brequest|\breq|\.headers)\s*\.\s*(cookie|authorization)\b/gi;

// Static imports and re-exports (any number of lines), side-effect imports,
// and import() or require() of a literal with or without an options argument.
const MODULE_SPECIFIER =
  /\bfrom\s*(['"])([^'"\n]+)\1|\bimport\s*(['"])([^'"\n]+)\3|\b(?:import|require)\s*\(\s*(['"`])([^'"`\n]+)\5\s*[,)]/g;

function specifierOf(match: RegExpMatchArray): string {
  return match[2] ?? match[4] ?? match[6] ?? '';
}

/**
 * The module path without a ?query or #hash suffix, which bundlers ignore. A
 * leading `#` starts a package subpath import ("#app/session"), so it stays.
 */
const bare = (specifier: string) =>
  specifier.slice(0, 1) + specifier.slice(1).replace(/[?#].*$/su, '');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** True when the module specifier is an auth or session dependency. */
export function isAuthSessionSpecifier(specifier: string): boolean {
  return specifier.split(/[/\\]/).some((part) => {
    return part === 'auth' || part === 'session' || part === 'next-auth';
  });
}

function pushRead(
  findings: PublicCacheFinding[],
  path: string,
  line: number,
  name: string,
  text: string
) {
  const header = name.toLowerCase();
  findings.push({
    path,
    line,
    kind: header === 'cookie' ? 'cookie-read' : 'authorization-read',
    text,
  });
}

/**
 * Personalization signals in one source file. Comments are ignored, and the
 * whole file is matched at once, so an import or a header read split over
 * several lines is still found (reported at the line it starts on).
 */
export function personalizationFindings(
  source: string,
  path = 'snippet'
): PublicCacheFinding[] {
  const findings: PublicCacheFinding[] = [];
  const code = stripComments(source);
  const lineAt = (index: number) => code.slice(0, index).split('\n').length;
  for (const match of code.matchAll(MODULE_SPECIFIER)) {
    const specifier = bare(specifierOf(match));
    if (!isAuthSessionSpecifier(specifier)) continue;
    findings.push({
      path,
      line: lineAt(match.index),
      kind: 'auth-session-import',
      text: specifier,
    });
  }
  for (const pattern of [HEADER_READ, PROPERTY_READ]) {
    for (const match of code.matchAll(pattern)) {
      pushRead(findings, path, lineAt(match.index), match[1] ?? '', match[0]);
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/**
 * Personalized source may ship only when the exact public document is
 * `private` and is not given a shared s-maxage.
 */
export function assessPublicCacheGuard(input: {
  findings: readonly PublicCacheFinding[];
  cacheControl: string | null;
}): { ok: boolean; failures: string[] } {
  if (input.findings.length === 0) return { ok: true, failures: [] };
  const cache = input.cacheControl ?? '';
  const forcedPrivate = /^private\b/.test(cache) && !/\bs-maxage=/.test(cache);
  if (forcedPrivate) return { ok: true, failures: [] };
  return {
    ok: false,
    failures: input.findings.map(
      (finding) =>
        `${finding.path}:${finding.line} ${finding.kind} (${finding.text}) while cache-control is ${cache || '(missing)'}`
    ),
  };
}

/** Every JavaScript or TypeScript module, tests and the route tree aside. */
function includedSource(name: string): boolean {
  if (name === 'routeTree.gen.ts') return false;
  if (/\.test\.[cm]?[jt]sx?$/u.test(name)) return false;
  return /\.[cm]?[jt]sx?$/u.test(name);
}

/**
 * Modules (paths below the roadmap app's `src`) that read the viewer's
 * session. Only the private staff Day plan routes import them, and those
 * routes are served `private, no-store`; cache-policy.test.ts proves both, so
 * the public documents stay anonymous.
 */
export const PRIVATE_SESSION_MODULES: ReadonlySet<string> = new Set([
  'day-plan-loader.ts',
]);

export function scanRoadmapSource(
  root: string,
  privateModules: ReadonlySet<string> = new Set()
): PublicCacheFinding[] {
  const findings: PublicCacheFinding[] = [];
  // Directory entries carry their type, so no separate stat precedes the
  // read (no check-then-use race on the path).
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile() || !includedSource(entry.name)) continue;
      if (privateModules.has(relative(root, path))) continue;
      findings.push(
        ...personalizationFindings(
          readFileSync(path, 'utf8'),
          relative(root, path)
        )
      );
    }
  };
  walk(root);
  return findings;
}

/** The staff routes, the only modules that may import a private module. */
export const STAFF_ROUTE_MODULES: ReadonlySet<string> = new Set([
  'routes/day-plan.tsx',
  'routes/vi_.day-plan.tsx',
]);

/**
 * Every module specifier in a source file, comments ignored: imports and
 * re-exports over any number of lines, side-effect imports, and dynamic
 * import() or require() of a literal, in single, double or back quotes, with
 * or without an options argument.
 */
export function moduleSpecifiers(source: string): string[] {
  return [...stripComments(source).matchAll(MODULE_SPECIFIER)].map(specifierOf);
}

const stem = (path: string) => path.replace(/\.(?:[cm]?[jt]sx?)$/u, '');

/** A path ends with one of the staff route modules ("…/routes/day-plan"). */
function endsWithStem(path: string, stems: ReadonlySet<string>) {
  return [...stems].some(
    (target) => path === target || path.endsWith(`/${target}`)
  );
}

/**
 * Imports that could carry a session read into a public page: a private
 * module imported anywhere but an allowed importer (the staff routes), or a
 * staff route imported anywhere but the generated route tree. A private module
 * is matched by its resolved path; a non-relative specifier, or a relative
 * one that climbs out of `root`, is matched by its file name, and a staff
 * route by its path suffix. Scanning a tree that holds no staff route, pass
 * no importers, so nothing in it may import a private module.
 */
export function privateImportViolations(
  root: string,
  privateModules: ReadonlySet<string> = PRIVATE_SESSION_MODULES,
  staffRoutes: ReadonlySet<string> = STAFF_ROUTE_MODULES,
  importers: ReadonlySet<string> = staffRoutes
): string[] {
  const privateStems = new Set([...privateModules].map(stem));
  const privateNames = new Set([...privateStems].map((path) => basename(path)));
  const staffStems = new Set([...staffRoutes].map(stem));
  const violations: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile() || !/\.[cm]?[jt]sx?$/u.test(entry.name)) continue;
      if (/\.test\.[cm]?[jt]sx?$/u.test(entry.name)) continue;
      const file = relative(root, path);
      for (const specifier of moduleSpecifiers(readFileSync(path, 'utf8'))) {
        // A ?query or #hash suffix loads the same module.
        const modulePath = bare(specifier);
        const resolved = modulePath.startsWith('.')
          ? stem(relative(root, resolve(dirname(path), modulePath)))
          : null;
        // A target outside the root has no root-relative path to compare.
        const target =
          resolved &&
          !isAbsolute(resolved) &&
          !/^\.\.(?:[/\\]|$)/u.test(resolved)
            ? resolved
            : null;
        const loader = target
          ? privateStems.has(target)
          : privateNames.has(basename(stem(modulePath)));
        if (loader && !importers.has(file))
          violations.push(`${file} imports ${specifier}`);
        // Aliases and package paths ("~/routes/day-plan") count as well.
        const staff = target
          ? staffStems.has(target)
          : endsWithStem(stem(modulePath), staffStems);
        if (staff && file !== 'routeTree.gen.ts')
          violations.push(`${file} imports ${specifier}`);
      }
    }
  };
  walk(root);
  return violations;
}
