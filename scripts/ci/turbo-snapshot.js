const fs = require('node:fs');
const path = require('node:path');
const { createHash, sign, verify } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { safeArchive } = require('./turbo-snapshot-archive');

const entry = /^([0-9a-f]{16})(\.tar\.zst|-meta\.json|-manifest\.json)$/;
const MiB = 1024 * 1024;
// A signed result is reusable for this long, and only beside the same scripts,
// database and root configuration that produced it.
const lifetimeMs = 72 * 60 * 60 * 1000;
// Tolerated clock difference between the signing and the restoring runner.
const skewMs = 5 * 60 * 1000;

// Workspace sources are inputs of Turbo's own task hashes. Tasks also read files
// outside their workspace, which those hashes do not cover.
function codeDigest(cwd = process.cwd()) {
  const list = (...args) =>
    execFileSync('git', ['ls-tree', 'HEAD', ...args], {
      cwd,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((line) => line && !/\t(apps|packages)$/.test(line));
  return createHash('sha256')
    .update(
      [
        ...list(),
        ...list(
          'apps/database',
          'apps/mobile/lib/core/feature_flags/mobile_flag.dart'
        ),
      ].join('\n')
    )
    .digest('hex');
}

// A test reading files directly can bypass the workspace dependency graph.
// On a different source tree, only reuse identifiable tests without such reads.
function filesystemTests(cwd = process.cwd()) {
  const result = spawnSync(
    'git',
    [
      'grep',
      '-l',
      '-E',
      'node:fs|readFile|readDir|readdir|existsSync|globSync|Bun[.]file|from .fs',
      'HEAD',
      '--',
      '*.ts',
      '*.tsx',
      '*.js',
      '*.jsx',
      '*.mjs',
      '*.cjs',
      '*.mts',
      '*.cts',
    ],
    { cwd, encoding: 'utf8', maxBuffer: 8 * MiB }
  );
  if (![0, 1].includes(result.status))
    throw new Error('Cannot classify test inputs');
  const workspaces = new Set();
  for (const line of result.stdout.split('\n')) {
    const match =
      /^HEAD:((?:apps|packages)\/[^/]+)\/.*(?:[.]test[.]|[.]spec[.]|__tests__\/|tests?\/)/.exec(
        line
      );
    if (match) workspaces.add(match[1]);
  }
  return workspaces;
}

function treeId() {
  return execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
    encoding: 'utf8',
  }).trim();
}

function policy(env, event) {
  const {
    GITHUB_REF: ref,
    GITHUB_EVENT_NAME: name,
    GITHUB_REPOSITORY: repo,
  } = env;
  const pr = event.pull_request;
  if (
    repo !== 'tutur3u/platform' ||
    event.repository?.full_name !== repo ||
    ![env.GITHUB_ACTOR, env.GITHUB_TRIGGERING_ACTOR].every(
      (actor) => actor && actor.toLowerCase() !== 'dependabot[bot]'
    )
  )
    return null;
  if (
    ['push', 'workflow_dispatch'].includes(name) &&
    ref === 'refs/heads/main' &&
    env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA &&
    /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '')
  )
    return 'main';
  if (
    name === 'merge_group' &&
    event.merge_group?.base_ref === 'refs/heads/main' &&
    ref?.startsWith('refs/heads/gh-readonly-queue/main/') &&
    /^[0-9a-f]{40}$/.test(event.merge_group.base_sha ?? '')
  )
    return 'queue';
  if (
    name === 'pull_request' &&
    pr?.head?.repo?.full_name === repo &&
    pr.base?.repo?.full_name === repo &&
    pr.base.ref === 'main' &&
    Number.isSafeInteger(pr.number) &&
    ref === 'refs/pull/' + pr.number + '/merge' &&
    pr.user?.login &&
    pr.user.login.toLowerCase() !== 'dependabot[bot]'
  )
    return 'pr-' + pr.number;
  return null;
}

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function budget(scope) {
  return (scope === 'main' ? 64 : 16) * MiB;
}

