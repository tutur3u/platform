import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

/**
 * Finds the top-level message groups an app's browser code can use, by
 * following imports from every source file: a module is browser code when it,
 * or a module that imports it, starts with `'use client'`. When unsure it
 * keeps a group; a call it cannot read is an error, never a silent gap.
 */
export interface ClientMessagesConfig {
  /** Generated list, relative to the app root. */
  out: string;
  /** Groups to keep even though no browser code names them. */
  include?: readonly string[];
  /**
   * Groups for files that call `useTranslations` with a computed name
   * (path relative to the repository root).
   */
  computed?: Record<string, readonly string[]>;
}

type Messages = Record<string, unknown>;

interface SourceModule {
  client: boolean;
  server: boolean;
  code: string;
  imports: string[];
}

export interface ClientMessagesScan {
  groups: string[];
  errors: string[];
}

const SOURCE = /\.[cm]?tsx?$/u;
const NOT_SHIPPED = [/\.(?:test|spec|stories)\./u, /\.d\.[cm]?ts$/u];
const ASSET = /\.(?:css|json|md|mdx|png|svg|txt|wasm|woff2?)(?:\?.*)?$/u;
const EXTENSIONS = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '/index.ts',
  '/index.tsx',
  '/index.js',
];
const CONDITIONS = [
  'source',
  'bun',
  'development',
  'browser',
  'import',
  'module',
  'default',
];

/** TanStack route modules run in the browser without a `'use client'` line. */
const BROWSER_ENTRY = /\/src\/(?:routes\/|router\.tsx?$|client\.tsx?$)/u;

const isFile = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

function sourceFile(path: string): string | undefined {
  const found = EXTENSIONS.map((extension) => path + extension).find(isFile);
  if (found || !path.endsWith('.js')) return found;
  return ['.ts', '.tsx']
    .map((extension) => path.slice(0, -3) + extension)
    .find(isFile);
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink() || entry.name === 'node_modules') return [];
    if (entry.isDirectory()) return walk(path);
    return SOURCE.test(entry.name) &&
      !NOT_SHIPPED.some((pattern) => pattern.test(entry.name))
      ? [path]
      : [];
  });
}

function exportTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return exportTarget(value[0]);
  if (!value || typeof value !== 'object') return undefined;
  const targets = CONDITIONS.map((condition) =>
    exportTarget((value as Record<string, unknown>)[condition])
  ).filter((target) => target !== undefined);
  return targets.find((target) => !target.includes('dist/')) ?? targets[0];
}

interface WorkspacePackage {
  directory: string;
  exports: Record<string, unknown>;
}

function workspacePackages(root: string) {
  const packages = new Map<string, WorkspacePackage>();
  const directory = join(root, 'packages');
  for (const name of existsSync(directory) ? readdirSync(directory) : []) {
    const manifest = join(directory, name, 'package.json');
    if (!isFile(manifest)) continue;
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
      name?: string;
      exports?: unknown;
    };
    if (!parsed.name) continue;
    packages.set(parsed.name, {
      directory: join(directory, name),
      exports:
        parsed.exports && typeof parsed.exports === 'object'
          ? (parsed.exports as Record<string, unknown>)
          : { '.': parsed.exports },
    });
  }
  return packages;
}

/** Built packages publish `dist`; their source has the same layout. */
const fromSource = (path: string) =>
  path.replace(/^(?:\.\/)?dist\//u, './src/').replace(/(?:\.d\.ts|\.js)$/u, '');

function packageFile(entry: WorkspacePackage, subpath: string) {
  const at = (target: string) =>
    sourceFile(join(entry.directory, target)) ??
    sourceFile(join(entry.directory, fromSource(target)));
  const exact = exportTarget(entry.exports[subpath]);
  if (exact) return at(exact);
  for (const [pattern, value] of Object.entries(entry.exports)) {
    const [before, after] = pattern.split('*');
    if (before === undefined || after === undefined) continue;
    if (!subpath.startsWith(before) || !subpath.endsWith(after)) continue;
    const name = subpath.slice(before.length, subpath.length - after.length);
    const found = at(exportTarget(value)?.replaceAll('*', name) ?? '');
    if (found) return found;
  }
  return undefined;
}

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');

const STATIC_IMPORT =
  /(?:^|[;\n}])\s*(?:import|export)\s+(?!type\b)(?:[\w$*{][^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]/gu;
const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]/gu;

function lookUp(messages: Messages, path: string): unknown {
  let value: unknown = messages;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
      return undefined;
    value = (value as Messages)[key];
  }
  return value;
}

