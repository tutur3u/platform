// Decides whether a Type Check result from one commit may stand for another.
// Turbo's task hash covers declared inputs only. This module follows what a
// check can reach (declared dependencies, undeclared and relative imports,
// tsconfig links, script paths) and digests the Git objects of all of it. A
// workspace whose inputs cannot be established gets no digest and always runs.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path').posix;

const format = 1;

// Tracked files outside workspaces count for every check, except these. An
// excluded file counts again for each workspace whose closure refers to it.
const irrelevant = [
  /^(?:\.github|\.agents|docs|docs-internal|plans|plugins)\//,
  /^apps\/(?:backend|desktop|docs|lumen)\//,
  /^scripts\//,
  /^tuturuuu\.ci\.ts$/,
  /\.mdx?$/,
];
// How the check is started, and the rules of this module, always count.
const required =
  /^(?:\.github\/workflows\/type-check\.yaml|\.github\/actions\/(?:run-with-turbo-remote-cache|setup-bun-with-retry)\/.*|scripts\/(?:turbo-local|turbo-platform|ci\/turbo-snapshot(?:-strict|-audit|-task)?)\.js)$/;

// Programs other than tsc can read anything, so each is listed with the Git
// object id of the version whose reads were checked. All stay within the
// workspace, its closure and shared files. An edited program stops reuse
// until its reads are checked again and the id here is updated.
const programs = {
  'scripts/run-tsc-build.js': 'f3851afe9b82e0ecc4e94a2ab3e330060c63b16a',
  'scripts/prune-dist.js': '2e6379a7819ab62f9dcee7fe5a0ab216dc15d863',
  'apps/meet/scripts/type-check.cjs':
    'bb49c94f6140a9850b86a2f08a8558c256178bd4',
  'packages/sdk/scripts/portable-build.cjs':
    'e6a943e4f2d72091562a73930ed2450be11382e9',
};

// Never reused. `tsc --build` reports files missing from a project list in some
// runs and not in others, so a pass does not prove that the next run passes.
const excluded = new Set(['apps/meet']);

const code = /\.[cm]?[jt]sx?$/;
// Tests, fixtures and scripts, which dependents do not import. The compiler
// starts from the files of the checked workspace only, so their links count for
// that workspace alone. If a dependent opens one, `covers` checks its links.
const testFile =
  /\.(?:test|spec|acceptance|stories|fixtures?|runtime)\.|\/(?:__tests__|__mocks__|e2e|tests?|(?:test-)?fixtures|scripts)\//;
const dependencyKinds = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const sha = (value) => createHash('sha256').update(value).digest('hex');

class Refused extends Error {}