// Re-signing inherited results would extend their original lifetime.
function pack({
  source,
  target,
  family,
  scope,
  key,
  stageOnly = false,
  inherited = new Set(),
  limit = budget(scope),
  code,
  tree,
  now = Date.now(),
}) {
  const groups = new Map();
  for (const name of fs.readdirSync(source)) {
    const hash = entry.exec(name)?.[1];
    if (!hash || inherited.has(hash)) continue;
    const stat = fs.lstatSync(path.join(source, name));
    if (!stat.isFile()) continue;
    const group = groups.get(hash) ?? { hash, files: [], bytes: 0, time: 0 };
    group.files.push(name);
    group.bytes += stat.size;
    group.time = Math.max(group.time, stat.mtimeMs);
    groups.set(hash, group);
  }
  const files = {};
  let changed = false;
  for (const { hash, files: names, bytes } of [...groups.values()].sort(
    (a, b) => b.time - a.time
  )) {
    if (
      bytes > limit ||
      !names.includes(hash + '.tar.zst') ||
      !names.includes(hash + '-meta.json') ||
      (!stageOnly && !safeArchive(path.join(source, hash + '.tar.zst')))
    )
      continue;
    changed = true;
    limit -= bytes;
    for (const name of names) {
      const dest = path.join(target, name);
      fs.copyFileSync(
        path.join(source, name),
        dest,
        fs.constants.COPYFILE_EXCL
      );
      files[name] = digest(dest);
    }
  }
  if (!changed) return false;
  if (stageOnly) return true;
  if (!code) throw new Error('Missing code digest');
  const body = JSON.stringify({
    version: 2,
    tree,
    scope,
    family,
    code,
    expires: now + lifetimeMs,
    files,
  });
  const signature =
    scope === 'main'
      ? sign(null, Buffer.from(body), key).toString('base64')
      : null;
  fs.writeFileSync(
    path.join(target, 'index.json'),
    JSON.stringify({ body, signature }),
    { flag: 'wx' }
  );
  return true;
}

function restore({
  source,
  target,
  family,
  scope,
  publicKey,
  skip = new Set(),
  code,
  tree,
  now = Date.now(),
}) {
  const index = path.join(source, 'index.json');
  const stat = fs.lstatSync(index);
  if (!stat.isFile() || stat.size > MiB)
    throw new Error('Invalid snapshot index');
  const { body, signature } = JSON.parse(fs.readFileSync(index, 'utf8'));
  if (
    scope === 'main' &&
    !verify(
      null,
      Buffer.from(body),
      publicKey,
      Buffer.from(signature, 'base64')
    )
  )
    throw new Error('Invalid snapshot signature');
  const manifest = JSON.parse(body);
  if (
    manifest.scope !== scope ||
    manifest.family !== family ||
    manifest.version !== 2
  )
    throw new Error('Snapshot scope mismatch');
  if (
    !(manifest.expires > now && manifest.expires <= now + lifetimeMs + skewMs)
  )
    throw new Error('Expired snapshot');
  if (code !== undefined && manifest.code !== code)
    throw new Error('Snapshot code mismatch');
  let remaining = budget(scope);
  const hashes = new Set();
  for (const [name, expected] of Object.entries(manifest.files)) {
    const hash = entry.exec(name)?.[1];
    if (!hash) throw new Error('Unexpected snapshot path');
    const file = path.join(source, name);
    const info = fs.lstatSync(file);
    remaining -= info.size;
    if (!info.isFile() || remaining < 0 || digest(file) !== expected)
      throw new Error('Invalid snapshot entry');
    hashes.add(hash);
  }
  const restricted =
    tree && tree !== manifest.tree && family.startsWith('unit-tests-')
      ? filesystemTests()
      : null;
  for (const hash of hashes) {
    const members = restricted ? [] : undefined;
    if (
      !manifest.files[hash + '.tar.zst'] ||
      !manifest.files[hash + '-meta.json'] ||
      !safeArchive(path.join(source, hash + '.tar.zst'), undefined, members)
    )
      throw new Error('Incomplete snapshot');
    if (restricted) {
      const logs = members.filter((name) =>
        name.endsWith('/.turbo/turbo-test.log')
      );
      const workspace =
        logs.length === 1 &&
        /^((?:apps|packages)\/[^/]+)\/[.]turbo\/turbo-test[.]log$/.exec(
          logs[0]
        )?.[1];
      if (!workspace || restricted.has(workspace)) hashes.delete(hash);
    }
  }
  install(
    source,
    target,
    Object.keys(manifest.files).filter((name) => hashes.has(name.slice(0, 16))),
    skip
  );
  return hashes;
}

// Assemble the whole cache beside the target and switch over once, so that a
// failed copy leaves the target as it was.
function install(source, target, names, skip) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staged = fs.mkdtempSync(target + '-staged-');
  try {
    if (fs.existsSync(target))
      fs.cpSync(target, staged, { recursive: true, preserveTimestamps: true });
    for (const name of names) {
      if (!skip.has(name.slice(0, 16)))
        fs.copyFileSync(
          path.join(source, name),
          path.join(staged, name),
          fs.constants.COPYFILE_EXCL
        );
    }
    replaceDirectory(staged, target);
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
  }
}

function replaceDirectory(staged, target) {
  if (!fs.existsSync(target)) return fs.renameSync(staged, target);
  // Linux CI can exchange nonempty directories in one atomic operation.
  // If the filesystem lacks support, leave the original directory intact.
  execFileSync('python3', [
    '-c',
    `
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
if libc.renameat2(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), 2):
    error = ctypes.get_errno()
    raise OSError(error, os.strerror(error))
`,
    staged,
    target,
  ]);
}

module.exports = { policy, pack, restore, codeDigest, replaceDirectory };

