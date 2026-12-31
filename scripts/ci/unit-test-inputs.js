// Digests everything a unit test task of the allowed list may read. Two commits
// with the same digest give the task the same files, tools, command and
// environment. Each run on main also records what the task really read, and
// `undeclared` compares that record with this digest: see unit-test-record.js.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path').posix;
const { extraOf } = require('./unit-test-extra-inputs');

const format = 1;
const args = ['--maxWorkers=2', '--coverage'];

// Workspaces whose recorded reads were all inside their own folder, declared
// dependencies, `sharedFiles` and their extra inputs, without network. A place in this list is not
// enough to be reused: every single result needs its own complete record.
const allowed = [
  'apps/contacts',
  'apps/finance',
  'apps/inventory',
  'apps/mail',
  'apps/marketing',
  'apps/mobile-react-native',
  'apps/tasks',
  'apps/workspace',
  'packages/apis',
  'packages/cite',
  'packages/finance-core',
];
// Never reusable, whatever a record shows. Coordination, Lettin, Roadmap and
// the SDK contact other computers. Meet's checks gave different results for
// the same files.
const never = [
  'apps/coordination',
  'apps/lettin',
  'apps/meet',
  'apps/roadmap',
  'packages/sdk',
];

// Tracked files outside workspaces that count for every task. A task that opens
// any other one gets no stored result.
const sharedFiles = [
  /^(?:\.node-version|\.npmrc|bun\.lock|bunfig\.toml|package\.json|tsconfig\.json|turbo\.json|vitest\.config\.ts)$/,
  /^patches\//,
  /^\.github\/workflows\/turbo-unit-tests\.yaml$/,
  /^\.github\/actions\/(?:run-with-turbo-remote-cache|setup-bun-with-retry)\//,
  /^scripts\/(?:install-git-hooks|prune-dist|run-tsc-build|turbo-local|turbo-platform)\.js$/,
  /^scripts\/ci\/(?:run-test-shard|run-with-backoff|test-reads|unit-test-[\w-]+)\.(?:js|sh)$/,
  /^scripts\/ci\/refuse-outside-connections\.cjs$/,
];
const dependencyKinds = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const parents = ['apps', 'packages'];
const sha = (value) => createHash('sha256').update(value).digest('hex');
const git = (cwd, list, input) =>
  execFileSync('git', list, { cwd, input, maxBuffer: 1 << 28 });

function readTree(cwd, rev) {
  const files = new Map();
  const list = git(cwd, ['ls-tree', '-r', '-z', rev]).toString('utf8');
  for (const row of list.split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const [mode, , oid] = row.slice(0, tab).split(' ');
    files.set(row.slice(tab + 1), { mode, oid });
  }
  return files;
}

function readManifests(cwd, files) {
  const manifests = new Map();
  const wanted = [...files].filter(([file]) =>
    /^(?:apps|packages)\/[^/]+\/package\.json$/.test(file)
  );
  const input = wanted.map(([, { oid }]) => oid + '\n').join('');
  const data = git(cwd, ['cat-file', '--batch'], input);
  let offset = 0;
  for (const [file, { oid }] of wanted) {
    const end = data.indexOf(10, offset);
    const [id, type, size] = data.toString('utf8', offset, end).split(' ');
    if (id !== oid || type !== 'blob') throw new Error('Missing Git object');
    const next = end + 1 + Number(size);
    manifests.set(
      path.dirname(file),
      JSON.parse(data.toString('utf8', end + 1, next))
    );
    offset = next + 1;
  }
  return manifests;
}

function closure(dir, manifests, byName) {
  const found = new Set([dir]);
  for (const name of found)
    for (const kind of dependencyKinds)
      for (const [target, version] of Object.entries(
        manifests.get(name)[kind] ?? {}
      )) {
        if (byName.has(target)) found.add(byName.get(target));
        // A package file inside the workspace is one of its tracked files. Any
        // other local path would add files that are not followed.
        else if (
          /^(?:workspace|link|portal|file):|^\.\.?\//.test(version) &&
          !/^file:(?!\/)(?!.*\.\.).*\.tgz$/.test(version)
        )
          throw new Error('Unknown dependency ' + target + ' of ' + name);
      }
  return found;
}

function assertToolchain(toolchain) {
  for (const key of ['node', 'bun', 'platform', 'arch', 'image'])
    if (!toolchain?.[key]) throw new Error('Unknown toolchain: ' + key);
}

