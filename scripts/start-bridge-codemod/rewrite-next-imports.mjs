#!/usr/bin/env node
// Rewrites an app's `next` and `next/*` imports to `@tuturuuu/start-bridge/next*`
// (and `next/og` to `@cloudflare/pages-plugin-vercel-og/api` when pinned).
// Fails loudly and writes nothing if any unmapped or deep `next/*` import exists.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { BRIDGE_PACKAGE, OG_PACKAGE, OG_VERSION } from './contract.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

export const DIRECT_BRIDGE_SPECIFIERS = Object.freeze({
  'next/headers': `${BRIDGE_PACKAGE}/next/headers`,
  'next/server': `${BRIDGE_PACKAGE}/next/server`,
  'next/cache': `${BRIDGE_PACKAGE}/next/cache`,
  'next/navigation': `${BRIDGE_PACKAGE}/next/navigation`,
  'next/link': `${BRIDGE_PACKAGE}/next/link`,
  'next/image': `${BRIDGE_PACKAGE}/next/image`,
  'next/dynamic': `${BRIDGE_PACKAGE}/next/dynamic`,
  'next/root-params': `${BRIDGE_PACKAGE}/next/root-params`,
  'next/font/google': `${BRIDGE_PACKAGE}/next/font/google`,
  'next/font/local': `${BRIDGE_PACKAGE}/next/font/local`,
});

export const BARE_NEXT_EXPORT = `${BRIDGE_PACKAGE}/next`;
export const BARE_NEXT_TYPES = new Set([
  'Metadata',
  'MetadataRoute',
  'NextConfig',
  'ResolvingMetadata',
  'ResolvingViewport',
  'Viewport',
]);
export const GOOGLE_FONT_EXPORTS = new Set([
  'Be_Vietnam_Pro',
  'Geist',
  'Geist_Mono',
  'Inter',
  'Newsreader',
  'Noto_Sans',
  'Outfit',
]);
export const OG_REPLACEMENT = `${OG_PACKAGE}/api`;

const SOURCE_FILE = /\.[cm]?[jt]sx?$/u;
const SKIP_DIRS = new Set([
  '.next',
  '.open-next',
  '.turbo',
  'coverage',
  'dist',
  'node_modules',
]);
const VITEST_MODULE_CALLS = new Set([
  'doMock',
  'importActual',
  'importMock',
  'mock',
  'unmock',
]);

function normalizeSpecifier(raw) {
  if (raw === 'next') return raw;
  if (raw.startsWith('next/') && raw.endsWith('.js')) {
    const trimmed = raw.slice(0, -3);
    if (Object.hasOwn(DIRECT_BRIDGE_SPECIFIERS, trimmed)) return trimmed;
  }
  return raw;
}

function isNextSpecifier(specifier) {
  return specifier === 'next' || specifier.startsWith('next/');
}

function hasOgDependency(appRoot, fsImpl = fs) {
  const pkgPath = path.join(appRoot, 'package.json');
  if (!fsImpl.existsSync(pkgPath)) return false;
  try {
    const pkg = JSON.parse(fsImpl.readFileSync(pkgPath, 'utf8'));
    return Boolean(
      pkg.dependencies?.[OG_PACKAGE] || pkg.devDependencies?.[OG_PACKAGE]
    );
  } catch {
    return false;
  }
}

function walkSourceFiles(root, dir = root, fsImpl = fs) {
  if (!fsImpl.existsSync(dir)) return [];
  const files = [];
  for (const entry of fsImpl.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        files.push(...walkSourceFiles(root, fullPath, fsImpl));
      }
      continue;
    }
    if (
      !SOURCE_FILE.test(entry.name) ||
      entry.name.endsWith('.bridge.gen.ts') ||
      entry.name === 'routeTree.gen.ts'
    ) {
      continue;
    }
    const rel = path.relative(root, fullPath).split(path.sep).join('/');
    if (/^next\.config\.[cm]?[jt]s$/u.test(rel)) continue;
    files.push(rel);
  }
  return files.sort();
}

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, visit);
    } else if (value && typeof value.type === 'string') {
      walkAst(value, visit);
    }
  }
}

function isTypeOnlyImport(node) {
  if (node.type === 'ImportDeclaration') {
    if (node.importKind === 'type') return true;
    return (
      node.specifiers.length > 0 &&
      node.specifiers.every(
        (specifier) =>
          specifier.type === 'ImportSpecifier' &&
          specifier.importKind === 'type'
      )
    );
  }
  if (node.type === 'ExportNamedDeclaration') {
    if (node.exportKind === 'type') return true;
    return (
      node.specifiers.length > 0 &&
      node.specifiers.every(
        (specifier) =>
          specifier.type === 'ExportSpecifier' &&
          specifier.exportKind === 'type'
      )
    );
  }
  return false;
}

