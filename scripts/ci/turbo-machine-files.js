// Finds what a checkout holds beyond its commit. A machine digest describes the
// commit. A changed tracked file counts for the workspaces that could read it.
// Any other readable file stops all reuse, whoever might read it.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Workspaces whose `dist` the Type Check of main writes too: seven builds, and
// two checks that emit files nothing imports.
const builtByMain = new Set([
  'packages/agent-quota',
  'packages/devbox',
  'packages/editor',
  'packages/internal-api',
  'packages/masonry',
  'packages/sdk',
  'packages/supabase',
  'packages/types',
  'packages/utils',
]);
// Installed packages are fixed by bun.lock. `.turbo` holds Turbo's own state.
const skippedNames = ['node_modules', '.turbo'];
// Untracked folders of the root that no configuration or import points to.
const skippedRoots = new Set(['.local', '.worktrees', 'tmp']);
// Files that a check writes itself right before it compiles, by the start of its
// script. An old copy is replaced before anything reads it.
const rewritten = {
  '.cloudflare/types/index.d.ts': 'cf workers types && ',
  'src/routeTree.gen.ts': 'node scripts/generate-route-tree.cjs && ',
};
// What the compiler can load. `.d.ts` and its variants end the same way.
const readable = /\.(?:[cm]?[jt]sx?|json)$/;

// Hooks set GIT_DIR and GIT_INDEX_FILE, which would describe another state.
function gitEnv(env = process.env) {
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([name]) => !name.startsWith('GIT_'))
    ),
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitEnv(),
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function rows(text) {
  return text.split('\0').filter(Boolean);
}

function changedFiles(cwd) {
  const files = rows(
    git(cwd, [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=no',
      '--no-renames',
    ])
  ).map((row) => row.slice(3));
  // Git hides changes to files marked as unchanged or left out of a sparse
  // checkout, so their content is unknown.
  for (const row of rows(git(cwd, ['ls-files', '-v', '-z'])))
    if (!row.startsWith('H ')) files.push(row.slice(2));
  return files;
}

function isRewritten(cwd, parts) {
  const start = rewritten[parts.slice(2).join('/')];
  if (!start) return false;
  const manifest = path.join(cwd, parts[0], parts[1], 'package.json');
  if (!fs.existsSync(manifest)) return false;
  const { scripts } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  return Boolean(scripts?.['type-check']?.startsWith(start));
}

function addedFiles(cwd) {
  const list = git(cwd, [
    'ls-files',
    '--others',
    '-z',
    ...skippedNames.map((name) => '--exclude=' + name),
  ]);
  return rows(list).filter((file) => {
    const parts = file.split('/');
    if (parts.length > 1 && skippedRoots.has(parts[0])) return false;
    if (parts[2] === 'dist' && builtByMain.has(parts.slice(0, 2).join('/')))
      return false;
    if (isRewritten(cwd, parts)) return false;
    // A trailing slash marks a nested repository, which Git does not list.
    if (readable.test(file) || file.endsWith('/')) return true;
    return fs.lstatSync(path.join(cwd, file)).isSymbolicLink();
  });
}

// `doubt` says why nothing may be reused. Otherwise `dirs` holds the workspaces
// that differ from the commit.
function localState(cwd) {
  const dirs = new Set();
  const [added] = addedFiles(cwd);
  if (added) return { doubt: added + ' is not in the commit', dirs };
  for (const file of changedFiles(cwd)) {
    const parts = file.split('/');
    if (!['apps', 'packages'].includes(parts[0]) || parts.length < 3)
      return { doubt: file + ' differs from the commit', dirs };
    dirs.add(parts.slice(0, 2).join('/'));
  }
  return { dirs };
}

module.exports = { builtByMain, git, gitEnv, localState };