// Maps each allowed workspace to its name, digest and closure. One that is
// missing, linked elsewhere or has an unknown dependency gets no digest.
function unitTestDigests({ cwd, rev = 'HEAD', toolchain, only = allowed }) {
  assertToolchain(toolchain);
  const files = readTree(cwd, rev);
  const manifests = readManifests(cwd, files);
  const byName = new Map();
  for (const [dir, { name }] of manifests) {
    if (byName.has(name)) throw new Error('Duplicate workspace name');
    byName.set(name, dir);
  }
  const line = (file) => {
    const { mode, oid } = files.get(file);
    return mode + ' ' + oid + ' ' + file + '\0';
  };
  const inWorkspace = new Map();
  const shared = [];
  // The names in these three folders count too, since tasks look around there.
  const names = new Set();
  for (const file of files.keys()) {
    const [top, second, ...rest] = file.split('/');
    names.add(second ? top + '/' : top);
    if (parents.includes(top) && second)
      names.add(top + '/' + second + (rest.length ? '/' : ''));
    const dir = top + '/' + second;
    if (manifests.has(dir)) {
      if (!inWorkspace.has(dir)) inWorkspace.set(dir, []);
      inWorkspace.get(dir).push(file);
    } else if (sharedFiles.some((rule) => rule.test(file))) shared.push(file);
  }
  const linked = (file) => !/^100/.test(files.get(file).mode);
  if (shared.some(linked)) throw new Error('Shared file is a link');
  const common = sha(
    JSON.stringify([
      format,
      ['node', 'bun', 'platform', 'arch', 'image'].map((key) => toolchain[key]),
      args,
      [...names].sort(),
      sha(shared.sort().map(line).join('')),
    ])
  );
  const each = new Map();
  const digestOf = (dir) => {
    if (!each.has(dir)) {
      const own = inWorkspace.get(dir);
      if (own.some(linked)) throw new Error('Link in ' + dir);
      each.set(dir, sha(own.sort().map(line).join('')));
    }
    return each.get(dir);
  };
  const children = childrenOf(files);
  // The declared files, and which names a lookup of them can find beside them.
  const digestExtra = ({ files: declared, folders, tried }) => {
    const list = [...declared].sort();
    const gone = list.find((file) => !files.has(file) || linked(file));
    if (gone) throw new Error('Declared file is missing: ' + gone);
    const found = [...folders]
      .sort()
      .map((folder) => [
        folder,
        [...children.get(folder)].filter((name) => tried(folder, name)).sort(),
      ]);
    return sha(JSON.stringify([list.map(line), found]));
  };
  const digests = new Map();
  const refused = new Map();
  for (const dir of only) {
    try {
      if (never.includes(dir)) throw new Error('Never reusable');
      const manifest = manifests.get(dir);
      if (!manifest?.scripts?.test) throw new Error('No test script');
      const dirs = closure(dir, manifests, byName);
      const list = [...dirs].sort().map((name) => [name, digestOf(name)]);
      const extra = extraOf(dir);
      digests.set(dir, {
        name: manifest.name,
        digest: sha(JSON.stringify([common, dir, list, digestExtra(extra)])),
        dirs,
        extra,
      });
    } catch (error) {
      refused.set(dir, error.message);
    }
  }
  return { digests, refused, files, names, shared: new Set(shared), children };
}

// Fixed by the runner image, which is part of the digest.
const system =
  /^\/(?:$|(?:bin|dev|etc|lib|lib64|opt|proc|run|sbin|selinux|snap|sys|usr|var\/lib)(?:\/|$))/;
// The setup steps before the tests put these in place.
const tools = /^\/home\/runner\/\.bun\//;
// A random token that Vitest makes once per machine for its own server.
const token = '/home/runner/.local/share/vitest/.vitest-secret-token';
const installed = /^(?:(?:apps|packages)\/[^/]+\/)?node_modules(?:\/|$)/;
// Folders in node_modules that tasks fill and an install does not.
const scratch =
  /(?:^|\/)node_modules\/(?:\.vite|\.vite-temp|\.vitest|\.vitest-cache|\.cache)(?:\/|$)/;
const builtHere =
  /^packages\/(?:types|supabase|masonry|internal-api|sdk)\/dist(?:\/|$)/;