function run(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const scope = policy(env, event);
  const family = env.SNAPSHOT_FAMILY;
  if (
    !scope ||
    !/^(type-check|unit-tests-[0-3]|app-(?:web|learn|admin|mail|contacts|tasks))$/.test(
      family
    ) ||
    !env.SNAPSHOT_PUBLIC_KEY
  )
    return;
  const output = (name, value) =>
    fs.appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n');
  const dir = (area) => path.join('.turbo', 'snapshot-' + area);
  const local = path.join('.turbo', 'cache');
  const receipt = path.join(
    env.RUNNER_TEMP,
    'turbo-restored-' +
      env.GITHUB_RUN_ID +
      '-' +
      env.GITHUB_RUN_ATTEMPT +
      '-' +
      family +
      '.json'
  );
  const publicKey = env.SNAPSHOT_PUBLIC_KEY;
  switch (env.SNAPSHOT_PHASE) {
    case 'plan':
      output('scope', scope);
      output(
        'base',
        scope === 'main'
          ? env.GITHUB_SHA
          : scope === 'queue'
            ? event.merge_group.base_sha
            : event.pull_request.base.sha
      );
      break;
    case 'restore': {
      const bundle = path.join('.turbo', 'incoming', 'snapshot.json');
      if (fs.existsSync(bundle)) {
        const { decode, maxBytes } = require('./turbo-snapshot-transfer');
        try {
          if (fs.lstatSync(bundle).size <= maxBytes) {
            const data = fs.readFileSync(bundle);
            decode(
              data,
              JSON.parse(data).index.signature,
              dir('main'),
              family,
              publicKey
            );
          }
        } catch {
          console.warn('Ignoring unusable main baseline');
        }
      }
      const main = new Set();
      const all = new Set();
      for (const area of scope.startsWith('pr-') ? ['main', scope] : ['main']) {
        if (!fs.existsSync(path.join(dir(area), 'index.json'))) continue;
        try {
          const result = restore({
            source: dir(area),
            target: local,
            family,
            scope: area,
            publicKey,
            skip: main,
            code: codeDigest(),
            tree: treeId(),
          });
          for (const hash of result) {
            if (area === 'main') main.add(hash);
            all.add(hash);
          }
        } catch {
          console.warn('Ignoring unusable Turbo snapshot for ' + area);
        }
      }
      fs.writeFileSync(
        receipt,
        JSON.stringify({ main: [...main], all: [...all] }),
        { flag: 'wx' }
      );
      console.log(
        'Restored ' + all.size + ' Turbo entries. Task hashes determine reuse.'
      );
      break;
    }
    case 'publish': {
      if (scope !== 'main' || !env.SNAPSHOT_SIGNING_KEY) return;
      const source = path.join('.turbo', 'candidate-' + family);
      const target = dir('main');
      fs.mkdirSync(target, { recursive: true });
      if (
        !pack({
          source,
          target,
          family,
          scope,
          key: env.SNAPSHOT_SIGNING_KEY,
          code: codeDigest(),
          tree: treeId(),
        })
      )
        return;
      const { body, signature } = JSON.parse(
        fs.readFileSync(path.join(target, 'index.json'), 'utf8')
      );
      if (
        !verify(
          null,
          Buffer.from(body),
          publicKey,
          Buffer.from(signature, 'base64')
        )
      )
        return;
      const { encode } = require('./turbo-snapshot-transfer');
      fs.writeFileSync(path.join(target, 'snapshot.json'), encode(target).body);
      output('ready', 'true');
      break;
    }
    case 'save': {
      if (scope === 'queue') return;
      const saved = JSON.parse(fs.readFileSync(receipt, 'utf8'));
      const previous = new Set(saved.all);
      if (
        !fs
          .readdirSync(local)
          .some(
            (name) =>
              name.endsWith('.tar.zst') && !previous.has(name.slice(0, 16))
          )
      )
        return;
      const target = fs.mkdtempSync(path.join('.turbo', 'pack-'));
      if (
        !pack({
          source: local,
          target,
          family,
          scope,
          stageOnly: scope === 'main',
          tree: treeId(),
          code: scope === 'main' ? undefined : codeDigest(),
          inherited: previous,
        })
      )
        return;
      fs.rmSync(dir(scope), { recursive: true, force: true });
      fs.renameSync(target, dir(scope));
      output('ready', 'true');
      break;
    }
    default:
      throw new Error('Unknown snapshot phase');
  }
}

async function fetchBaseline(env) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!policy(env, event)) return;
  const { download } = require('./turbo-snapshot-artifact');
  await download(env, path.join('.turbo', 'snapshot-main'));
}

if (require.main === module) {
  Promise.resolve()
    .then(() =>
      process.env.SNAPSHOT_PHASE === 'fetch'
        ? fetchBaseline(process.env)
        : run(process.env)
    )
    .catch(() =>
      console.warn('Turbo snapshot unavailable. Continuing with local tasks.')
    );
}