function importedNamedIdentifiers(node) {
  const names = [];
  if (node.type === 'ImportDeclaration') {
    for (const specifier of node.specifiers) {
      if (specifier.type === 'ImportSpecifier') {
        const imported =
          specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value;
        names.push(imported);
      } else if (specifier.type === 'ImportDefaultSpecifier') {
        names.push('default');
      } else if (specifier.type === 'ImportNamespaceSpecifier') {
        names.push('*');
      }
    }
  } else if (node.type === 'ExportNamedDeclaration') {
    for (const specifier of node.specifiers) {
      if (specifier.type === 'ExportSpecifier') {
        names.push(specifier.local.name);
      }
    }
  }
  return names;
}

function resolveReplacement({
  rawSpecifier,
  parentNode,
  hasOgPin,
  file,
  line,
}) {
  const normalized = normalizeSpecifier(rawSpecifier);
  if (normalized === 'next') {
    if (!parentNode || !isTypeOnlyImport(parentNode)) {
      return {
        error: `${file}:${line}: bare 'next' runtime import is unsupported; import only types (${[...BARE_NEXT_TYPES].join(', ')}) from '${BARE_NEXT_EXPORT}'`,
      };
    }
    const unsupported = importedNamedIdentifiers(parentNode).filter(
      (name) => !BARE_NEXT_TYPES.has(name)
    );
    if (unsupported.length > 0) {
      return {
        error: `${file}:${line}: bare 'next' imports unsupported type(s) [${unsupported.join(', ')}]; supported on '${BARE_NEXT_EXPORT}': ${[...BARE_NEXT_TYPES].join(', ')}`,
      };
    }
    return { replacement: BARE_NEXT_EXPORT };
  }

  if (normalized === 'next/og') {
    if (!hasOgPin) {
      return {
        error: `${file}:${line}: 'next/og' requires '${OG_PACKAGE}@${OG_VERSION}' in package.json (run bun add --cwd <app> --exact ${OG_PACKAGE}@${OG_VERSION}) before rewriting to '${OG_REPLACEMENT}'`,
      };
    }
    return { replacement: OG_REPLACEMENT };
  }

  if (normalized === 'next/font/google' && parentNode) {
    const unsupportedFonts = importedNamedIdentifiers(parentNode).filter(
      (name) => !GOOGLE_FONT_EXPORTS.has(name)
    );
    if (unsupportedFonts.length > 0) {
      return {
        error: `${file}:${line}: 'next/font/google' font(s) [${unsupportedFonts.join(', ')}] are not exported by '${DIRECT_BRIDGE_SPECIFIERS['next/font/google']}'; replace with CSS font-family or add the font export to packages/start-bridge/src/next/font-google.ts`,
      };
    }
  }

  if (Object.hasOwn(DIRECT_BRIDGE_SPECIFIERS, normalized)) {
    return { replacement: DIRECT_BRIDGE_SPECIFIERS[normalized] };
  }

  return {
    error: `${file}:${line}: unsupported Next specifier '${rawSpecifier}' has no ${BRIDGE_PACKAGE} export; replace or remove it before flipping`,
  };
}

function collectStringTargets(ast) {
  const targets = [];
  walkAst(ast, (node) => {
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source?.type === 'StringLiteral'
    ) {
      targets.push({ literal: node.source, parentNode: node });
      return;
    }

    if (
      node.type === 'CallExpression' &&
      node.arguments.length > 0 &&
      node.arguments[0]?.type === 'StringLiteral'
    ) {
      const callee = node.callee;
      const isDynamicImport = callee.type === 'Import';
      const isRequire =
        callee.type === 'Identifier' && callee.name === 'require';
      const isVitestMock =
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.object.type === 'Identifier' &&
        callee.object.name === 'vi' &&
        callee.property.type === 'Identifier' &&
        VITEST_MODULE_CALLS.has(callee.property.name);
      if (isDynamicImport || isRequire || isVitestMock) {
        targets.push({ literal: node.arguments[0], parentNode: null });
      }
    }
  });
  return targets;
}

export function rewriteSource(source, { file = '<memory>', hasOgPin = false }) {
  const ast = parse(source, {
    sourceType: 'unambiguous',
    plugins: ['typescript', 'jsx', 'decorators-legacy'],
    errorRecovery: false,
  });

  const edits = [];
  const errors = [];
  const seenOffsets = new Set();

  for (const { literal, parentNode } of collectStringTargets(ast)) {
    if (!isNextSpecifier(literal.value)) continue;
    if (seenOffsets.has(literal.start)) continue;
    seenOffsets.add(literal.start);

    const line = literal.loc?.start.line ?? 1;
    const outcome = resolveReplacement({
      rawSpecifier: literal.value,
      parentNode,
      hasOgPin,
      file,
      line,
    });
    if (outcome.error) {
      errors.push(outcome.error);
      continue;
    }
    const quote = source[literal.start] === '"' ? '"' : "'";
    edits.push({
      start: literal.start,
      end: literal.end,
      from: literal.value,
      to: outcome.replacement,
      text: `${quote}${outcome.replacement}${quote}`,
      line,
    });
  }

  if (errors.length > 0 || edits.length === 0) {
    return { changed: false, output: source, edits, errors };
  }

  let output = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    output = `${output.slice(0, edit.start)}${edit.text}${output.slice(edit.end)}`;
  }
  return { changed: output !== source, output, edits, errors };
}