// Returns why a recorded task may not be stored, or undefined if everything it
// read, listed or missed is part of its digest.
function undeclared(record, dir, state) {
  const { digests, files, names, shared, children: folders } = state;
  const { dirs, extra } = digests.get(dir);
  const made = new Set(record.wrote);
  const kinds = ['read', 'list', 'stat', 'missing', 'wrote', 'touched'];
  for (const kind of [...kinds, 'after', 'links', 'outside', 'network'])
    if (!Array.isArray(record[kind])) return 'incomplete record: ' + kind;
  if (!record.lines || !record.read.length) return 'empty record';
  if (record.unfinished) return 'unfinished calls';
  const [gap] = Object.keys(record.problems ?? { 'no problem list': 1 });
  if (gap) return 'recorder: ' + gap;
  if (record.links.length) return 'creates link ' + record.links[0];
  const strange = record.network.find(
    (item) =>
      !/^(?:opened AF_UNIX SOCK_\w+|socket \/var\/run\/nscd\/socket)$/.test(
        item
      )
  );
  if (strange) return 'network: ' + strange;
  for (const file of [...record.wrote, ...record.touched])
    if (files.has(file)) return 'changes ' + file;
  if (record.touched.length) return 'touches ' + record.touched[0];

  // Whether the digest would change if this missing path appeared: its first
  // missing name was looked up beside or on the way to a declared file.
  const besideExtra = (file) => {
    let up = '';
    for (const name of file.split('/')) {
      const next = up ? up + '/' + name : name;
      if (!files.has(next) && !folders.has(next))
        return extra.files.has(up) || extra.tried(up, name);
      up = next;
    }
    return false;
  };
  const covered = (file, kind) => {
    if (file === '.' || parents.includes(file)) return true;
    const [top, second] = file.split('/');
    if (top === '.git') return false;
    if (scratch.test(file)) return kind !== 'read' || made.has(file);
    if (installed.test(file)) return true;
    const workspace = top + '/' + second;
    if (dirs.has(workspace)) {
      if (files.has(file) || folders.has(file) || made.has(file)) return true;
      // Turbo keeps its own logs there. Their names say nothing about code.
      if (kind !== 'read' && file === workspace + '/.turbo') return true;
      // A name that is not tracked can only come from the setup build.
      return kind === 'missing' || builtHere.test(file);
    }
    if (shared.has(file)) return true;
    if (kind === 'missing' ? besideExtra(file) : extra.files.has(file))
      return kind !== 'list';
    if (kind === 'stat' && extra.folders.has(file)) return true;
    // Node checks the folders above the file that every test process loads.
    if (kind === 'stat' && file === 'scripts/ci')
      return shared.has(file + '/refuse-outside-connections.cjs');
    // The digest holds the names in the root, `apps` and `packages`, so it
    // changes when one of them, or the first missing part of a path, appears.
    const has = (name) => names.has(name) || names.has(name + '/');
    if (kind === 'stat') return has(file);
    if (kind !== 'missing') return false;
    return parents.includes(top) ? !has(workspace) : !has(top);
  };
  for (const kind of ['read', 'list', 'stat', 'missing'])
    for (const file of record[kind])
      if (!covered(file, kind)) return kind + ' ' + file;

  const madeOutside = new Set();
  for (const item of record.outside)
    if (item.startsWith('wrote ')) madeOutside.add(item.slice(6));
  for (const item of record.outside) {
    const [, kind, file] = /^(\w+) (.*)$/s.exec(item) ?? [];
    if (!file) return 'unknown entry outside the checkout';
    if (kind === 'wrote' || file === '/dev/null' || file === token) continue;
    if (kind === 'touched') {
      if (!madeOutside.has(file)) return 'touches ' + file;
      continue;
    }
    if (kind === 'missing' || kind === 'stat') continue;
    if (!system.test(file) && !tools.test(file) && !madeOutside.has(file))
      return kind + ' ' + file;
  }
}

// Maps each tracked folder to the names directly inside it.
function childrenOf(files) {
  const children = new Map();
  for (const file of files.keys())
    for (let child = file, up; (up = path.dirname(child)) !== '.'; child = up) {
      const known = children.has(up);
      if (!known) children.set(up, new Set());
      children.get(up).add(path.basename(child));
      if (known) break;
    }
  return children;
}

module.exports = { unitTestDigests, undeclared, allowed, never, args };
