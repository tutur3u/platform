const fs = require('node:fs');
const path = require('node:path');
const { createHash, sign, verify } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { safeArchive, maxExpanded } = require('./turbo-snapshot-archive');

const entry = /^([0-9a-f]{16})(\.tar\.zst|-meta\.json|-manifest\.json)$/;
const MiB = 1024 * 1024;
// Bump when the meaning of the signed body changes. Readers accept one version.
const version = 3;
// Written on main by the audit: the results that may be stored.
const strictTasks = path.join('.turbo', 'strict-tasks.json');
// A signed result is reusable for this long at most.
const lifetimeMs = 72 * 60 * 60 * 1000;
// Tolerated clock difference between the signing and the restoring runner.
const skewMs = 5 * 60 * 1000;

// Tasks may read outside their workspace through helpers or generated paths.
// Bind results to the complete tracked tree, including sparse checkouts. Only
// signed Type Check results may cross trees, through turbo-snapshot-strict.js.
function codeDigest(cwd = process.cwd()) {
  const tree = execFileSync('git', ['rev-parse', '--verify', 'HEAD^{tree}'], {
    cwd,
    encoding: 'utf8',
  }).trim();
  return createHash('sha256').update(tree).digest('hex');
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

// Read only the file we opened, even if its directory entry changes.
function readSnapshotFile(file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (!O_NOFOLLOW || !O_NONBLOCK) throw new Error('Unsupported snapshot host');
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit)
      throw new Error('Invalid snapshot file');
    const data = Buffer.alloc(stat.size);
    for (let offset = 0; offset < data.length;) {
      const n = fs.readSync(fd, data, offset, data.length - offset, null);
      if (!n) throw new Error('Truncated snapshot file');
      offset += n;
    }
    if (fs.fstatSync(fd).size !== data.length)
      throw new Error('Changed snapshot file');
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function budget(scope) {
  return (scope === 'main' ? 64 : 16) * MiB;
}

// Records which workspace and strict digest each stored Type Check hash has.
function taskRecord(tasks, hash) {
  const record = Object.hasOwn(tasks ?? {}, hash) ? tasks[hash] : undefined;
  return /^(?:apps|packages)\/[\w.-]+$/.test(record?.workspace) &&
    /^[0-9a-f]{64}$/.test(record?.digest)
    ? {
        workspace: record.workspace,
        digest: record.digest,
        // Signed for our own machines. Nothing in CI compares it.
        ...(/^v\d+-[0-9a-f]{64}$/.test(record.machine) && {
          machine: record.machine,
        }),
      }
    : undefined;
}

// Re-signing inherited results would extend their original lifetime.
// With `tasks`, only results that have a record are packed.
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
  origin,
  tasks,
  now = Date.now(),
}) {
  const groups = new Map();
  for (const name of fs.readdirSync(source)) {
    const hash = entry.exec(name)?.[1];
    if (!hash || inherited.has(hash)) continue;
    if (tasks && !taskRecord(tasks, hash)) continue;
    const stat = fs.lstatSync(path.join(source, name));
    if (!stat.isFile()) continue;
    const group = groups.get(hash) ?? { hash, files: [], bytes: 0, time: 0 };
    group.files.push(name);
    group.bytes += stat.size;
    group.time = Math.max(group.time, stat.mtimeMs);
    groups.set(hash, group);
  }
  const files = {};
  const records = {};
  const allowance = { remaining: maxExpanded };
  let changed = false;
  for (const { hash, files: names, bytes } of [...groups.values()].sort(
    (a, b) => b.time - a.time
  )) {
    if (
      bytes > limit ||
      !names.includes(hash + '.tar.zst') ||
      !names.includes(hash + '-meta.json') ||
      (!stageOnly &&
        !safeArchive(
          path.join(source, hash + '.tar.zst'),
          maxExpanded,
          allowance,
          tasks && taskRecord(tasks, hash).workspace
        ))
    )
      continue;
    changed = true;
    limit -= bytes;
    if (tasks) records[hash] = taskRecord(tasks, hash);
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
    version,
    scope,
    family,
    code,
    expires: now + lifetimeMs,
    // Names the main run, so that a store cannot pass one off as another.
    ...(origin && { run: origin.run, commit: origin.commit }),
    files,
    ...(tasks && { tasks: records }),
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

// `digests` maps the workspaces of this checkout to their strict digests. With
// it, entries whose record matches are installed and all others are ignored.
// Without it, the whole snapshot must come from an identical tree.
function restore({
  source,
  target,
  family,
  scope,
  publicKey,
  skip = new Set(),
  expandedLimit = maxExpanded,
  code,
  digests,
  now = Date.now(),
}) {
  const index = path.join(source, 'index.json');
  const { body, signature } = JSON.parse(
    readSnapshotFile(index, MiB).toString('utf8')
  );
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
    manifest.version !== version
  )
    throw new Error('Snapshot scope mismatch');
  if (
    !(manifest.expires > now && manifest.expires <= now + lifetimeMs + skewMs)
  )
    throw new Error('Expired snapshot');
  if (digests && (scope !== 'main' || family !== 'type-check'))
    throw new Error('Strict reuse is limited to signed Type Check results');
  if (!digests && (!code || manifest.code !== code))
    throw new Error('Snapshot code mismatch');
  let remaining = budget(scope);
  const allowance = { remaining: Math.min(maxExpanded, expandedLimit) };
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
  for (const hash of hashes) {
    if (
      !manifest.files[hash + '.tar.zst'] ||
      !manifest.files[hash + '-meta.json'] ||
      !safeArchive(path.join(source, hash + '.tar.zst'), maxExpanded, allowance)
    )
      throw new Error('Incomplete snapshot');
  }
  if (digests)
    for (const hash of hashes) {
      const record = taskRecord(manifest.tasks, hash);
      if (!record || digests.get(record.workspace)?.digest !== record.digest)
        hashes.delete(hash);
    }
  if (!hashes.size) return hashes;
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
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw error;
  }
  try {
    fs.rmSync(staged, { recursive: true, force: true });
  } catch (error) {
    // After an exchange the old tree may already be partly deleted. Do not
    // swap it back or leave entries active without a successful restore.
    fs.renameSync(target, staged + '-unused');
    throw error;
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

module.exports = {
  readSnapshotFile,
  policy,
  pack,
  restore,
  codeDigest,
  replaceDirectory,
  version,
  strictTasks,
  main,
};

// Only pull requests read across trees. The queue still needs the same tree,
// and a Type Check on main reads nothing, so every baseline is complete and
// all of main is compiled afresh by each of its runs.
function readable(scope, family) {
  return scope === 'main' && family === 'type-check' ? [] : ['main'];
}

// `strictDigests` returns the digests of this checkout. Jobs that only sign or
// move results do not pass it, and without it the identical tree rule applies.
function run(env, strictDigests) {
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
      const { decode, maxBytes } = require('./turbo-snapshot-transfer');
      try {
        const data = readSnapshotFile(bundle, maxBytes);
        decode(
          data,
          JSON.parse(data).index.signature,
          dir('main'),
          family,
          publicKey
        );
      } catch (error) {
        if (error.code !== 'ENOENT')
          console.warn('Ignoring unusable main baseline');
      }
      const main = new Set();
      const all = new Set();
      for (const area of readable(scope, family)) {
        if (!fs.existsSync(path.join(dir(area), 'index.json'))) continue;
        try {
          const strict =
            family === 'type-check' && area === 'main' && scope !== 'queue';
          const result = restore({
            source: dir(area),
            target: local,
            family,
            scope: area,
            publicKey,
            skip: main,
            code: codeDigest(),
            digests: strict ? strictDigests?.() : undefined,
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
      const listed = path.join(source, 'tasks.json');
      fs.mkdirSync(target, { recursive: true });
      if (
        !pack({
          source,
          tasks: fs.existsSync(listed)
            ? JSON.parse(readSnapshotFile(listed, MiB).toString('utf8'))
            : undefined,
          target,
          family,
          scope,
          key: env.SNAPSHOT_SIGNING_KEY,
          code: codeDigest(),
          origin: { run: Number(env.GITHUB_RUN_ID), commit: env.GITHUB_SHA },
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
      if (scope !== 'main') return;
      let tasks;
      if (family === 'type-check') {
        if (!fs.existsSync(strictTasks)) return;
        tasks = JSON.parse(readSnapshotFile(strictTasks, MiB).toString('utf8'));
      }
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
          stageOnly: true,
          inherited: previous,
          tasks,
        })
      )
        return;
      if (tasks)
        fs.writeFileSync(
          path.join(target, 'tasks.json'),
          JSON.stringify(tasks)
        );
      fs.rmSync(dir(scope), { recursive: true, force: true });
      fs.renameSync(target, dir(scope));
      output('ready', 'true');
      break;
    }
    default:
      throw new Error('Unknown snapshot phase');
  }
}

function main(strictDigests) {
  return Promise.resolve()
    .then(() => run(process.env, strictDigests))
    .catch(() =>
      console.warn('Turbo snapshot unavailable. Continuing with local tasks.')
    );
}

if (require.main === module) main();