export function assertTargetAllowed(
  targetRoot,
  { repoRoot = REPO_ROOT, allowWebOrSharedPackage = false } = {}
) {
  if (allowWebOrSharedPackage) return;
  const resolvedTarget = path.resolve(targetRoot);
  const resolvedRepo = path.resolve(repoRoot);
  const rel = path
    .relative(resolvedRepo, resolvedTarget)
    .split(path.sep)
    .join('/');
  const isProtectedWeb = rel === 'apps/web' || rel.startsWith('apps/web/');
  const isSharedPackage = rel === 'packages' || rel.startsWith('packages/');
  if (isProtectedWeb || isSharedPackage) {
    throw new Error(
      `Refusing to rewrite '${rel}': ${BRIDGE_PACKAGE}/next/* imports @tanstack/react-start, which breaks apps/web vinext builds until Web leaves vinext. Pass --allow-web-or-shared-package only after Web retires vinext.`
    );
  }
}

export function rewriteAppNextImports(
  appRoot,
  {
    write = false,
    allowWebOrSharedPackage = false,
    repoRoot = REPO_ROOT,
    fsImpl = fs,
  } = {}
) {
  const resolvedRoot = path.resolve(appRoot);
  if (!fsImpl.existsSync(resolvedRoot)) {
    throw new Error(`Target directory does not exist: ${resolvedRoot}`);
  }
  assertTargetAllowed(resolvedRoot, { repoRoot, allowWebOrSharedPackage });
  const hasOgPin = hasOgDependency(resolvedRoot, fsImpl);
  const files = walkSourceFiles(resolvedRoot, resolvedRoot, fsImpl);
  const updates = [];
  const errors = [];

  for (const rel of files) {
    const fullPath = path.join(resolvedRoot, rel);
    const source = fsImpl.readFileSync(fullPath, 'utf8');
    if (!source.includes('next')) continue;
    const result = rewriteSource(source, { file: rel, hasOgPin });
    errors.push(...result.errors);
    if (result.changed) {
      updates.push({
        file: rel,
        fullPath,
        edits: result.edits,
        output: result.output,
      });
    }
  }

  // Atomic fail-closed: never mutate files when any unsupported specifier exists.
  if (write && errors.length === 0) {
    for (const update of updates) {
      fsImpl.writeFileSync(update.fullPath, update.output, 'utf8');
    }
  }

  return {
    appRoot: resolvedRoot,
    filesScanned: files.length,
    updates,
    errors,
    wrote: write && errors.length === 0,
  };
}

function resolveTargetArg(targetArg) {
  if (!targetArg) {
    throw new Error(
      'Usage: node scripts/start-bridge-codemod/rewrite-next-imports.mjs <app-name|path> [--write|--check] [--allow-web-or-shared-package]'
    );
  }
  const asPath = path.resolve(process.cwd(), targetArg);
  if (fs.existsSync(asPath)) return asPath;
  const appPath = path.join(REPO_ROOT, 'apps', targetArg);
  if (fs.existsSync(appPath)) return appPath;
  throw new Error(`App or directory not found: ${targetArg}`);
}

function main(argv = process.argv.slice(2)) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const write = flags.has('--write');
  const check = flags.has('--check');
  const allowWebOrSharedPackage = flags.has('--allow-web-or-shared-package');
  if (write && check) {
    throw new Error('Cannot combine --write and --check');
  }
  const target = resolveTargetArg(positional[0]);
  const result = rewriteAppNextImports(target, {
    write,
    allowWebOrSharedPackage,
  });

  if (result.errors.length > 0) {
    console.error(
      `Found ${result.errors.length} unsupported Next import(s); no files were modified:`
    );
    for (const error of result.errors) console.error(`- ${error}`);
    return 1;
  }

  const totalEdits = result.updates.reduce(
    (sum, update) => sum + update.edits.length,
    0
  );
  if (check && result.updates.length > 0) {
    console.error(
      `Found ${totalEdits} rewritable Next import(s) across ${result.updates.length} file(s). Re-run with --write.`
    );
    for (const update of result.updates) {
      console.error(`- ${update.file} (${update.edits.length})`);
    }
    return 1;
  }

  const verb = write ? 'Rewrote' : 'Would rewrite';
  console.log(
    `${verb} ${totalEdits} Next import(s) across ${result.updates.length} file(s) (${result.filesScanned} scanned).`
  );
  return 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