/** Where the block that holds `start` closes. */
function blockEnd(code: string, start: number) {
  let depth = 0;
  for (let index = start; index < code.length; index++) {
    if (code[index] === '{') depth++;
    else if (code[index] === '}' && --depth < 0) return index;
  }
  return code.length;
}

export function scanClientMessages(
  appRoot: string,
  config: ClientMessagesConfig,
  repositoryRoot = resolve(appRoot, '../..')
): ClientMessagesScan {
  const errors: string[] = [];
  const label = (path: string) =>
    relative(repositoryRoot, path).split(sep).join('/');
  const directory = join(appRoot, 'messages');
  const locales = new Map(
    readdirSync(directory)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .map((file) => [
        file.slice(0, -5),
        JSON.parse(readFileSync(join(directory, file), 'utf8')) as Messages,
      ])
  );
  const packages = workspacePackages(repositoryRoot);

  const resolveImport = (specifier: string, importer: string) => {
    if (ASSET.test(specifier)) return undefined;
    let found: string | undefined;
    if (specifier.startsWith('.'))
      found = sourceFile(resolve(dirname(importer), specifier));
    else if (specifier.startsWith('@/')) {
      const [area = '', name = ''] = label(importer).split('/');
      found = sourceFile(
        join(repositoryRoot, area, name, 'src', specifier.slice(2))
      );
    } else {
      const [, name = '', subpath = ''] =
        /^(@[^/]+\/[^/]+|[^@/][^/]*)(\/.*)?$/u.exec(specifier) ?? [];
      const entry = packages.get(name);
      // Third-party packages never read the app's messages.
      if (!entry) return undefined;
      found = packageFile(entry, `.${subpath}`);
    }
    if (!found)
      errors.push(`${label(importer)}: cannot follow import '${specifier}'`);
    return found;
  };

  const modules = new Map<string, SourceModule>();
  const read = (path: string) => {
    const known = modules.get(path);
    if (known) return known;
    const code = stripComments(readFileSync(path, 'utf8'));
    const specifiers = new Set(
      [...code.matchAll(STATIC_IMPORT), ...code.matchAll(DYNAMIC_IMPORT)].map(
        (match) => match[1] as string
      )
    );
    const module: SourceModule = {
      client: /^\s*['"]use client['"]/u.test(code),
      server: /^\s*['"]use server['"]/u.test(code),
      code,
      imports: [...specifiers].flatMap(
        (specifier) => resolveImport(specifier, path) ?? []
      ),
    };
    modules.set(path, module);
    return module;
  };

  // Path to whether it runs in the browser; a server visit can be upgraded.
  const visited = new Map<string, boolean>();
  const queue = walk(join(appRoot, 'src')).map(
    (path) =>
      [path, BROWSER_ENTRY.test(path.split(sep).join('/'))] as [string, boolean]
  );
  for (let next = queue.pop(); next; next = queue.pop()) {
    const [path, importedByClient] = next;
    const module = read(path);
    // A server action runs on the server, whoever calls it.
    if (module.server) continue;
    const client = importedByClient || module.client;
    const before = visited.get(path);
    if (before === true || before === client) continue;
    visited.set(path, client);
    for (const imported of module.imports) queue.push([imported, client]);
  }

  const known = new Set(
    [...locales.values()].flatMap((messages) => Object.keys(messages))
  );
  const groups = new Set<string>(config.include ?? []);
  const requireText = (path: string, file: string) => {
    for (const [locale, messages] of locales)
      if (lookUp(messages, path) === undefined)
        errors.push(`${label(file)}: '${path}' is missing in ${locale}.json`);
  };
  /** `const t = useTranslations('group')`, then `t('key')` in that block. */
  const checkKeys = (path: string, code: string) => {
    const translators = [
      ...code.matchAll(
        /\bconst\s+(\w+)\s*=\s*useTranslations\(\s*(?:(['"`])([\w.-]+)\2)?\s*\)/gu
      ),
    ].map(({ index, 1: name = '', 3: group }) => ({
      name,
      prefix: group ? `${group}.` : '',
      start: index,
      end: blockEnd(code, index),
    }));
    for (const name of new Set(translators.map((entry) => entry.name)))
      for (const { index, 2: key = '' } of code.matchAll(
        new RegExp(
          `(?<![\\w.$])${name}(?:\\.(?:rich|markup|raw))?\\(\\s*(['"])([\\w.-]+)\\1`,
          'gu'
        )
      )) {
        // The nearest one; a `t` that came in as an argument is not checked.
        const translator = translators.findLast(
          (entry) =>
            entry.name === name && entry.start < index && index < entry.end
        );
        if (translator) requireText(translator.prefix + key, path);
      }
  };
  for (const [path, client] of visited) {
    const { code } = read(path);
    // A full key can be written in a server file and passed to the browser.
    for (const [, , group = '', rest = ''] of code.matchAll(
      /(['"`])([A-Za-z][\w-]*)((?:\.[\w-]+)+)\1/gu
    ))
      if (
        known.has(group) &&
        [...locales.values()].some(
          (messages) => lookUp(messages, group + rest) !== undefined
        )
      )
        groups.add(group);
    for (const [, group = ''] of code.matchAll(
      /`([A-Za-z][\w-]*)\.(?:[\w-]+\.)*[\w-]*\$\{/gu
    ))
      if (known.has(group)) groups.add(group);
    if (!client) continue;
    if (/\buseMessages\s*\(/u.test(code))
      errors.push(
        `${label(path)}: useMessages reads every group in the browser`
      );
    checkKeys(path, code);
    for (const [, argument = ''] of code.matchAll(
      /\buseTranslations(?:<[^>]*>)?\(\s*([^)]*?)\s*,?\s*\)/gu
    )) {
      const literal = /^(['"`])([\w.-]+)\1(?:\s+as\s+\w+)?$/u.exec(argument);
      if (literal?.[2]) {
        groups.add(literal[2].split('.')[0] as string);
        requireText(literal[2], path);
      } else if (argument) {
        const listed = config.computed?.[label(path)];
        if (!listed)
          errors.push(
            `${label(path)}: useTranslations(${argument}) has a computed name; list its groups under clientMessages.computed`
          );
        for (const group of listed ?? []) groups.add(group);
      } else {
        // `useTranslations()` with full keys: keep every group it names.
        for (const [, group = ''] of code.matchAll(
          /['"`]([A-Za-z][\w-]*)(?:\.[^'"`]*)?['"`]/gu
        ))
          if (known.has(group)) groups.add(group);
      }
    }
  }
  for (const group of groups) requireText(group, join(appRoot, config.out));
  return { groups: [...groups].sort(), errors: [...new Set(errors)].sort() };
}

export function renderClientMessages(groups: readonly string[]) {
  return `// Generated by @tuturuuu/start-bridge (start-bridge-routes generate). Do not edit.
/** Message groups the browser parts of this app use. */
export const clientMessageGroups = [
${groups.map((group) => `  ${JSON.stringify(group)},`).join('\n')}
] as const;
`;
}

/** Groups listed in a generated file, for the check. */
export function listedClientMessages(source: string) {
  return new Set(
    [...source.matchAll(/^ {2}"([^"]+)",$/gmu)].map((match) => match[1])
  );
}
