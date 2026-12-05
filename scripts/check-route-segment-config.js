#!/usr/bin/env node

/**
 * Every Next app enables `cacheComponents`, which rejects the `dynamic`,
 * `revalidate` and `fetchCache` route segment configs at build time. This
 * guard finds them before the build so the failure surfaces in seconds. Opt
 * an authed page or Supabase-backed GET handler into request-time rendering
 * with `await connection()` from `next/server` instead.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { parse } = require('@babel/parser');
const { readGitTree } = require('./check-changed/committed-tree.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_FILE =
  /^(apps\/[^/]+)\/(?:src\/)?app\/(?:.*\/)?(?:page|layout|route|default)\.[cm]?[jt]sx?$/;
const NEXT_CONFIG = /^(apps\/[^/]+)\/next\.config\.[cm]?[jt]s$/;
const PAUSED = /^apps\/(?:backend|tanstack-web)\//;
const SEGMENT_CONFIGS = new Set(['dynamic', 'revalidate', 'fetchCache']);

function isScannedFile(file) {
  return APP_FILE.test(file) && !PAUSED.test(file);
}

function bindingIdentifiers(node) {
  switch (node.type) {
    case 'Identifier':
      return [node];
    case 'ObjectPattern':
      return node.properties.flatMap((part) =>
        bindingIdentifiers(
          part.type === 'RestElement' ? part.argument : part.value
        )
      );
    case 'ArrayPattern':
      return node.elements.filter(Boolean).flatMap(bindingIdentifiers);
    case 'AssignmentPattern':
      return bindingIdentifiers(node.left);
    case 'RestElement':
      return bindingIdentifiers(node.argument);
    default:
      return [];
  }
}

function inspectExports(source, file) {
  const configs = [];
  const starExports = [];
  if (!/\b(?:dynamic|revalidate|fetchCache)\b|export\s*\*|\\u/.test(source))
    return { configs, starExports };
  const ast = parse(source, {
    sourceType: 'module',
    errorRecovery: true,
    plugins: ['typescript', ...(!/\.[cm]?ts$/.test(file) ? ['jsx'] : [])],
  });
  const add = (node) => {
    const name = node?.name ?? node?.value;
    if (SEGMENT_CONFIGS.has(name))
      configs.push({ line: node.loc.start.line, name });
  };
  for (const statement of ast.program.body) {
    if (statement.exportKind === 'type') continue;
    if (statement.type === 'ExportAllDeclaration') {
      starExports.push({
        specifier: statement.source.value,
        line: statement.loc.start.line,
      });
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const { declaration, specifiers } = statement;
    if (declaration?.type === 'VariableDeclaration') {
      for (const variable of declaration.declarations) {
        bindingIdentifiers(variable.id).forEach(add);
      }
    } else {
      add(declaration?.id);
    }
    for (const specifier of specifiers) {
      if (specifier.exportKind !== 'type') add(specifier.exported);
    }
  }
  return { configs, starExports };
}

function findSegmentConfigs(source, file = 'page.tsx') {
  return inspectExports(source, file).configs;
}

function resolveStar(file, specifier, files) {
  if (!/^\.\.?\//.test(specifier)) return null;
  const target = path.posix.join(path.posix.dirname(file), specifier);
  const stem = target.replace(/\.[cm]?js$/, '');
  const extensions = [
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mts',
    '.mjs',
    '.cts',
    '.cjs',
  ];
  return (
    [
      target,
      ...extensions.map((extension) => stem + extension),
      ...extensions.map((extension) => `${target}/index${extension}`),
    ].find((candidate) => files.has(candidate)) ?? null
  );
}

function trackedFiles(rootDir) {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'apps'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  )
    .split('\0')
    .filter(Boolean);
}

function workingText(rootDir, file) {
  try {
    return fs.readFileSync(path.join(rootDir, file), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

function scanRouteSegmentConfigs({
  rootDir = ROOT_DIR,
  commit,
  snapshot = commit ? readGitTree(rootDir, commit) : null,
  files = snapshot?.files ?? trackedFiles(rootDir),
  readText = snapshot?.readText ?? ((file) => workingText(rootDir, file)),
} = {}) {
  const violations = [];
  const available = new Set(files);
  const nextApps = new Set(
    files.map((file) => NEXT_CONFIG.exec(file)?.[1]).filter(Boolean)
  );
  const visited = new Set();

  function inspect(file, source) {
    if (source === null || visited.has(file)) return;
    visited.add(file);
    const { configs, starExports } = inspectExports(source, file);
    for (const hit of configs) violations.push({ file, ...hit });
    for (const { specifier, line } of starExports) {
      const target = resolveStar(file, specifier, available);
      const source = target ? readText(target) : null;
      if (source === null) {
        violations.push({ file, line, name: '*', specifier });
      } else {
        inspect(target, source);
      }
    }
  }

  const routes = [...available]
    .filter(
      (file) => isScannedFile(file) && nextApps.has(APP_FILE.exec(file)[1])
    )
    .sort();
  const sources =
    snapshot && readText === snapshot.readText
      ? snapshot.readTextFiles(routes)
      : routes.map((file) => [file, readText(file)]);
  for (const [file, source] of sources) inspect(file, source);
  return violations;
}

function main(args) {
  const { values } = parseArgs({
    args,
    options: { commit: { type: 'string', multiple: true } },
  });
  let failed = false;
  for (const commit of values.commit ?? [undefined]) {
    const violations = scanRouteSegmentConfigs({ commit });
    if (!violations.length) continue;
    failed = true;
    console.error(
      `Check Next route segment exports in ${commit ?? 'the working tree'}. Use await connection() from next/server for request-time rendering:\n${violations
        .map(({ file, line, name, specifier }) =>
          specifier
            ? `  ${file}:${line} cannot verify export * from ${specifier}; name the segment exports explicitly`
            : `  ${file}:${line} ${name} is incompatible with cacheComponents`
        )
        .join('\n')}`
    );
  }
  if (!failed)
    console.log('No route segment configs that cacheComponents rejects');
  return failed ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  findSegmentConfigs,
  isScannedFile,
  scanRouteSegmentConfigs,
};
