const fs = require('node:fs');
const path = require('node:path');
const { createHash, sign, verify } = require('node:crypto');

const entry = /^([0-9a-f]{16})(\.tar\.zst|-meta\.json|-manifest\.json)$/;
const MiB = 1024 * 1024;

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

// Keep complete tasks together. Prefer newly computed results and never
// duplicate inherited entries in a pull request's private archive.
function pack({
  source,
  target,
  family,
  scope,
  key,
  stageOnly = false,
  inherited = new Set(),
  limit = budget(scope),
}) {
  const groups = new Map();
  for (const name of fs.readdirSync(source)) {
    const hash = entry.exec(name)?.[1];
    if (!hash || (scope !== 'main' && inherited.has(hash))) continue;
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
    (a, b) =>
      Number(inherited.has(a.hash)) - Number(inherited.has(b.hash)) ||
      b.time - a.time
  )) {
    if (
      bytes > limit ||
      !names.includes(hash + '.tar.zst') ||
      !names.includes(hash + '-meta.json')
    )
      continue;
    if (!inherited.has(hash)) changed = true;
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
  const body = JSON.stringify({ version: 1, scope, family, files });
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
    manifest.version !== 1
  )
    throw new Error('Snapshot scope mismatch');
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
  for (const hash of hashes) {
    if (
      !manifest.files[hash + '.tar.zst'] ||
      !manifest.files[hash + '-meta.json']
    )
      throw new Error('Incomplete snapshot');
  }
  fs.mkdirSync(target, { recursive: true });
  for (const name of Object.keys(manifest.files)) {
    if (!skip.has(name.slice(0, 16)))
      fs.copyFileSync(
        path.join(source, name),
        path.join(target, name),
        fs.constants.COPYFILE_EXCL
      );
  }
  return hashes;
}

module.exports = { policy, pack, restore };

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
        !pack({ source, target, family, scope, key: env.SNAPSHOT_SIGNING_KEY })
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
          inherited: new Set(saved.main),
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

if (require.main === module) {
  try {
    run(process.env);
  } catch {
    console.warn('Turbo snapshot unavailable. Continuing with local tasks.');
  }
}