function readTree(cwd, rev) {
  const files = new Map();
  const list = execFileSync('git', ['ls-tree', '-r', '-z', rev], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  for (const row of list.split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const [mode, , oid] = row.slice(0, tab).split(' ');
    files.set(row.slice(tab + 1), { mode, oid });
  }
  return files;
}

// Object contents never change, so a caller may keep `blobs` between commits.
function readBlobs(cwd, wanted, blobs) {
  const missing = [...wanted.keys()].filter((oid) => !blobs.has(oid));
  for (let start = 0; start < missing.length; start += 4000) {
    const chunk = missing.slice(start, start + 4000);
    const data = execFileSync('git', ['cat-file', '--batch'], {
      cwd,
      input: chunk.join('\n') + '\n',
      maxBuffer: 1 << 30,
    });
    let offset = 0;
    for (const oid of chunk) {
      const end = data.indexOf(10, offset);
      const [id, type, size] = data.toString('utf8', offset, end).split(' ');
      if (id !== oid || type !== 'blob') throw new Error('Missing Git object');
      const next = end + 1 + Number(size);
      blobs.set(
        oid,
        scan(data.toString('utf8', end + 1, next), wanted.get(oid))
      );
      offset = next + 1;
    }
  }
}

// In JSON every string may be a path. In code only module references are read
// by the compiler. A string that merely looks like one widens the closure.
const reference =
  /(?:\b(?:from|import|require|module)|\b(?:path|types)=)\s*\(?\s*(?:\/\*[^]*?\*\/\s*)*['"`]([^'"`\n]+)['"`]/g;

function scan(text, json) {
  const paths = new Set();
  const names = new Set();
  const pattern = json ? /"([^"\n]{1,300})(?=")/g : reference;
  for (const [, value] of text.matchAll(pattern)) {
    if (/^\.|\.\.(?:\/|$)/.test(value)) paths.add(value);
    else if (/^(?:@[\w.-]+\/)?\w/.test(value)) names.add(value);
  }
  return { paths, names, text: json ? text : '' };
}

function packageOf(name) {
  return name
    .split('/', name[0] === '@' ? 2 : 1)
    .join('/')
    .replace(/#.*$/, '');
}

// Reads a `type-check` or `build` script. Only tsc and the programs above are
// understood; shell syntax and every other command refuse the workspace.
function commands(scripts, name, depth = 0) {
  if (typeof scripts?.[name] !== 'string' || depth > 5)
    throw new Refused('missing script ' + name);
  return scripts[name].split('&&').flatMap((part) => {
    const words = part.trim().split(/\s+/);
    if (words.some((word) => !/^[\w./:@=-]+$/.test(word)))
      throw new Refused('shell syntax in ' + name);
    const [program, ...args] = words;
    if (program === 'bun' && args[0] === 'run' && args.length === 2)
      return commands(scripts, args[1], depth + 1);
    if (program === 'tsc') return [{ args }];
    if (program === 'node' && args.length)
      return [{ program: args[0], args: args.slice(1) }];
    throw new Refused('unknown command ' + program);
  });
}

function graph(cwd, rev, blobs) {
  const files = readTree(cwd, rev);
  const workspaces = new Map();
  for (const file of files.keys()) {
    const [, dir] =
      /^((?:apps|packages)\/[^/]+)\/package\.json$/.exec(file) ?? [];
    if (dir) workspaces.set(dir, { files: [] });
  }
  const owner = (file) => {
    const dir = file.split('/', 2).join('/');
    return workspaces.has(dir) ? dir : undefined;
  };
  const isConfig = (file, dir) =>
    file.endsWith('.json') &&
    (path.basename(file).includes('tsconfig') || path.dirname(file) === dir);
  const scanned = ['package.json'];
  const shared = [];
  for (const file of files.keys()) {
    const dir = owner(file);
    if (dir) workspaces.get(dir).files.push(file);
    else shared.push(file);
    if (code.test(file) || isConfig(file, dir ?? path.dirname(file)))
      scanned.push(file);
  }
  if (!files.has('package.json')) throw new Error('Missing root manifest');
  readBlobs(
    cwd,
    new Map(scanned.map((file) => [files.get(file).oid, /\.json$/.test(file)])),
    blobs
  );
  const blob = (file) => blobs.get(files.get(file).oid);
  const manifest = (file) => JSON.parse(blob(file).text);
  if (
    JSON.stringify(manifest('package.json').workspaces) !==
    '["apps/*","packages/*"]'
  )
    throw new Error('Unknown workspace layout');
  const byName = new Map();
  for (const [dir, workspace] of workspaces) {
    workspace.manifest = manifest(dir + '/package.json');
    if (byName.has(workspace.manifest.name)) throw new Error('Duplicate name');
    byName.set(workspace.manifest.name, dir);
  }

  const folders = new Map();
  for (const file of shared) {
    const dir = path.dirname(file);
    if (!folders.has(dir)) folders.set(dir, []);
    folders.get(dir).push(file);
  }
  // Module resolution can only pick these files for an import of `target`.
  const candidates = (target) => {
    const stem = target.replace(/\.[cm]?jsx?$/, '');
    return [
      ...(folders.get(path.dirname(target)) ?? []).filter(
        (file) =>
          file === target ||
          (file.startsWith(stem + '.') &&
            /^(?:d\.)?(?:[cm]?[jt]sx?|json)$/.test(file.slice(stem.length + 1)))
      ),
      ...(folders.get(target) ?? []).filter((file) =>
        /^(?:index\.|package\.json$)/.test(path.basename(file))
      ),
    ];
  };
  const nearby = new Map();
  const links = (file) => {
    if (nearby.has(file)) return nearby.get(file);
    const found = { dirs: new Set(), shared: new Set(), missing: false };
    const info = files.get(file);
    if (info.mode === '120000' || info.mode === '160000')
      throw new Refused('link ' + file);
    const { paths, names } = blobs.get(info.oid) ?? {};
    if (!paths) return nearby.set(file, found).get(file);
    const config = file.endsWith('.json');
    // Globs in turbo.json describe other tasks too. They cause no reads.
    const turbo = path.basename(file) === 'turbo.json';
    for (const name of names) {
      const dir = byName.get(packageOf(name));
      if (dir) found.dirs.add(dir);
    }
    for (const value of turbo ? [] : paths) {
      const inert =
        config &&
        new RegExp(
          '"(?:rootDir|outDir|declarationDir|tsBuildInfoFile)"\\s*:\\s*"' +
            value.replace(/[^\w]/g, '\\$&') +
            '"'
        ).test(blobs.get(info.oid).text);
      if (inert) continue;
      const plain = value.replace(/^\$\{configDir\}/, '.').split('?')[0];
      const wild = plain.search(/[*{[]/);
      const target = path.join(
        path.dirname(file),
        wild < 0 ? plain : plain.slice(0, wild)
      );
      const dir = owner(target);
      if (dir === target && wild > 0 && plain[wild - 1] !== '/')
        throw new Refused('open path in ' + file);
      if (dir) {
        found.dirs.add(dir);
      } else if (!config) {
        const matches = target.startsWith('..') ? [] : candidates(target);
        for (const match of matches) found.shared.add(match);
        if (!matches.length) found.missing = true;
      } else {
        // A pattern may cover whole directories, so take all it can match.
        const prefix = target.replace(/^\.\/?$|\/$/, '');
        if (
          target.startsWith('..') ||
          [...workspaces.keys()].some((name) => name.startsWith(prefix))
        )
          throw new Refused('open path in ' + file);
        for (const match of shared)
          if (match.startsWith(prefix)) found.shared.add(match);
      }
    }
    nearby.set(file, found);
    return found;
  };
  // Workspaces some other one declares, whose build may run before a check.
  const declared = new Set();
  for (const workspace of workspaces.values())
    for (const kind of dependencyKinds)
      for (const name of Object.keys(workspace.manifest[kind] ?? {}))
        if (byName.has(name)) declared.add(byName.get(name));
  return { files, workspaces, shared, byName, links, declared };
}

function programRef(dir, { program }, files) {
  const file = path.join(dir, program);
  if (!programs[file] || files.get(file)?.oid !== programs[file])
    throw new Refused('unchecked program ' + file);
  return file;
}

// Direct links of one workspace. `tests` holds what only its test files reach.
function inspect(state, dir) {
  const { files, workspaces, byName, links, declared } = state;
  const { manifest, files: own } = workspaces.get(dir);
  const found = { dirs: new Set(), shared: new Set() };
  found.tests = { dirs: new Set(), shared: new Set() };
  for (const kind of dependencyKinds)
    for (const [name, version] of Object.entries(manifest[kind] ?? {})) {
      const target = byName.get(name);
      if (target) found.dirs.add(target);
      else if (/^(?:workspace|link|portal):|^(?:file:)?\.\.\//.test(version))
        throw new Refused('unknown dependency ' + name);
    }
  for (const file of own) {
    if (file === dir + '/package.json') continue;
    const more = links(file);
    const target = testFile.test(file) ? found.tests : found;
    for (const item of more.dirs) target.dirs.add(item);
    for (const item of more.shared) target.shared.add(item);
  }
  const { scripts, ...rest } = manifest;
  if (/"(?:file:)?[^"]*\.\.\//.test(JSON.stringify(rest)))
    throw new Refused('outside path in ' + dir + '/package.json');
  // An unknown command matters to dependents only through files it generates,
  // and `covers` refuses those.
  for (const name of ['type-check', 'build']) {
    if (!scripts?.[name] || (name === 'build' && !declared.has(dir))) continue;
    try {
      for (const command of commands(scripts, name)) {
        if (command.args.some((arg) => arg.includes('..')))
          throw new Refused('outside argument in ' + name);
        if (command.program) found.shared.add(programRef(dir, command, files));
      }
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (name === 'type-check') found.refused = error;
      found.opaque = true;
    }
  }
  return found;
}

function closure(state, dir, inspected) {
  const look = (name) => {
    if (!inspected.has(name)) {
      try {
        inspected.set(name, inspect(state, name));
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        inspected.set(name, error);
      }
    }
    const result = inspected.get(name);
    if (result instanceof Refused) throw result;
    return result;
  };
  if (look(dir).refused) throw look(dir).refused;
  const dirs = new Set([dir]);
  const shared = new Set();
  for (const name of dirs) {
    const pending = [look(name), ...(name === dir ? [look(name).tests] : [])];
    while (pending.length) {
      const next = pending.pop();
      for (const item of next.dirs) dirs.add(item);
      for (const file of next.shared) {
        if (shared.has(file)) continue;
        shared.add(file);
        pending.push(state.links(file));
      }
    }
  }
  const opaque = new Set([...dirs].filter((name) => look(name).opaque));
  return { dirs, shared, opaque };
}

const counts = (file) =>
  required.test(file) || !irrelevant.some((rule) => rule.test(file));

// Maps each workspace to its digest and closure, or to the reason it has none.
function strictDigests({
  cwd = process.cwd(),
  rev = 'HEAD',
  toolchain,
  blobs = new Map(),
}) {
  if (
    !toolchain ||
    !['node', 'bun', 'platform', 'arch', 'image'].every((key) => toolchain[key])
  )
    throw new Error('Unknown toolchain');
  const state = graph(cwd, rev, blobs);
  const line = (file) => {
    const { mode, oid } = state.files.get(file);
    return mode + ' ' + oid + ' ' + file + '\0';
  };
  const digestOf = (list) => sha([...list].sort().map(line).join(''));
  const common = sha(
    JSON.stringify([
      format,
      ['node', 'bun', 'platform', 'arch', 'image'].map((key) => toolchain[key]),
      digestOf(state.shared.filter(counts)),
    ])
  );
  const each = new Map();
  for (const [dir, { files }] of state.workspaces)
    each.set(dir, digestOf(files));
  const digests = new Map();
  const refused = new Map();
  const inspected = new Map();
  for (const [dir, { manifest }] of state.workspaces) {
    if (!manifest.scripts?.['type-check']) continue;
    if (excluded.has(dir)) {
      refused.set(dir, 'excluded by name');
      continue;
    }
    try {
      const { dirs, shared, opaque } = closure(state, dir, inspected);
      const extra = [...shared].filter((file) => !counts(file));
      digests.set(dir, {
        digest: sha(
          JSON.stringify([
            common,
            dir,
            [...dirs].sort().map((name) => [name, each.get(name)]),
            digestOf(extra),
          ])
        ),
        dirs,
        opaque,
        extra: new Set(extra),
        commands: commands(manifest.scripts, 'type-check'),
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refused.set(dir, error.message);
    }
  }
  // Whether a file read by the check of `dir` is part of its digest. Generated
  // files are, if known programs made them from files of the closure.
  const covers = (dir, file) => {
    const { dirs, opaque, extra } = digests.get(dir);
    const top = file.split('/', 2).join('/');
    const known = state.files.has(file);
    if (!state.workspaces.has(top))
      return known && (counts(file) || extra.has(file));
    if (!dirs.has(top) || (!known && opaque.has(top))) return false;
    if (top === dir || !known || !testFile.test(file)) return true;
    // The closure of `dir` would not notice a missing target being added.
    const more = state.links(file);
    return (
      !more.missing &&
      [...more.dirs].every((name) => dirs.has(name)) &&
      [...more.shared].every((name) => counts(name) || extra.has(name))
    );
  };
  return { digests, refused, covers };
}

// bun.lock is a shared file, so it already fixes the versions of Turbo and tsc.
// The workflow pins Node and Bun. While GitHub replaces an image, two runs get
// different versions of it by chance, so only the image's system counts. It is
// only named on GitHub-hosted runners; elsewhere nothing matches.
function currentToolchain(env = process.env) {
  return {
    node: process.version,
    bun: execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(),
    platform: process.platform,
    arch: process.arch,
    image: env.ImageVersion && env.ImageOS,
  };
}

module.exports = { strictDigests, currentToolchain, programs, graph, inspect };
