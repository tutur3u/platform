import { posix } from 'node:path';

const vitestConfig =
  /(^|\/)vitest(?:\.[^/]+)?\.(?:config|workspace)\.[cm]?[jt]sx?$/iu;
const literal = String.raw`['"][.\w@/-]+['"]`;
const declaration = new RegExp(
  String.raw`\bsetupFiles\s*:\s*(${literal}|\[\s*(?:${literal}\s*(?:,\s*${literal}\s*)*,?\s*)?\])\s*[,}]`,
  'u'
);

function setupPaths(config, contents) {
  // Restrict resolution to direct, literal declarations in a conventional
  // defineConfig object. Computed or inherited options use the workspace fence.
  if (
    !/\bexport default defineConfig\(\s*\{/u.test(contents) ||
    /\.\.\.|\/\*|\/\/|\x60|\brequire\s*\(|\bimport\s*\(|\bextends\s*:/u.test(
      contents
    ) ||
    [...contents.matchAll(/\bfrom\s*['"]([^'"]+)['"]/gu)].some(
      ([, module]) =>
        !['vitest/config', 'node:path', 'node:url'].includes(module)
    ) ||
    (contents.match(/setupFiles/gu) ?? []).length !== 1
  ) {
    return null;
  }
  const value = declaration.exec(contents)?.[1];
  if (!value) return null;
  const literals = [...value.matchAll(/(['"])([.\w@/-]+)\1/gu)].map(
    ([, , path]) => path
  );
  if (
    literals.length !== (value.match(/['"]/gu) ?? []).length / 2 ||
    literals.some((path) => !path.startsWith('.'))
  ) {
    return null;
  }
  const directory = posix.dirname(config);
  const workspace = /^(?:apps|packages)\/[^/]+\//u.exec(config)?.[0] ?? '';
  return literals.flatMap((path) =>
    [directory, workspace, ''].map((root) => posix.join(root, path))
  );
}

export function vitestReleaseInput(git, source) {
  const configs = git(['ls-tree', '-r', '-z', '--name-only', source])
    .split('\0')
    .filter((file) => vitestConfig.test(file));
  const paths = new Set();
  const workspaces = new Set();
  for (const config of configs) {
    const resolved = setupPaths(config, git(['show', `${source}:${config}`]));
    if (resolved) {
      for (const path of resolved) paths.add(path);
    } else {
      // A root config can reference any path. Its own changes already require
      // exact evidence. Unresolved package configs also fence that workspace.
      const workspace = /^(?:apps|packages)\/[^/]+\//u.exec(config)?.[0];
      if (workspace) workspaces.add(workspace);
    }
  }
  return (file) =>
    paths.has(file) ||
    [...paths].some(
      (path) => file.startsWith(path + '.') || file.startsWith(path + '/')
    ) ||
    [...workspaces].some((workspace) => file.startsWith(workspace));
}
