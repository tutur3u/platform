// Tests under scripts/ that name a changed file. A test can pin a workflow,
// script or config without being its sibling, so editing the named file has to
// run it.

const fs = require('node:fs');
const path = require('node:path');
const { isPausedPath, workspaceOf } = require('./plan-paths.js');
const { assertSafePaths } = require('./workspaces.js');
const { discoverScriptTests } = require('../run-script-tests.js');

// File names that many directories repeat. A bare mention does not say which
// file is meant, so these also need their parent directory.
const REPEATED_NAMES = new Set([
  '.env.example',
  '.gitignore',
  'AGENTS.md',
  'Dockerfile',
  'README.md',
  'SKILL.md',
  'action.yaml',
  'action.yml',
  'config.json',
  'config.ts',
  'constants.ts',
  'en.json',
  'index.cjs',
  'index.html',
  'index.js',
  'index.mjs',
  'index.ts',
  'index.tsx',
  'layout.tsx',
  'loading.tsx',
  'main.ts',
  'next.config.ts',
  'package.json',
  'page.tsx',
  'proxy.ts',
  'route.ts',
  'route.tsx',
  'server.ts',
  'tsconfig.json',
  'turbo.json',
  'types.ts',
  'utils.ts',
  'vi.json',
  'vite.config.ts',
  'vitest.config.mts',
  'vitest.config.ts',
  'worker.ts',
]);
const MODULE_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;
const RELATIVE_LITERAL = /(['"`])(\.{1,2}(?:\/[^'"`\n$]*)?)\1/g;

// The strings a test would write to name `file`.
function namesOf(file) {
  const name = path.posix.basename(file);
  const nested = file.includes('/');
  const names = nested ? [file] : [];
  if (!REPEATED_NAMES.has(name)) names.push(name);
  else if (nested) {
    names.push(`${path.posix.basename(path.posix.dirname(file))}/${name}`);
  }
  return names;
}

// The paths a relative import or URL may resolve to when it means `file`.
function targetsOf(file) {
  if (!MODULE_EXTENSION.test(file)) return [file];
  const stem = file.replace(MODULE_EXTENSION, '');
  return path.posix.basename(stem) === 'index'
    ? [file, stem, path.posix.dirname(file)]
    : [file, stem];
}

// `needle` as a whole name: `plan.js` is not part of `ci-plan.js` or `plan.json`.
function mentions(source, needle) {
  for (
    let at = source.indexOf(needle);
    at !== -1;
    at = source.indexOf(needle, at + 1)
  ) {
    const before = source[at - 1] ?? '';
    const after = source.slice(at + needle.length, at + needle.length + 2);
    if (!/[\w.-]/.test(before) && !/^(?:[\w-]|\.\w)/.test(after)) return true;
  }
  return false;
}

function pins(source, testFile, names, targets, workspace) {
  // path.join('.github', 'workflows', 'x.yaml') reads as one path.
  const joined = source.replace(/['"`]\s*,\s*['"`]/g, '/');
  if (names.some((name) => mentions(joined, name))) return true;
  const directory = path.posix.dirname(testFile);
  for (const [, , specifier] of source.matchAll(RELATIVE_LITERAL)) {
    if (
      targets.has(path.posix.join(directory, specifier)) ||
      (workspace && targets.has(path.posix.join(workspace, specifier)))
    )
      return true;
  }
  return false;
}

function listScriptTests(root, fsImpl) {
  if (!fsImpl.existsSync(path.join(root, 'scripts'))) return [];
  try {
    return discoverScriptTests({
      repoRoot: root,
      supplementalPaths: [],
      fsImpl,
    });
  } catch (error) {
    if (/returned zero files/.test(error.message)) return [];
    throw error;
  }
}

const MANIFEST = /(?:^|\/)(?:turbo|package)\.json$/;

// A script that loops over workspaces can construct the path with join()
// or a template instead of spelling out the workspace name.
function scansManifest(source, name, rootChanged) {
  if (!source.includes(name)) return false;
  if (source.includes('}/' + name)) return true;
  // A variable directory before the filename can range over workspaces.
  // Literal path segments are already handled by pins().
  const paths =
    /(?:join|resolve)\([^()]*\b\w+\s*,\s*['"`](package|turbo)\.json['"`]/g;
  for (const match of source.matchAll(paths))
    if (`${match[1]}.json` === name) return true;
  if (!rootChanged) return false;
  const reads =
    /\bread(?:FileSync|File|Json)\(\s*['"`](package|turbo)\.json['"`]/g;
  for (const match of source.matchAll(reads))
    if (`${match[1]}.json` === name) return true;
  return false;
}

function findManifestTests(files, { grep, readSource, exists }) {
  const manifests = files.filter(
    (file) => MANIFEST.test(file) && !isPausedPath(file)
  );
  if (!manifests.length || !grep) return [];
  const targets = new Set(manifests);
  const names = manifests.flatMap(namesOf);
  const basenames = [
    ...new Set(manifests.map((file) => path.posix.basename(file))),
  ];
  const matches = grep([
    'grep',
    '--untracked',
    '-I',
    '-F',
    '-l',
    '-z',
    ...basenames.flatMap((name) => ['-e', name]),
    '--',
    'apps/*.test.*',
    'apps/*.spec.*',
    'packages/*.test.*',
    'packages/*.spec.*',
  ]);
  const tests = matches.split('\0').filter((file) => {
    if (
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) ||
      isPausedPath(file) ||
      !exists(file)
    )
      return false;
    const workspace = workspaceOf(file);
    if (!workspace || workspace === 'apps/mobile') return false;
    const source = readSource(file);
    // Tests also use helpers relative to the workspace (Vitest's cwd),
    // e.g. read('turbo.json') and read('../../turbo.json').
    return (
      pins(source, file, names, targets, workspace) ||
      basenames.some(
        (name) =>
          (targets.has(`${workspace}/${name}`) && mentions(source, name)) ||
          (targets.has(name) && scansManifest(source, name, true))
      )
    );
  });
  assertSafePaths(tests);
  return tests;
}

function findPinningTests(root, changedFiles, fsImpl = fs) {
  if (!changedFiles.length) return [];
  const names = [...new Set(changedFiles.flatMap(namesOf))];
  const targets = new Set(changedFiles.flatMap(targetsOf));
  const manifests = [
    ...new Set(
      changedFiles
        .filter((file) => MANIFEST.test(file))
        .map((file) => path.posix.basename(file))
    ),
  ];
  return listScriptTests(root, fsImpl)
    .filter((file) => !/-built-worker\.test\.mjs$/.test(file))
    .filter((file) => {
      const source = fsImpl.readFileSync(path.join(root, file), 'utf8');
      return (
        pins(source, file, names, targets) ||
        manifests.some((name) => scansManifest(source, name, targets.has(name)))
      );
    });
}

module.exports = { REPEATED_NAMES, findPinningTests, findManifestTests };
