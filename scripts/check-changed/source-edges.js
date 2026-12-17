// Which workspaces compile a changed file, followed through every import. The
// package graph misses source that a workspace reads without depending on it.

const fs = require('node:fs');
const path = require('node:path');
const { workspaceOf } = require('./plan-paths.js');
const { reverseDependents } = require('./workspaces.js');

const RELATIVE = /(?:\.\.\/)+[^'"`\s]+/g;
// Tests, fixtures and tooling, which no importer of the package compiles.
const PRIVATE =
  /\.(?:test|spec)$|\/__tests__\/|^(?:apps|packages)\/[^/]+\/(?:e2e|fixtures|scripts|tests?|tooling)\/|^(?:apps|packages)\/[^/]+\/[^/]+\.config$/;
const SOURCES = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map(
  (extension) => `*.${extension}`
);

function target(file, reference) {
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(file), reference)
  );
}

function stem(file) {
  return file.replace(/(?:\.d)?\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
}

// A tsconfig that names another workspace compiles whatever that source
// imports, so any change there counts.
function configEdges(root, workspaces) {
  const edges = new Map();
  for (const { workspace } of workspaces) {
    for (const name of fs.readdirSync(path.join(root, workspace))) {
      if (!/^tsconfig.*\.json$/.test(name)) continue;
      const file = `${workspace}/${name}`;
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      for (const [reference] of text.matchAll(RELATIVE)) {
        const source = workspaceOf(`${target(file, reference)}/`);
        if (source && source !== workspace)
          edges.set(`${workspace} ${source}`, { owner: workspace, source });
      }
    }
  }
  return [...edges.values()];
}

function readImports(git) {
  const imports = new Map();
  const lines = git([
    ...['grep', '--untracked', '-I', '-E', '-o', '--full-name'],
    ...['-e', `['"\`](\\.\\.?/|@/|@tuturuuu/)[^'"\`]*`, '--', ...SOURCES],
  ]);
  for (const line of lines.split('\n')) {
    const split = line.indexOf(':');
    if (split < 0) continue;
    const file = line.slice(0, split);
    const entry = imports.get(stem(file)) ?? { targets: [], packages: [] };
    imports.set(stem(file), entry);
    const reference = line.slice(split + 2).replace(/\?.*$/, '');
    if (reference.startsWith('.')) entry.targets.push(target(file, reference));
    else if (reference.startsWith('@/'))
      for (const folder of ['src', '.'])
        entry.targets.push(
          path.posix.join(workspaceOf(file) ?? '', folder, reference.slice(2))
        );
    else entry.packages.push(reference.split('/').slice(0, 2).join('/'));
  }
  return imports;
}

// Every name in the manifest, and what those packages depend on in turn.
function declared(entry, byName) {
  const names = new Set([entry.name, ...(entry.dependencies ?? [])]);
  for (const name of names)
    for (const next of byName.get(name)?.dependencies ?? []) names.add(next);
  return names;
}

// Files and packages a workspace compiles without declaring them, split by
// whether its own importers see them too.
function foreignSource(entry, files, imports, byName, byWorkspace) {
  const own = declared(entry, byName);
  const follow = (starts) => {
    const seen = new Set();
    const packages = new Set();
    const queue = [];
    const visit = (file) => {
      const source = workspaceOf(`${file}/`);
      if (source === entry.workspace || own.has(byWorkspace.get(source)?.name))
        return;
      if (seen.has(stem(file))) return;
      seen.add(stem(file));
      queue.push(stem(file));
    };
    for (const file of starts) imports.get(file).targets.forEach(visit);
    while (queue.length) {
      const next = imports.get(queue.pop());
      next?.targets.forEach(visit);
      for (const name of next?.packages ?? [])
        if (!own.has(name) && byName.has(name)) packages.add(name);
    }
    return { files: seen, packages };
  };
  const inner = files.filter((file) => PRIVATE.test(file));
  return [
    { exported: true, ...follow(files.filter((file) => !PRIVATE.test(file))) },
    { exported: false, ...follow(inner) },
  ].filter((part) => part.files.size);
}

/**
 * Returns a function from changed files to the workspaces that compile them
 * without depending on them, with the workspaces that depend on those. A quoted
 * path counts as an import, so the answer can be too wide but not too narrow.
 */
function sourceGraph({ root, workspaces, git }) {
  const imports = readImports(git);
  const byName = new Map(workspaces.map((entry) => [entry.name, entry]));
  const byWorkspace = new Map(workspaces.map((e) => [e.workspace, e]));
  const files = new Map();
  for (const file of imports.keys()) {
    const workspace = workspaceOf(file);
    if (byWorkspace.has(workspace))
      files.set(workspace, [...(files.get(workspace) ?? []), file]);
  }
  const foreign = workspaces.flatMap((entry) =>
    foreignSource(
      entry,
      files.get(entry.workspace) ?? [],
      imports,
      byName,
      byWorkspace
    ).map((part) => ({ owner: entry.workspace, ...part }))
  );
  const configs = configEdges(root, workspaces);

  return (changed) => {
    const stems = changed.map(stem);
    const owners = new Set();
    const altered = reverseDependents(
      changed.map(workspaceOf).filter((name) => byWorkspace.has(name)),
      workspaces
    );
    let size = -1;
    while (size !== owners.size + altered.size) {
      size = owners.size + altered.size;
      for (const { owner, source } of configs)
        if (altered.has(source)) owners.add(owner);
      for (const { owner, exported, files: read, packages } of foreign) {
        if (
          !stems.some((file) => read.has(file)) &&
          ![...packages].some((name) => altered.has(byName.get(name).workspace))
        )
          continue;
        owners.add(owner);
        if (!exported || altered.has(owner)) continue;
        for (const name of reverseDependents([owner], workspaces)) {
          owners.add(name);
          altered.add(name);
        }
      }
    }
    return owners;
  };
}

module.exports = { configEdges, sourceGraph };
