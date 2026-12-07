import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

export type PublicCacheFinding = {
  path: string;
  line: number;
  kind: 'auth-session-import' | 'cookie-read' | 'authorization-read';
  text: string;
};

const IMPORT_SPECIFIER =
  /(?:import|export)\s+(?:type\s+)?(?:[^'"\n]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const HEADER_READ =
  /\.headers\s*(?:\?\s*)?\.\s*(?:get|has)\s*\(\s*['"`](cookie|authorization)['"`]/gi;
const PROPERTY_READ =
  /(?:\bdocument|\brequest|\breq|\.headers)\s*\.\s*(cookie|authorization)\b/gi;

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

/** Personalization signals in one source file. Comments are ignored. */
export function personalizationFindings(
  source: string,
  path = 'snippet'
): PublicCacheFinding[] {
  const findings: PublicCacheFinding[] = [];
  for (const [index, line] of stripComments(source).split('\n').entries()) {
    IMPORT_SPECIFIER.lastIndex = 0;
    for (const match of line.matchAll(IMPORT_SPECIFIER)) {
      const specifier = match[1] ?? match[2] ?? '';
      if (!isAuthSessionSpecifier(specifier)) continue;
      findings.push({
        path,
        line: index + 1,
        kind: 'auth-session-import',
        text: specifier,
      });
    }
    HEADER_READ.lastIndex = 0;
    for (const match of line.matchAll(HEADER_READ)) {
      pushRead(findings, path, index + 1, match[1] ?? '', match[0]);
    }
    PROPERTY_READ.lastIndex = 0;
    for (const match of line.matchAll(PROPERTY_READ)) {
      pushRead(findings, path, index + 1, match[1] ?? '', match[0]);
    }
  }
  return findings;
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

function includedSource(name: string): boolean {
  if (name === 'routeTree.gen.ts') return false;
  if (name.endsWith('.test.ts') || name.endsWith('.test.tsx')) return false;
  return name.endsWith('.ts') || name.endsWith('.tsx');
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

const MODULE_SPECIFIER =
  /\bfrom\s*(['"])([^'"\n]+)\1|\bimport\s*(['"])([^'"\n]+)\3|\b(?:import|require)\s*\(\s*(['"`])([^'"`\n]+)\5\s*\)/g;

/**
 * Every module specifier in a source file, comments ignored: imports and
 * re-exports over any number of lines, side-effect imports, and dynamic
 * import() or require() of a literal, in single, double or back quotes.
 */
export function moduleSpecifiers(source: string): string[] {
  return [...stripComments(source).matchAll(MODULE_SPECIFIER)].map(
    (match) => match[2] ?? match[4] ?? match[6] ?? ''
  );
}

const stem = (path: string) => path.replace(/\.(?:[cm]?[jt]sx?)$/u, '');

/**
 * Imports that could carry a session read into a public page: a private
 * module imported anywhere but a staff route, or a staff route imported
 * anywhere but the generated route tree. A private module is matched by its
 * resolved path and, for non-relative specifiers, by its file name.
 */
export function privateImportViolations(
  root: string,
  privateModules: ReadonlySet<string> = PRIVATE_SESSION_MODULES,
  staffRoutes: ReadonlySet<string> = STAFF_ROUTE_MODULES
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
        const target = specifier.startsWith('.')
          ? stem(relative(root, resolve(dirname(path), specifier)))
          : null;
        const loader = target
          ? privateStems.has(target)
          : privateNames.has(basename(stem(specifier)));
        if (loader && !staffRoutes.has(file))
          violations.push(`${file} imports ${specifier}`);
        if (target && staffStems.has(target) && file !== 'routeTree.gen.ts')
          violations.push(`${file} imports ${specifier}`);
      }
    }
  };
  walk(root);
  return violations;
}
