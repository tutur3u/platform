import { posix } from 'node:path';

const vitestConfig =
  /(^|\/)vitest(?:\.[^/]+)?\.(?:config|workspace)\.[cm]?[jt]sx?$/iu;
const literal = String.raw`['"][.\w@/-]+['"]`;
const setupValue = String.raw`(?:${literal}|\[\s*(?:${literal}\s*(?:,\s*${literal}\s*)*,?\s*)?\])`;
const knownImports = [
  String.raw`defineConfig\s*\}\s+from\s+['"]vitest/config['"]`,
  String.raw`dirname,\s*join\s*\}\s+from\s+['"]node:path['"]`,
  String.raw`fileURLToPath\s*\}\s+from\s+['"]node:url['"]`,
].join('|');
const imports = String.raw`(?:import\s+\{\s*(?:${knownImports});?\s*)+`;
const rootDeclaration = String.raw`(?:const\s+root\s*=\s*dirname\(fileURLToPath\(import\.meta\.url\)\);?\s*)?`;
const configRoot = String.raw`(?:root\s*,\s*)?(?:tsconfig\s*:\s*join\(root,\s*${literal}\)\s*,\s*)?`;
const runnerOption = String.raw`(?:pool\s*:\s*['"]threads['"]|(?:maxWorkers|minWorkers)\s*:\s*[0-9]+)`;
const testOptions = String.raw`setupFiles\s*:\s*(${setupValue})(?:\s*,\s*${runnerOption})*\s*,?`;
const staticConfig = new RegExp(
  String.raw`^\s*${imports}${rootDeclaration}export\s+default\s+defineConfig\(\s*\{\s*${configRoot}test\s*:\s*\{\s*${testOptions}\s*\}\s*,?\s*\}\s*\);?\s*$`,
  'u'
);

function setupPaths(config, contents) {
  // Only admit direct literal lists when the complete config has no other
  // code capable of importing, deriving or mutating runner setup.
  const value = staticConfig.exec(contents)?.[1];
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
  let bounded = true;
  for (const config of configs) {
    const resolved = setupPaths(config, git(['show', `${source}:${config}`]));
    if (!resolved) {
      bounded = false;
      continue;
    }
    for (const path of resolved) paths.add(path);
  }
  return {
    bounded,
    matches: (file) =>
      paths.has(file) ||
      [...paths].some(
        (path) => file.startsWith(path + '.') || file.startsWith(path + '/')
      ),
  };
}
