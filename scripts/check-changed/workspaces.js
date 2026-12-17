const fs = require('node:fs');
const path = require('node:path');
const { PAUSED_APP_DIRECTORIES } = require('../paused-runtimes.js');

function readWorkspaces(root) {
  const workspaces = [];
  for (const parent of ['apps', 'packages']) {
    if (!fs.existsSync(path.join(root, parent))) continue;
    for (const entry of fs.readdirSync(path.join(root, parent), {
      withFileTypes: true,
    })) {
      if (
        !entry.isDirectory() ||
        (parent === 'apps' && PAUSED_APP_DIRECTORIES.has(entry.name))
      )
        continue;
      const workspace = `${parent}/${entry.name}`;
      const file = path.join(root, workspace, 'package.json');
      if (!fs.existsSync(file)) continue;
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      workspaces.push({
        workspace,
        name: manifest.name,
        testScript: manifest.scripts?.test ?? '',
        dependencies: Object.keys({
          ...manifest.dependencies,
          ...manifest.devDependencies,
          ...manifest.peerDependencies,
          ...manifest.optionalDependencies,
        }),
      });
    }
  }
  return workspaces;
}

function reverseDependents(selected, workspaces = []) {
  const affected = new Set(selected);
  const names = new Set(
    workspaces
      .filter((entry) => affected.has(entry.workspace))
      .map((entry) => entry.name)
  );
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const entry of workspaces) {
      if (
        affected.has(entry.workspace) ||
        !entry.dependencies?.some((name) => names.has(name))
      )
        continue;
      affected.add(entry.workspace);
      names.add(entry.name);
      expanded = true;
    }
  }
  return affected;
}

// The workspaces the selected ones depend on, directly or not. Their builds
// compile from the working tree, so their files affect the selected checks.
function upstreamDependencies(selected, workspaces = []) {
  const byName = new Map(workspaces.map((entry) => [entry.name, entry]));
  const found = new Set();
  const queue = workspaces.filter((entry) =>
    selected.includes(entry.workspace)
  );
  while (queue.length)
    for (const name of queue.pop().dependencies ?? []) {
      const entry = byName.get(name);
      if (!entry || found.has(entry.workspace)) continue;
      found.add(entry.workspace);
      queue.push(entry);
    }
  return found;
}

function assertSafePaths(files) {
  for (const file of files) {
    const relative = path.posix.normalize(file.replaceAll('\\', '/'));
    if (
      relative.startsWith('-') ||
      /^(?:apps|packages)\/[^/]+\/-/.test(relative)
    ) {
      throw new Error(
        `Option-like repository/workspace-relative paths are not supported: ${JSON.stringify(file)}`
      );
    }
  }
}

module.exports = {
  readWorkspaces,
  reverseDependents,
  upstreamDependencies,
  assertSafePaths,
};
